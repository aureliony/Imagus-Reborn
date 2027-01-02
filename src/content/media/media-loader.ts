"use strict";

import { cfg, sendCommand } from "../../common/app.ts";
import { normalizeMediaUrl, SVG_RE } from "../runtime/utils.ts";
import { ensureNodeMeta, getLegacy, getNodeMeta, setLegacy } from "../resolver/rule-host.ts";
import { isVideoUrl, normalizeVideoSourceEntry, buildVideoSources } from "./video.ts";
import { CSS_CLASSES } from "../ui/dom-tokens.ts";
import type { ViewerContext } from "../viewer-context.ts";
import type {
    AlbumList,
    MediaSourceEntry,
    NormalizedVideoSource,
    VideoSource,
    ViewerSlices
} from "../../types/viewer.ts";

const FALLBACK_PREWARM_DELAY_MS = 150;
const MULTIPART_TLD_RE = /^(?:co|com|net|org|gov|edu|ac|ne|or|go|gr|lg)\.[a-z]{2}$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;

function isPendingResolve(value: unknown): boolean {
    return Boolean(value && typeof value === "object" && "URL" in value);
}

function getRegistrableSite(hostname: string): string {
    const host = hostname.toLowerCase().replace(/\.+$/, "");
    if (!host || host.startsWith("[") || host.includes(":") || IPV4_RE.test(host)) {
        return host;
    }
    const parts = host.split(".");
    if (parts.length <= 2) return host;
    const lastTwo = parts.slice(-2).join(".");
    return MULTIPART_TLD_RE.test(lastTwo) ? parts.slice(-3).join(".") : lastTwo;
}

function isCrossSiteHttpUrl(src: string, win: Window): boolean {
    try {
        const target = new URL(src, win.location?.href);
        if (target.protocol !== "http:" && target.protocol !== "https:") return false;
        const pageHref = win.location?.href;
        if (pageHref) {
            const page = new URL(pageHref);
            if (page.protocol === "http:" || page.protocol === "https:") {
                if (target.origin === page.origin) return false;
                return getRegistrableSite(target.hostname) !== getRegistrableSite(page.hostname);
            }
        }
        const pageOrigin = win.location?.origin;
        if (pageOrigin && pageOrigin !== "null") {
            return target.origin !== pageOrigin;
        }
        return true;
    } catch {
        return false;
    }
}

export function createMediaLoader(
    slices: ViewerSlices,
    win: Window,
    doc: Document,
    ctx: ViewerContext
) {
    const { cache, timers, actions, modules } = ctx;
    let retriedNoReferrerUrl: string | null = null;

    function clearLoadTimers(includeAnimEnd = false) {
        timers.clear("preview");
        timers.clear("resolver");
        timers.clear("onReady");
        timers.clear("fallbackPrewarm");
        if (includeAnimEnd) timers.clear("anim_end");
    }

    function findNextFallbackImageUrl(trg: HTMLElement, currentSrc: string): string | null {
        const srcResArr = getLegacy(trg, "remaining");
        if (!Array.isArray(srcResArr) || srcResArr.length < 2) return null;
        const currentBase = currentSrc.split("#")[0];
        for (let i = 0; i < srcResArr.length; ++i) {
            const entry = srcResArr[i];
            if (!entry || isPendingResolve(entry)) continue;
            const raw =
                typeof entry === "string" ? entry : (normalizeVideoSourceEntry(entry)?.raw ?? "");
            if (!raw) continue;
            const candidate = normalizeMediaUrl(raw, (u) => modules.resolver.httpPrepend(u));
            if (candidate.split("#")[0] === currentBase) continue;
            if (!/^https?:\/\//i.test(candidate)) continue;
            if (isVideoUrl(candidate) || SVG_RE.test(candidate)) continue;
            if (cache.hasLoaded(candidate)) continue;
            return candidate;
        }
        return null;
    }

    function scheduleFallbackPrewarm(
        trg: HTMLElement,
        img: NonNullable<ViewerSlices["dom"]["image"]>,
        currentSrc: string
    ) {
        timers.clear("fallbackPrewarm");
        if (img.naturalWidth || slices.hover.isSvg) return;
        const nextUrl = findNextFallbackImageUrl(trg, currentSrc);
        if (!nextUrl) return;
        const ImageCtor =
            (win as Window & { Image?: typeof Image }).Image ??
            (typeof Image !== "undefined" ? Image : undefined);
        if (!ImageCtor) return;
        timers.setTimeout(
            "fallbackPrewarm",
            () => {
                if (
                    !slices.popup.hidePending ||
                    slices.dom.media !== img ||
                    img.src !== currentSrc ||
                    img.naturalWidth
                ) {
                    return;
                }
                const prewarm = new ImageCtor();
                prewarm.src = nextUrl;
            },
            FALLBACK_PREWARM_DELAY_MS
        );
    }

    const loader = {
        isActiveVideo: function () {
            return Boolean(
                slices.popup.hidePending &&
                slices.dom.media === slices.dom.videojs &&
                slices.media.videojsSrc
            );
        },

        stopMedia: function (clearImage = true) {
            if (clearImage) slices.dom.image?.removeAttribute("src");
            slices.media.player?.pause();
            slices.media.onVideojsReady = null;
            slices.media.videojsSrc = undefined;
            slices.media.videojsSources = undefined;
        },

        set: function (src: unknown) {
            let srcLeft: MediaSourceEntry[];
            let srcHD: MediaSourceEntry[];
            if (!src) return;
            if (slices.popup.iFrame) {
                const trgEl = slices.hover.target;
                const albumId = getLegacy(trgEl, "albumId");
                const thumb = getNodeMeta(trgEl)?.thumb;
                sendCommand({
                    cmd: "from_frame",
                    src: src,
                    thumb: thumb ? [thumb, getNodeMeta(trgEl)?.thumbOk] : null,
                    album: albumId ? { id: albumId, list: cache.getAlbum(albumId) } : null,
                    caption: getLegacy(trgEl, "caption"),
                    x: slices.popup.x,
                    y: slices.popup.y,
                    x0: slices.popup.x0,
                    y0: slices.popup.y0,
                    tbox: slices.popup.targetRect
                });
                return;
            }
            timers.clear("onReady");
            timers.clear("fallbackPrewarm");
            modules.domShell.create();
            const div = slices.dom.popup;
            const trg = slices.hover.target;
            if (!div || !trg) return;
            div.classList.remove(CSS_CLASSES.video1, CSS_CLASSES.video2);
            let videoSources: VideoSource[] = [];
            let resolvedSrc = "";
            if (Array.isArray(src)) {
                if (!src.length) {
                    ctx.show("R_load");
                    return;
                }
                srcLeft = [];
                srcHD = [];
                const leftEntries: NormalizedVideoSource[] = [];
                const hdEntries: NormalizedVideoSource[] = [];
                for (let index = 0; index < src.length; ++index) {
                    const entry = normalizeVideoSourceEntry(src[index]);
                    if (!entry) continue;
                    const normalizedUrl = normalizeMediaUrl(entry.raw, (u) =>
                        modules.resolver.httpPrepend(u)
                    );
                    const normalizedItem = entry.label
                        ? { src: normalizedUrl, label: entry.label }
                        : normalizedUrl;
                    if (entry.raw[0] === "#") {
                        srcHD.push(normalizedItem);
                        hdEntries.push(entry);
                    } else {
                        srcLeft.push(normalizedItem);
                        leftEntries.push(entry);
                    }
                }
                const orderedEntries = cfg.hz.hiRes
                    ? hdEntries.concat(leftEntries)
                    : leftEntries.concat(hdEntries);
                videoSources = buildVideoSources(orderedEntries, (u) =>
                    modules.resolver.httpPrepend(u)
                );
                if (!srcLeft.length) srcLeft = srcHD;
                else if (srcHD.length) {
                    slices.hover.isHd = Boolean(cfg.hz.hiRes);
                    const alt = cfg.hz.hiRes ? srcLeft : srcHD;
                    slices.hover.hdToggleSources = alt.length > 1 ? alt : alt[0];
                    srcLeft = cfg.hz.hiRes ? srcHD : srcLeft;
                }
                setLegacy(trg, "remaining", srcLeft);
                const firstEntry = srcLeft[0];
                resolvedSrc = typeof firstEntry === "string" ? firstEntry : (firstEntry?.src ?? "");
                if (!resolvedSrc) {
                    ctx.show("R_load");
                    return;
                }
            } else {
                const entry = normalizeVideoSourceEntry(src);
                if (entry) {
                    resolvedSrc = entry.raw[0] === "#" ? entry.raw.slice(1) : entry.raw;
                    videoSources = buildVideoSources([entry], (u) =>
                        modules.resolver.httpPrepend(u)
                    );
                } else if (typeof src === "string") {
                    resolvedSrc = src[0] === "#" ? src.slice(1) : src;
                }
            }
            if (!resolvedSrc) return;
            resolvedSrc = normalizeMediaUrl(resolvedSrc, (u) => modules.resolver.httpPrepend(u));
            modules.extensionUi.render(getNodeMeta(trg)?.extensionMeta);
            slices.hover.isSvg = SVG_RE.test(resolvedSrc) ? true : undefined;
            if (slices.dom.media && resolvedSrc === slices.dom.media.src) {
                loader.checkContentReadiness(false);
                return;
            }
            if (isVideoUrl(resolvedSrc)) {
                if (!slices.dom.videojs) ctx.show("load");
                modules.video.openVideojs(resolvedSrc, videoSources);
                return;
            }
            loader.stopMedia(false);
            if (slices.dom.media !== slices.dom.image) {
                slices.dom.media = slices.dom.image;
            }
            const cnt = slices.dom.media;
            const img = slices.dom.image;
            if (!cnt || !img) return;
            slices.dom.preview?.classList.remove(CSS_CLASSES.show);
            const isSvg = Boolean(slices.hover.isSvg);
            cnt.loaded = isSvg || cache.isFullyLoaded(resolvedSrc);
            if (!isSvg && !cache.hasLoaded(resolvedSrc) && cfg.hz.preload === 1)
                new Image().src = resolvedSrc;
            if (cnt.src && slices.dom.postview) {
                slices.dom.postview.style.backgroundImage = `url("${encodeURI(cnt.src)}")`;
                slices.dom.postview.classList.add(CSS_CLASSES.show);
            }
            retriedNoReferrerUrl = null;
            img.referrerPolicy = "";
            cnt.removeAttribute("src");
            cnt.src = resolvedSrc;
            loader.checkContentReadiness(!resolvedSrc.startsWith("data:image/"));
            scheduleFallbackPrewarm(trg, img, resolvedSrc);
        },

        checkContentReadiness: function (showLoader?: boolean) {
            if (!slices.dom.media) return;
            if (slices.dom.media.naturalWidth) {
                loader.assign_src();
                return;
            }
            if (showLoader) ctx.show("load");
            timers.setInterval(
                "onReady",
                loader.content_onready,
                slices.dom.media === slices.dom.image ? 100 : 300
            );
        },

        content_onready: function () {
            if (!slices.dom.media || !slices.popup.hidePending) {
                timers.clear("onReady");
                if (!slices.popup.hidePending) loader.reset();
                return;
            }
            if (slices.dom.media === slices.dom.videojs) {
                if (!slices.media.player || !slices.dom.popup) return;
                modules.video.setPlayerNaturalSize(
                    slices.media.player.videoWidth() || 640,
                    slices.media.player.videoHeight() || 480
                );
                slices.dom.popup.classList.add(
                    slices.media.player.tech_?.src().startsWith("blob:")
                        ? CSS_CLASSES.video2
                        : CSS_CLASSES.video1
                );
            } else if (!slices.dom.image?.naturalWidth) return;
            timers.clear("onReady");
            timers.clear("fallbackPrewarm");
            slices.dom.postview?.classList.remove(CSS_CLASSES.show);
            // an album step can switch between an image and a video, which turn differently
            actions.rotate(0);
            loader.assign_src();
        },

        content_onerror: function (
            target: {
                src?: string | (() => unknown);
                removeAttribute?: (attr: string) => void;
            } | null,
            event?: Event | string
        ) {
            timers.clear("onReady");
            if (
                !target ||
                !slices.hover.target ||
                !slices.popup.hidePending ||
                (target !== slices.dom.media && target !== slices.media.player) ||
                (target === slices.media.player && !loader.isActiveVideo())
            )
                return;
            slices.dom.postview?.classList.remove(CSS_CLASSES.show);
            let nextSrc: unknown;
            const trg = slices.hover.target;
            const srcResArr = getLegacy(trg, "remaining");
            const src = typeof target.src === "function" ? String(target.src() ?? "") : target.src;
            if (!src) return;
            const img = target === slices.dom.image ? slices.dom.image : null;
            if (
                img &&
                retriedNoReferrerUrl !== src &&
                img.referrerPolicy !== "no-referrer" &&
                isCrossSiteHttpUrl(src, win)
            ) {
                retriedNoReferrerUrl = src;
                img.referrerPolicy = "no-referrer";
                if (typeof img.removeAttribute === "function") img.removeAttribute("src");
                img.src = src;
                loader.checkContentReadiness(true);
                return;
            }
            timers.clear("fallbackPrewarm");
            if (typeof target.removeAttribute === "function") target.removeAttribute("src");
            const failedBase = src.split("#")[0];
            do nextSrc = Array.isArray(srcResArr) ? srcResArr.shift() : null;
            while (
                nextSrc !== null &&
                nextSrc !== undefined &&
                (typeof nextSrc === "string"
                    ? nextSrc
                    : (normalizeVideoSourceEntry(nextSrc)?.raw ?? "")
                ).split("#")[0] === failedBase
            );
            if (!Array.isArray(srcResArr) || !srcResArr.length)
                setLegacy(trg, "remaining", nextSrc || undefined);
            const hdToggle = slices.hover.hdToggleSources;
            const fallbackZoom = getLegacy(trg, "fallbackZoom");
            if (nextSrc && !isPendingResolve(nextSrc)) {
                loader.set(nextSrc);
            } else if (hdToggle) {
                nextSrc = hdToggle;
                slices.hover.hdToggleSources = undefined;
                slices.hover.isHd = undefined;
                loader.set(nextSrc);
            } else if (fallbackZoom) {
                loader.set(fallbackZoom);
                setLegacy(trg, "fallbackZoom", undefined);
            } else {
                modules.caption.hideCaption();
                setLegacy(trg, "remaining", undefined);
                if (target !== slices.media.player) {
                    ctx.show("R_load");
                }
            }
            console.info(`${cfg.app?.name}: Load error > ${src}`, event);
        },

        content_onload: function (this: HTMLImageElement & { loaded?: boolean }) {
            if (!slices.popup.hidePending || slices.dom.media !== this || !this.src) return;
            this.loaded = true;
            timers.clear("fallbackPrewarm");
            if (
                slices.hover.target &&
                !isPendingResolve(getLegacy(slices.hover.target, "remaining"))
            ) {
                setLegacy(slices.hover.target, "remaining", undefined);
            }
            if (cache.hasLoaded(this.src) && !slices.hover.isSvg) cache.markLoaded(this.src);
            slices.dom.preview?.classList.remove(CSS_CLASSES.show);
            slices.dom.postview?.classList.remove(CSS_CLASSES.show);
            if (timers.has?.("onReady")) {
                loader.content_onready();
            }
        },

        history: function () {
            let url: unknown;
            let depth: number;
            let node: (HTMLElement & { href?: string | { baseVal?: string } }) | null;
            if (!slices.dom.media || !slices.hover.target || chrome?.extension?.inIncognitoContext)
                return;
            if (getNodeMeta(slices.hover.target)?.skipHistory) return;
            const albumId = getLegacy(slices.hover.target, "albumId");
            if (albumId) {
                const album = cache.getAlbum(albumId) as
                    | (AlbumList & { in_history?: boolean })
                    | undefined;
                if (album) {
                    if (album.in_history || (album.length > 4 && album[0] === 1)) return;
                    album.in_history = true;
                }
            }
            node = slices.hover.target;
            depth = 0;
            do {
                if (node.localName !== "a") continue;
                url = node.href;
                if (url && typeof url === "object" && "baseVal" in url && url.baseVal)
                    url = url.baseVal;
                break;
            } while (
                ++depth < 5 &&
                (node = node.parentNode as
                    | (HTMLElement & { href?: string | { baseVal?: string } })
                    | null) &&
                node.nodeType === 1
            );
            if (typeof url === "string" && url) sendCommand({ cmd: "history", url });
        },

        isEnlargeable: function (
            img: (HTMLElement & { width?: number; height?: number }) | null,
            oImg?: HTMLImageElement | null,
            isOverflow?: boolean
        ) {
            if (!img) return true;
            if (slices.dom.media && slices.dom.media !== slices.dom.image) return true;
            const orig = oImg || (img as HTMLImageElement);
            const width = img.clientWidth;
            const height = img.clientHeight;
            const origWidth = orig.naturalWidth;
            const origHeight = orig.naturalHeight;
            if (
                (origWidth <= 64 && origHeight <= 64 && !isOverflow) ||
                origWidth <= 1 ||
                origHeight <= 1
            )
                return false;
            if (isOverflow) {
                const wr = img.getBoundingClientRect();
                const owr = orig.getBoundingClientRect();
                if (
                    owr.right - 10 > wr.right ||
                    owr.bottom - 10 > wr.bottom ||
                    owr.left + 10 < wr.left ||
                    owr.top + 10 < wr.top
                )
                    return true;
                return false;
            }
            if (img === orig) {
                if (
                    origWidth < 600 &&
                    origHeight < 600 &&
                    Math.abs(origWidth / 2 - (img.width || width)) < 8 &&
                    Math.abs(origHeight / 2 - (img.height || height)) < 8
                )
                    return false;
            } else if (/^[^?#]+\.(?:gif|apng)(?:$|[?#])/.test(orig.src)) return true;
            const [winW, winH] = modules.events.getWinSize();
            if (
                (width >= origWidth || height >= origHeight) &&
                Math.abs(origWidth / origHeight - width / height) <= 0.2
            )
                return false;
            const threshold = cfg.hz.zoomresized ?? 0;
            return (
                (width < winW * 0.9 && 100 - (width * 100) / origWidth >= threshold) ||
                (height < winH * 0.9 && 100 - (height * 100) / origHeight >= threshold)
            );
        },

        not_enlargeable: function () {
            const trg = slices.hover.target;
            if (!trg) return;
            modules.resolver.resetNode(trg);
            setLegacy(trg, "candidates", true);
            loader.reset();
            if (!cfg.hz.markOnHovered) return;
            if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                slices.hover.lastTargetStyle.cursor = trg.style.cursor;
                trg.style.cursor = "not-allowed";
                return;
            }
            if (
                slices.hover.lastTargetStyle.outline === null ||
                slices.hover.lastTargetStyle.outline === undefined
            )
                slices.hover.lastTargetStyle.outline = trg.style.outline;
            slices.hover.lastScrollTarget = trg;
            trg.style.outline = "1px solid purple";
        },

        assign_src: function () {
            const trg = slices.hover.target;
            const img = slices.dom.image;
            const cnt = slices.dom.media;
            const div = slices.dom.popup;
            if (!trg || !img || !cnt || !div || modules.gallery.switchToHiResInFZ()) return;
            const isSvg = Boolean(slices.hover.isSvg);
            const albumId = getLegacy(trg, "albumId");
            if (!isSvg) {
                if (
                    trg !== slices.dom.helperLink &&
                    getNodeMeta(trg)?.thumb &&
                    !loader.isEnlargeable(trg, img as HTMLImageElement)
                ) {
                    if (slices.hover.hdToggleSources && !slices.hover.isHd) {
                        ctx.show("load");
                        modules.gallery.hiResToggle();
                        return;
                    }
                    if (!getLegacy(trg, "fallbackZoom")) {
                        loader.not_enlargeable();
                        return;
                    }
                    ensureNodeMeta(trg).thumb = false;
                }
                if (cnt === img && !img.loaded && getNodeMeta(trg)?.thumb !== false) {
                    let innerThumb: HTMLImageElement | null = null;
                    let thumbOkWidth: boolean | number;
                    let thumbHeight: number;
                    if (albumId) {
                        const album = cache.getAlbum(albumId) || [];
                        const albumEntry = album[album[0] as number] as
                            | [unknown, unknown?, string?]
                            | undefined;
                        const thumb = albumEntry?.[2];
                        if (thumb && thumb !== img.src) {
                            const meta = ensureNodeMeta(trg);
                            meta.thumb = thumb;
                            meta.thumbOk = true;
                        } else {
                            const meta = getNodeMeta(trg);
                            if (meta) {
                                delete meta.thumb;
                                delete meta.thumbOk;
                            }
                            slices.dom.preview?.classList.remove(CSS_CLASSES.show);
                        }
                    } else if (typeof getNodeMeta(trg)?.thumb !== "string") {
                        const trackedMedia = getNodeMeta(trg)?.mediaElement;
                        const trgSrc =
                            (trg as HTMLImageElement).src ||
                            (typeof trackedMedia === "object" &&
                            trackedMedia &&
                            "src" in trackedMedia
                                ? trackedMedia.src
                                : undefined);
                        ensureNodeMeta(trg).thumb = trgSrc || null;
                        if (!getNodeMeta(trg)?.thumb && trg.childElementCount) {
                            innerThumb = trg.querySelector<HTMLImageElement>("img[src]");
                            if (innerThumb) ensureNodeMeta(trg).thumb = innerThumb.src;
                        }
                    }
                    const currentThumb = getNodeMeta(trg)?.thumb;
                    if (currentThumb === img.src) {
                        const meta = getNodeMeta(trg);
                        if (meta) {
                            delete meta.thumb;
                            delete meta.thumbOk;
                        }
                    } else if (typeof currentThumb === "string" && currentThumb) {
                        thumbOkWidth = true;
                        const meta = ensureNodeMeta(trg);
                        if (!meta.thumbOk) {
                            const thumb = (innerThumb || trg) as HTMLImageElement;
                            thumbOkWidth = thumb.naturalWidth || thumb.clientWidth;
                            thumbHeight = thumb.naturalHeight || thumb.clientHeight;
                            meta.thumbOk =
                                Math.abs(
                                    img.naturalWidth / img.naturalHeight -
                                        thumbOkWidth / thumbHeight
                                ) <= 0.2;
                            thumbOkWidth =
                                (thumbOkWidth < 1024 || thumbHeight < 1024) &&
                                thumbOkWidth < img.naturalWidth &&
                                thumbHeight < img.naturalHeight;
                        }
                        if (thumbOkWidth && meta.thumbOk && slices.dom.preview) {
                            slices.dom.preview.style.backgroundImage = `url("${encodeURI(currentThumb)}")`;
                            slices.dom.preview.classList.add(CSS_CLASSES.show);
                        }
                        delete meta.thumb;
                        delete meta.thumbOk;
                    }
                }
            }
            setLegacy(trg, "remaining", undefined);
            const cachedVideo =
                slices.media.videojsSources && slices.media.videojsSources.length > 1
                    ? slices.media.videojsSources.map((s) => ({ src: s.raw, label: s.label }))
                    : slices.media.videojsSrc;
            setLegacy(trg, "candidates", cnt === slices.dom.videojs ? cachedVideo : cnt.src);
            if (!isSvg && img.src) cache.markSeen(img.src);
            ctx.show(true);
            modules.cursor.HD_cursor(slices.hover.isHd !== false);
            if (cfg.hz.history) loader.history();
            if (slices.popup.fullZoomMode === "off" && slices.popup.anim.maxDelay && albumId)
                timers.setTimeout(
                    "no_anim_in_album",
                    function () {
                        if (slices.dom.popup && slices.popup.anim.css) {
                            slices.dom.popup.style.transition = slices.popup.anim.css;
                        }
                    },
                    100
                );
        },

        hide: function (e?: { relatedTarget?: EventTarget | null } | boolean) {
            modules.cursor.HD_cursor(true);
            slices.popup.hidePending = false;
            slices.popup.immediateReload = false;
            clearLoadTimers();
            if (slices.popup.iFrame) {
                sendCommand({ cmd: "from_frame", hide: true });
                return;
            } else ctx.scopes.move.abort();
            if (
                slices.popup.state < 3 ||
                slices.popup.loaderMessage ||
                slices.popup.state === null
            ) {
                if (slices.popup.state >= 2) loader.reset();
                return;
            }
            if (slices.popup.fullZoomMode !== "off") {
                if (!cfg.hz.waitHide) slices.popup.hideTime = Date.now();
                loader.reset();
                return;
            }
            ctx.setState(2);
            slices.dom.loader?.classList.remove(CSS_CLASSES.show);
            slices.dom.cursorIndicator?.classList.remove(CSS_CLASSES.show);
            slices.dom.popup?.classList.remove(CSS_CLASSES.show);
            const relatedTarget =
                e && typeof e === "object"
                    ? (e.relatedTarget as Node | null | undefined)
                    : undefined;
            timers.setTimeout(
                "anim_end",
                () => loader.reset(false, relatedTarget),
                slices.popup.anim.maxDelay
            );
        },

        reset: function (preventImmediateHover?: boolean, target?: Node | null, bubble = true) {
            if (!slices.dom.popup) return;
            if (slices.popup.iFrame && bubble) sendCommand({ cmd: "from_frame", reset: true });
            ctx.abortPopupListeners();
            clearLoadTimers(true);
            slices.hover.node = null;
            slices.popup.loaderMessage = null;
            slices.media.source = undefined;
            slices.media.altM2 = undefined;
            if (doc.fullscreenElement) doc.exitFullscreen();

            modules.events.resetWheelState();

            slices.dom.loader?.classList.remove(CSS_CLASSES.show);
            slices.dom.cursorIndicator?.classList.remove(CSS_CLASSES.show);
            slices.dom.popup.classList.remove(CSS_CLASSES.show);
            slices.dom.popup.classList.remove(
                CSS_CLASSES.video1,
                CSS_CLASSES.video2,
                CSS_CLASSES.album
            );
            loader.stopMedia(slices.dom.media === slices.dom.image);
            slices.media.player?.poster("");
            if (slices.media.player) {
                slices.media.player._qualitySwitch = null;
            }
            slices.media.manualQualityBtn?.setSources([], null);
            if (slices.popup.anim.left || slices.popup.anim.top)
                slices.dom.popup.style.left = slices.dom.popup.style.top = "auto";
            modules.caption.hideCaption({ resetBadge: true, resetTime: true });
            for (const picture of [slices.dom.image, slices.dom.video]) {
                if (!picture?.flip) continue;
                delete picture.flip;
                picture.style.transform = "";
            }
            if (slices.dom.videojs) slices.dom.videojs.dataset.rotate = "";
            if (slices.dom.media) slices.dom.media.filename = undefined;
            if (slices.dom.video) slices.dom.video.filename = undefined;
            retriedNoReferrerUrl = null;
            if (slices.dom.image) {
                slices.dom.image.filename = undefined;
                slices.dom.image.referrerPolicy = "";
            }

            slices.dom.popup.rotationDeg = 0;
            slices.dom.popup.style.transform = "";
            slices.dom.popup.style.transition = "";
            slices.dom.popup.style.animation = "";
            slices.dom.popup.dataset.rotate = "";
            slices.dom.popup.classList.remove(
                CSS_CLASSES.fz,
                CSS_CLASSES.fz1,
                CSS_CLASSES.fz2,
                CSS_CLASSES.dragging
            );
            doc.documentElement.classList.remove(CSS_CLASSES.fz);
            modules.extensionUi.reset();
            slices.popup.fullZoomDefaultSuspended = false;
            slices.input.pauseIsDown = 0;
            modules.cursor.HD_cursor(true);
            if (slices.popup.fullZoomMode !== "off") {
                slices.popup.fullZoomMode = "off";
                slices.popup.isFullZoomDragging = false;
                slices.popup.hideTime = null;
            }
            if (preventImmediateHover) {
                slices.hover.lastScrollTarget = slices.hover.target;
                modules.events.methods.onPageScroll();
            }
            modules.hoverMark.showHVR(false, target);
            modules.cursor.setCursor();
            modules.gallery.gallery(0);
            ctx.setState(1);

            if (!slices.popup.iFrame) {
                sendCommand({ cmd: "to_frame", reset: true });
            }
        }
    };

    return loader;
}
