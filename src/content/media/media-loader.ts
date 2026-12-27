"use strict";

import { cfg, sendCommand } from "../../common/app.ts";
import { resolveExtensionEntry, type ParsedExtensionCaption } from "../extension/extension-tags.ts";
import { normalizeMediaUrl, SVG_RE } from "../runtime/utils.ts";
import { targetMeta } from "../resolver/rule-host.ts";
import { isVideoUrl, normalizeVideoSourceEntry, buildVideoSources } from "./video.ts";
import type {
    AlbumList,
    MediaCache,
    TimerRegistry,
    VideoSource,
    ViewerSlices
} from "../../types/viewer.ts";

interface MediaLoaderDeps {
    cache: MediaCache;
    timers: TimerRegistry;
    rotate(deg?: number | boolean): void;
    resetWheelState(): void;
    getTopWinSize(): [number, number];
    create(): void;
    show(msg?: string | boolean | null): void;
    httpPrepend(url: string): string;
    openVideojs(src: string, sources: VideoSource[]): void;
    setPlayerNaturalSize(w: number, h: number): void;
    hideCaption(opts?: { resetBadge?: boolean; resetTime?: boolean }): void;
    resetNode(node: HTMLElement | null | undefined, keepAlbum?: boolean): void;
    switchToHiResInFZ(): boolean;
    hiResToggle(): void;
    HD_cursor(reset?: boolean): void;
    setState(state: number, force?: boolean): void;
    showHVR(visible?: boolean, target?: Node | null): void;
    setCursor(cursor?: string): void;
    gallery(state?: number): void;
    abortMoveListeners(): void;
    abortPopupListeners(): void;
    onPageScroll(): void;
    renderExtension?(ext: ParsedExtensionCaption | null | undefined): void;
    resetExtension?(): void;
}

/**
 * Manages media loading, readiness polling, fallback/error handling,
 * enlargeability checks, history recording, hiding, and popup reset.
 */
export function createMediaLoader(
    slices: ViewerSlices,
    win: Window,
    doc: Document,
    {
        cache,
        timers,
        rotate,
        resetWheelState,
        getTopWinSize,
        create,
        show,
        httpPrepend,
        openVideojs,
        setPlayerNaturalSize,
        hideCaption,
        resetNode,
        switchToHiResInFZ,
        hiResToggle,
        HD_cursor,
        setState,
        showHVR,
        setCursor,
        gallery,
        abortMoveListeners,
        abortPopupListeners,
        onPageScroll,
        renderExtension,
        resetExtension
    }: MediaLoaderDeps
) {
    const loader = {
        parseExtensionItem(item: unknown) {
            return resolveExtensionEntry(item, win.innerHeight)?.entry;
        },

        set: function (src: unknown) {
            let srcLeft: string[];
            let srcHD: string[];
            if (!src) return;
            if (slices.popup.iFrame) {
                const trgEl = slices.hover.target;
                const albumId = targetMeta.getAlbumId(trgEl);
                const thumb = targetMeta.getThumb(trgEl);
                sendCommand({
                    cmd: "from_frame",
                    src: src,
                    thumb: thumb ? [thumb, targetMeta.isThumbOk(trgEl)] : null,
                    album: albumId ? { id: albumId, list: cache.getAlbum(albumId) } : null,
                    caption: targetMeta.getCaption(trgEl),
                    x: slices.popup.x,
                    y: slices.popup.y,
                    x0: slices.popup.x0,
                    y0: slices.popup.y0,
                    tbox: slices.popup.targetRect
                });
                return;
            }
            timers.clear("onReady");
            create();
            const div = slices.dom.popup;
            const trg = slices.hover.target;
            if (!div || !trg) return;
            div.classList.remove("video1", "video2");
            let videoSources: VideoSource[] = [];
            let resolvedSrc = "";
            if (Array.isArray(src)) {
                if (!src.length) {
                    show("R_load");
                    return;
                }
                srcLeft = [];
                srcHD = [];
                const leftEntries: Array<{ raw: string; label: string | null }> = [];
                const hdEntries: Array<{ raw: string; label: string | null }> = [];
                for (let index = 0; index < src.length; ++index) {
                    const entry = normalizeVideoSourceEntry(src[index]);
                    if (!entry) continue;
                    if (entry.raw[0] === "#") {
                        srcHD.push(normalizeMediaUrl(entry.raw, httpPrepend));
                        hdEntries.push(entry);
                    } else {
                        srcLeft.push(normalizeMediaUrl(entry.raw, httpPrepend));
                        leftEntries.push(entry);
                    }
                }
                const orderedEntries = cfg.hz.hiRes
                    ? hdEntries.concat(leftEntries)
                    : leftEntries.concat(hdEntries);
                videoSources = buildVideoSources(orderedEntries, httpPrepend);
                if (!srcLeft.length) srcLeft = srcHD;
                else if (srcHD.length) {
                    targetMeta.setHd(trg, Boolean(cfg.hz.hiRes));
                    const alt = cfg.hz.hiRes ? srcLeft : srcHD;
                    targetMeta.setHdToggleSources(trg, alt.length > 1 ? alt : alt[0]);
                    srcLeft = cfg.hz.hiRes ? srcHD : srcLeft;
                }
                targetMeta.setRemainingSources(trg, srcLeft);
                resolvedSrc = srcLeft[0] ?? "";
                if (!resolvedSrc) {
                    show("R_load");
                    return;
                }
            } else {
                const entry = normalizeVideoSourceEntry(src);
                if (entry) {
                    resolvedSrc = entry.raw[0] === "#" ? entry.raw.slice(1) : entry.raw;
                    videoSources = buildVideoSources([entry], httpPrepend);
                } else if (typeof src === "string") {
                    resolvedSrc = src[0] === "#" ? src.slice(1) : src;
                }
            }
            if (!resolvedSrc) return;
            resolvedSrc = normalizeMediaUrl(resolvedSrc, httpPrepend);
            renderExtension?.(targetMeta.getExtensionMeta(trg));
            if (SVG_RE.test(resolvedSrc)) targetMeta.setSvg(trg, true);
            else targetMeta.setSvg(trg, undefined);
            if (slices.dom.media && resolvedSrc === slices.dom.media.src) {
                loader.checkContentReadiness(false);
                return;
            }
            if (isVideoUrl(resolvedSrc)) {
                if (!slices.dom.videojs) show("load");
                openVideojs(resolvedSrc, videoSources);
                return;
            }
            slices.media.player?.pause();
            slices.media.onVideojsReady = null;
            if (slices.dom.media !== slices.dom.image) {
                slices.dom.media = slices.dom.image;
            }
            const cnt = slices.dom.media;
            const img = slices.dom.image;
            if (!cnt || !img) return;
            slices.dom.preview?.classList.remove("show");
            const isSvg = Boolean(targetMeta.isSvg(trg));
            cnt.loaded = isSvg || cache.isFullyLoaded(resolvedSrc);
            if (!isSvg && !cache.hasLoaded(resolvedSrc) && cfg.hz.preload === 1)
                new Image().src = resolvedSrc;
            if (cnt.src && slices.dom.postview) {
                slices.dom.postview.style.backgroundImage = `url("${encodeURI(cnt.src)}")`;
                slices.dom.postview.classList.add("show");
            }
            cnt.removeAttribute("src");
            cnt.src = resolvedSrc;
            loader.checkContentReadiness(!resolvedSrc.startsWith("data:image/"));
        },

        checkContentReadiness: function (showLoader?: boolean) {
            if (!slices.dom.media) return;
            if (slices.dom.media.naturalWidth) {
                loader.assign_src();
                return;
            }
            if (showLoader) show("load");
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
                setPlayerNaturalSize(
                    slices.media.player.videoWidth() || 640,
                    slices.media.player.videoHeight() || 480
                );
                slices.dom.popup.classList.add(
                    slices.media.player.tech_?.src().startsWith("blob:") ? "video2" : "video1"
                );
            } else if (!slices.dom.image?.naturalWidth) return;
            timers.clear("onReady");
            slices.dom.postview?.classList.remove("show");
            // an album step can switch between an image and a video, which turn differently
            rotate(0);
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
                (target !== slices.dom.media && target !== slices.media.player)
            )
                return;
            slices.dom.postview?.classList.remove("show");
            let nextSrc: unknown;
            const trg = slices.hover.target;
            const srcResArr = targetMeta.getRemainingSources(trg);
            const src = typeof target.src === "function" ? String(target.src() ?? "") : target.src;
            if (!src) return;
            if (typeof target.removeAttribute === "function") target.removeAttribute("src");
            do nextSrc = Array.isArray(srcResArr) ? srcResArr.shift() : null;
            while (nextSrc === src);
            if (!Array.isArray(srcResArr) || !srcResArr.length)
                targetMeta.setRemainingSources(trg, nextSrc || undefined);
            const hdToggle = targetMeta.getHdToggleSources(trg);
            const fallbackZoom = targetMeta.getFallbackZoom(trg);
            if (nextSrc && !(typeof nextSrc === "object" && "URL" in nextSrc)) {
                loader.set(nextSrc);
            } else if (hdToggle) {
                nextSrc = hdToggle;
                targetMeta.setHdToggleSources(trg, undefined);
                targetMeta.setHd(trg, undefined);
                loader.set(nextSrc);
            } else if (fallbackZoom) {
                loader.set(fallbackZoom);
                targetMeta.setFallbackZoom(trg, undefined);
            } else {
                hideCaption();
                targetMeta.setRemainingSources(trg, undefined);
                if (target !== slices.media.player) {
                    show("R_load");
                }
            }
            console.info(`${cfg.app?.name}: Load error > ${src}`, event);
        },

        content_onload: function (this: HTMLImageElement & { loaded?: boolean }, e?: Event) {
            this.loaded = true;
            if (slices.hover.target) targetMeta.setRemainingSources(slices.hover.target, undefined);
            if (
                cache.hasLoaded(this.src) &&
                !(targetMeta.isSvg(slices.hover.target) || targetMeta.isSvg(e?.target))
            )
                cache.markLoaded(this.src);
            slices.dom.preview?.classList.remove("show");
            slices.dom.postview?.classList.remove("show");
        },

        history: function () {
            let url: unknown;
            let depth: number;
            let node: (HTMLElement & { href?: string | { baseVal?: string } }) | null;
            if (!slices.dom.media || !slices.hover.target || chrome?.extension?.inIncognitoContext)
                return;
            if (targetMeta.shouldSkipHistory(slices.hover.target)) return;
            const albumId = targetMeta.getAlbumId(slices.hover.target);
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
            const [topWinW, topWinH] = getTopWinSize();
            if (
                (width >= origWidth || height >= origHeight) &&
                Math.abs(origWidth / origHeight - width / height) <= 0.2
            )
                return false;
            const threshold = cfg.hz.zoomresized ?? 0;
            return (
                (width < topWinW * 0.9 && 100 - (width * 100) / origWidth >= threshold) ||
                (height < topWinH * 0.9 && 100 - (height * 100) / origHeight >= threshold)
            );
        },

        not_enlargeable: function () {
            const trg = slices.hover.target;
            if (!trg) return;
            resetNode(trg);
            targetMeta.setCandidates(trg, true);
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
            if (!trg || !img || !cnt || !div || switchToHiResInFZ()) return;
            const isSvg = Boolean(targetMeta.isSvg(trg));
            const albumId = targetMeta.getAlbumId(trg);
            if (!isSvg) {
                if (
                    trg !== slices.dom.helperLink &&
                    targetMeta.getThumb(trg) &&
                    !loader.isEnlargeable(trg, img as HTMLImageElement)
                ) {
                    if (targetMeta.getHdToggleSources(trg) && !targetMeta.isHd(trg)) {
                        show("load");
                        hiResToggle();
                        return;
                    }
                    if (!targetMeta.getFallbackZoom(trg)) {
                        loader.not_enlargeable();
                        return;
                    }
                    targetMeta.setThumb(trg, false);
                }
                if (cnt === img && !img.loaded && targetMeta.getThumb(trg) !== false) {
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
                            targetMeta.setThumb(trg, thumb);
                            targetMeta.setThumbOk(trg, true);
                        } else {
                            targetMeta.setThumb(trg, undefined);
                            targetMeta.setThumbOk(trg, undefined);
                            slices.dom.preview?.classList.remove("show");
                        }
                    } else if (typeof targetMeta.getThumb(trg) !== "string") {
                        const trackedMedia = targetMeta.getMediaElement(trg);
                        const trgSrc =
                            (trg as HTMLImageElement).src ||
                            (typeof trackedMedia === "object" &&
                            trackedMedia &&
                            "src" in trackedMedia
                                ? trackedMedia.src
                                : undefined);
                        targetMeta.setThumb(trg, trgSrc || null);
                        if (!targetMeta.getThumb(trg) && trg.childElementCount) {
                            innerThumb = trg.querySelector<HTMLImageElement>("img[src]");
                            if (innerThumb) targetMeta.setThumb(trg, innerThumb.src);
                        }
                    }
                    const currentThumb = targetMeta.getThumb(trg);
                    if (currentThumb === img.src) {
                        targetMeta.setThumb(trg, undefined);
                        targetMeta.setThumbOk(trg, undefined);
                    } else if (typeof currentThumb === "string" && currentThumb) {
                        thumbOkWidth = true;
                        if (!targetMeta.isThumbOk(trg)) {
                            const thumb = (innerThumb || trg) as HTMLImageElement;
                            thumbOkWidth = thumb.naturalWidth || thumb.clientWidth;
                            thumbHeight = thumb.naturalHeight || thumb.clientHeight;
                            targetMeta.setThumbOk(
                                trg,
                                Math.abs(
                                    img.naturalWidth / img.naturalHeight -
                                        thumbOkWidth / thumbHeight
                                ) <= 0.2
                            );
                            thumbOkWidth =
                                (thumbOkWidth < 1024 || thumbHeight < 1024) &&
                                thumbOkWidth < img.naturalWidth &&
                                thumbHeight < img.naturalHeight;
                        }
                        if (thumbOkWidth && targetMeta.isThumbOk(trg) && slices.dom.preview) {
                            slices.dom.preview.style.backgroundImage = `url("${encodeURI(currentThumb)}")`;
                            slices.dom.preview.classList.add("show");
                        }
                        targetMeta.setThumb(trg, undefined);
                        targetMeta.setThumbOk(trg, undefined);
                    }
                }
            }
            targetMeta.setRemainingSources(trg, undefined);
            targetMeta.setCandidates(
                trg,
                cnt === slices.dom.videojs ? targetMeta.getSourceUrl(slices.dom.videojs) : cnt.src
            );
            if (!isSvg && img.src) cache.markSeen(img.src);
            show(true);
            HD_cursor(targetMeta.isHd(trg) !== false);
            if (cfg.hz.history) loader.history();
            if (!slices.popup.fullZoom && slices.popup.anim.maxDelay && albumId)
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
            HD_cursor(true);
            slices.popup.hidePending = false;
            if (slices.popup.iFrame) {
                sendCommand({ cmd: "from_frame", hide: true });
                return;
            } else abortMoveListeners();
            if (
                slices.popup.state < 3 ||
                slices.popup.loaderMessage ||
                slices.popup.state === null
            ) {
                if (slices.popup.state >= 2) loader.reset();
                return;
            }
            if (slices.popup.fullZoom) {
                if (!cfg.hz.waitHide) slices.popup.hideTime = Date.now();
                loader.reset();
                return;
            }
            setState(2);
            slices.dom.loader?.classList.remove("show");
            slices.dom.cursorIndicator?.classList.remove("show");
            slices.dom.popup?.classList.remove("show");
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
            abortPopupListeners();
            slices.hover.node = null;
            slices.popup.loaderMessage = null;
            slices.media.onVideojsReady = null;
            if (doc.fullscreenElement) doc.exitFullscreen();

            resetWheelState();

            slices.dom.loader?.classList.remove("show");
            slices.dom.cursorIndicator?.classList.remove("show");
            slices.dom.popup.classList.remove("show");
            slices.dom.popup.classList.remove("video1", "video2", "album");
            if (slices.dom.media && slices.dom.media === slices.dom.image)
                slices.dom.media.removeAttribute("src");
            slices.media.player?.pause();
            slices.media.player?.poster("");
            if (slices.media.player) {
                slices.media.player._qualitySwitch = null;
                slices.media.player._manualSources = [];
            }
            slices.media.manualQualityBtn?.setSources([], null);
            if (slices.dom.videojs) targetMeta.setSourceUrl(slices.dom.videojs, undefined);
            if (slices.popup.anim.left || slices.popup.anim.top)
                slices.dom.popup.style.left = slices.dom.popup.style.top = "auto";
            hideCaption({ resetBadge: true, resetTime: true });
            for (const picture of [slices.dom.image, slices.dom.video]) {
                if (!picture?.scale) continue;
                delete picture.scale;
                picture.style.transform = "";
            }
            if (slices.dom.videojs) slices.dom.videojs.dataset.rotate = "";
            if (slices.dom.media) slices.dom.media.filename = undefined;
            if (slices.dom.video) slices.dom.video.filename = undefined;
            if (slices.dom.image) slices.dom.image.filename = undefined;

            slices.dom.popup.rotationDeg = 0;
            slices.dom.popup.style.transform = "";
            slices.dom.popup.dataset.rotate = "";
            slices.dom.popup.classList.remove("fz", "fz1", "fz2", "dragging");
            doc.documentElement.classList.remove("imagus-fz");
            resetExtension?.();
            slices.popup.fullZoomDefaultSuspended = false;
            slices.input.pauseIsDown = 0;
            HD_cursor(true);
            if (slices.popup.fullZoom) {
                slices.popup.fullZoom = false;
                slices.popup.hideTime = null;
            }
            if (preventImmediateHover) {
                slices.hover.lastScrollTarget = slices.hover.target;
                onPageScroll();
            }
            showHVR(false, target);
            setCursor();
            gallery(0);
            setState(1);

            if (!slices.popup.iFrame) {
                sendCommand({ cmd: "to_frame", reset: true });
            }
        }
    };

    return loader;
}
