"use strict";

import { Port, cfg, sendRuntimeMessage } from "../common/app.ts";
import { rgxIsSVG } from "./utils.ts";
import { isVideoUrl, normalizeVideoSourceEntry, buildVideoSources } from "./video.ts";
import type {
    AlbumList,
    MediaCache,
    TimerRegistry,
    VideoSource,
    ViewerState
} from "../types/viewer.ts";

interface MediaLoaderDeps {
    cache: MediaCache;
    timers: TimerRegistry;
    rotate(deg?: number | boolean): void;
    resetWheelState(): void;
    getTopWinSize(): [number, number];
}

/**
 * Manages media loading, readiness polling, fallback/error handling,
 * enlargeability checks, history recording, hiding, and popup reset.
 */
export function createMediaLoader(
    viewer: ViewerState,
    win: Window,
    doc: Document,
    { cache, timers, rotate, resetWheelState, getTopWinSize }: MediaLoaderDeps
) {
    const loader = {
        parseExtensionItem(item: unknown) {
            if (!Array.isArray(item) || typeof item[1] !== "string") return;
            const match =
                /<imagus-extension type="videojs" url="(.+)">.*<\/imagus-extension>(.*)/i.exec(
                    item[1]
                );
            if (match) return [match[1], match[2], item[2]];
        },

        set: function (src: unknown) {
            let srcLeft: string[];
            let srcHD: string[];
            if (!src) return;
            if (viewer.iFrame) {
                const trgEl = viewer.TRG;
                sendRuntimeMessage({
                    cmd: "from_frame",
                    src: src,
                    thumb: trgEl?.IMGS_thumb ? [trgEl.IMGS_thumb, trgEl.IMGS_thumb_ok] : null,
                    album: trgEl?.IMGS_album
                        ? { id: trgEl.IMGS_album, list: cache.getAlbum(trgEl.IMGS_album) }
                        : null,
                    caption: trgEl?.IMGS_caption,
                    x: viewer.x,
                    y: viewer.y,
                    x0: viewer.x0,
                    y0: viewer.y0,
                    tbox: viewer.TBOX
                });
                return;
            }
            timers.clear("onReady");
            (viewer.create as () => void)();
            const div = viewer.DIV;
            const trg = viewer.TRG;
            if (!div || !trg) return;
            div.classList.remove("video1", "video2");
            let videoSources: VideoSource[] = [];
            const httpPrepend = viewer.httpPrepend as (url: string) => string;
            let resolvedSrc = "";
            if (Array.isArray(src)) {
                if (!src.length) {
                    (viewer.show as (msg: string) => void)("R_load");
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
                        srcHD.push(httpPrepend(entry.raw.slice(1)));
                        hdEntries.push(entry);
                    } else {
                        srcLeft.push(httpPrepend(entry.raw));
                        leftEntries.push(entry);
                    }
                }
                const orderedEntries = cfg.hz.hiRes
                    ? hdEntries.concat(leftEntries)
                    : leftEntries.concat(hdEntries);
                videoSources = buildVideoSources(orderedEntries, httpPrepend);
                if (!srcLeft.length) srcLeft = srcHD;
                else if (srcHD.length) {
                    trg.IMGS_HD = Boolean(cfg.hz.hiRes);
                    const alt = cfg.hz.hiRes ? srcLeft : srcHD;
                    trg.IMGS_HD_stack = alt.length > 1 ? alt : alt[0];
                    srcLeft = cfg.hz.hiRes ? srcHD : srcLeft;
                }
                trg.IMGS_c_resolved = srcLeft;
                resolvedSrc = srcLeft[0] ?? "";
                if (!resolvedSrc) {
                    (viewer.show as (m: string) => void)("R_load");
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
            if (resolvedSrc[1] === "/") resolvedSrc = httpPrepend(resolvedSrc);
            if (resolvedSrc.includes("&amp;")) resolvedSrc = resolvedSrc.replace(/&amp;/g, "&");
            if (rgxIsSVG.test(resolvedSrc)) trg.IMGS_SVG = true;
            else delete trg.IMGS_SVG;
            if (viewer.CNT && resolvedSrc === viewer.CNT.src) {
                loader.checkContentRediness(resolvedSrc, false);
                return;
            }
            if (isVideoUrl(resolvedSrc)) {
                if (!viewer.VIDEOJS) (viewer.show as (m: string) => void)("load");
                (viewer.openVideojs as (s: string, srcs: VideoSource[]) => void)(
                    resolvedSrc,
                    videoSources
                );
                return;
            }
            viewer.PLAYER?.pause();
            viewer.onVideojsReady = null;
            if (viewer.CNT !== viewer.IMG) {
                viewer.CNT = viewer.IMG;
            }
            const cnt = viewer.CNT;
            const img = viewer.IMG;
            if (!cnt || !img) return;
            viewer.PREVIEW?.classList.remove("show");
            cnt.loaded = trg.IMGS_SVG || cache.isFullyLoaded(resolvedSrc);
            if (!trg.IMGS_SVG && !cache.hasLoaded(resolvedSrc) && cfg.hz.preload === 1)
                new Image().src = resolvedSrc;
            if (cnt.src && viewer.POSTVIEW) {
                viewer.POSTVIEW.style.backgroundImage = `url("${encodeURI(cnt.src)}")`;
                viewer.POSTVIEW.classList.add("show");
            }
            cnt.removeAttribute("src");
            if (trg.IMGS_SVG && !cache.getSvgSize(resolvedSrc)) {
                let svg: (HTMLImageElement & { counter?: number }) | null =
                    doc.createElement("img");
                svg.style.cssText = [
                    "position: fixed",
                    "visibility: hidden",
                    "max-width: 500px",
                    ""
                ].join(" !important;");
                svg.onerror = function (e) {
                    timers.clear("onReady");
                    if (svg?.parentNode) svg.parentNode.removeChild(svg);
                    svg = null;
                    if (viewer.IMG) loader.content_onerror.call(viewer.IMG, e);
                };
                svg.src = resolvedSrc;
                svg.counter = 0;
                timers.setInterval(
                    "onReady",
                    function () {
                        if (!svg) return;
                        svg.counter = (svg.counter ?? 0) + 1;
                        if (svg.width || svg.counter > 300) {
                            const hasDims = svg.naturalWidth > 0 && svg.naturalHeight > 0;
                            timers.clear("onReady");
                            if (svg.parentNode) svg.parentNode.removeChild(svg);
                            if (hasDims) {
                                cache.setSvgSize(resolvedSrc, [
                                    svg.naturalWidth,
                                    svg.naturalHeight
                                ]);
                                img.src = resolvedSrc;
                                loader.assign_src();
                            } else (viewer.show as (m: string) => void)("R_load");
                            svg = null;
                        }
                    },
                    100
                );
                doc.body.appendChild(svg);
                (viewer.show as (m: string) => void)("load");
                return;
            }
            cnt.src = resolvedSrc;
            loader.checkContentRediness(resolvedSrc, !resolvedSrc.startsWith("data:image/"));
        },

        checkContentRediness: function (src: string, showLoader?: boolean) {
            if (!viewer.CNT) return;
            if (viewer.CNT.naturalWidth || (viewer.TRG?.IMGS_SVG && cache.getSvgSize(src))) {
                loader.assign_src();
                return;
            }
            if (showLoader) (viewer.show as (m: string) => void)("load");
            timers.setInterval(
                "onReady",
                loader.content_onready,
                viewer.CNT === viewer.IMG ? 100 : 300
            );
        },

        content_onready: function () {
            if (!viewer.CNT || !viewer.fireHide) {
                timers.clear("onReady");
                if (!viewer.fireHide) loader.reset();
                return;
            }
            if (viewer.CNT === viewer.VIDEOJS) {
                if (!viewer.PLAYER || !viewer.DIV) return;
                (viewer.setPlayerNaturalSize as (w: number, h: number) => void)(
                    viewer.PLAYER.videoWidth() || 640,
                    viewer.PLAYER.videoHeight() || 480
                );
                viewer.DIV.classList.add(
                    viewer.PLAYER.tech_?.src().startsWith("blob:") ? "video2" : "video1"
                );
            } else if (!viewer.IMG?.naturalWidth) return;
            timers.clear("onReady");
            viewer.POSTVIEW?.classList.remove("show");
            // an album step can switch between an image and a video, which turn differently
            rotate(0);
            loader.assign_src();
        },

        content_onerror: function (
            this: { src?: string | (() => string); removeAttribute?: (attr: string) => void },
            event?: Event | string
        ) {
            timers.clear("onReady");
            if (!viewer.TRG || (this !== viewer.CNT && this !== viewer.PLAYER)) return;
            viewer.POSTVIEW?.classList.remove("show");
            let nextSrc: unknown;
            const trg = viewer.TRG;
            const srcResArr = trg.IMGS_c_resolved;
            const src = typeof this.src === "function" ? this.src() : this.src;
            if (!src) return;
            if (typeof this.removeAttribute === "function") this.removeAttribute("src");
            do nextSrc = Array.isArray(srcResArr) ? srcResArr.shift() : null;
            while (nextSrc === src);
            if (!Array.isArray(srcResArr) || !srcResArr.length)
                if (nextSrc) trg.IMGS_c_resolved = nextSrc;
                else delete trg.IMGS_c_resolved;
            if (nextSrc && !(typeof nextSrc === "object" && "URL" in nextSrc)) {
                loader.set(nextSrc);
            } else if (trg.IMGS_HD_stack) {
                nextSrc = trg.IMGS_HD_stack;
                delete trg.IMGS_HD_stack;
                delete trg.IMGS_HD;
                loader.set(nextSrc);
            } else if (trg.IMGS_fallback_zoom) {
                loader.set(trg.IMGS_fallback_zoom);
                delete trg.IMGS_fallback_zoom;
            } else {
                (viewer.hideCaption as () => void)();
                delete trg.IMGS_c_resolved;
                if (this !== viewer.PLAYER) {
                    (viewer.show as (msg: string) => void)("R_load");
                }
            }
            console.info(`${cfg.app?.name}: Load error > ${src}`, event);
        },

        content_onload: function (this: HTMLImageElement & { loaded?: boolean }, e?: Event) {
            this.loaded = true;
            if (viewer.TRG) delete viewer.TRG.IMGS_c_resolved;
            if (
                cache.hasLoaded(this.src) &&
                !(viewer.TRG?.IMGS_SVG || (e as { IMGS_SVG?: boolean } | undefined)?.IMGS_SVG)
            )
                cache.markLoaded(this.src);
            viewer.PREVIEW?.classList.remove("show");
            viewer.POSTVIEW?.classList.remove("show");
        },

        history: function (manual?: boolean) {
            let url: unknown;
            let depth: number;
            let node: (HTMLElement & { href?: string | { baseVal?: string } }) | null;
            if (!viewer.CNT || !viewer.TRG || chrome?.extension?.inIncognitoContext) return;
            if (manual) {
                cfg.hz.history = !cfg.hz.history;
                return;
            }
            const isManual = manual !== undefined;
            if (!isManual && viewer.TRG.IMGS_nohistory) return;
            if (viewer.TRG.IMGS_album) {
                const album = cache.getAlbum(viewer.TRG.IMGS_album) as
                    | (AlbumList & { in_history?: boolean })
                    | undefined;
                if (album) {
                    if (!isManual && (album.in_history || (album.length > 4 && album[0] === 1)))
                        return;
                    album.in_history = !album.in_history;
                }
            }
            node = viewer.TRG;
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
            if (url) Port.send({ cmd: "history", url, manual: isManual });
        },

        isEnlargeable: function (
            img: (HTMLElement & { width?: number; height?: number }) | null,
            oImg?: HTMLImageElement | null,
            isOverflow?: boolean
        ) {
            if (!img) return true;
            if (viewer.CNT && viewer.CNT !== viewer.IMG) return true;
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
            const trg = viewer.TRG;
            if (!trg) return;
            (viewer.resetNode as (n: HTMLElement) => void)(trg);
            trg.IMGS_c = true;
            loader.reset();
            if (!cfg.hz.markOnHovered) return;
            if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                viewer.lastTRGStyle.cursor = trg.style.cursor;
                trg.style.cursor = "not-allowed";
                return;
            }
            if (viewer.lastTRGStyle.outline === null || viewer.lastTRGStyle.outline === undefined)
                viewer.lastTRGStyle.outline = trg.style.outline;
            viewer.lastScrollTRG = trg;
            trg.style.outline = "1px solid purple";
        },

        assign_src: function () {
            const trg = viewer.TRG;
            const img = viewer.IMG;
            const cnt = viewer.CNT;
            const div = viewer.DIV;
            if (!trg || !img || !cnt || !div || (viewer.switchToHiResInFZ as () => boolean)())
                return;
            if (!trg.IMGS_SVG) {
                if (
                    trg !== viewer.HLP &&
                    trg.IMGS_thumb &&
                    !loader.isEnlargeable(trg, img as HTMLImageElement)
                ) {
                    if (trg.IMGS_HD_stack && !trg.IMGS_HD) {
                        (viewer.show as (m: string) => void)("load");
                        (viewer.hiResToggle as () => void)();
                        return;
                    }
                    if (!trg.IMGS_fallback_zoom) {
                        loader.not_enlargeable();
                        return;
                    }
                    trg.IMGS_thumb = false;
                }
                if (cnt === img && !img.loaded && trg.IMGS_thumb !== false) {
                    let innerThumb: HTMLImageElement | null = null;
                    let thumbOkWidth: boolean | number;
                    let thumbHeight: number;
                    if (trg.IMGS_album) {
                        const album = cache.getAlbum(trg.IMGS_album) || [];
                        const albumEntry = album[album[0] as number] as
                            | [unknown, unknown?, string?]
                            | undefined;
                        const thumb = albumEntry?.[2];
                        if (thumb && thumb !== img.src) {
                            trg.IMGS_thumb = thumb;
                            trg.IMGS_thumb_ok = true;
                        } else {
                            delete trg.IMGS_thumb;
                            delete trg.IMGS_thumb_ok;
                            viewer.PREVIEW?.classList.remove("show");
                        }
                    } else if (typeof trg.IMGS_thumb !== "string") {
                        const trgSrc =
                            (trg as HTMLImageElement).src ||
                            (typeof trg.IMGS_MEDIA === "object" ? trg.IMGS_MEDIA?.src : undefined);
                        trg.IMGS_thumb = trgSrc || null;
                        if (!trg.IMGS_thumb && trg.childElementCount) {
                            innerThumb = trg.querySelector<HTMLImageElement>("img[src]");
                            if (innerThumb) trg.IMGS_thumb = innerThumb.src;
                        }
                    }
                    if (trg.IMGS_thumb === img.src) {
                        delete trg.IMGS_thumb;
                        delete trg.IMGS_thumb_ok;
                    } else if (typeof trg.IMGS_thumb === "string" && trg.IMGS_thumb) {
                        thumbOkWidth = true;
                        if (!trg.IMGS_thumb_ok) {
                            const thumb = (innerThumb || trg) as HTMLImageElement;
                            thumbOkWidth = thumb.naturalWidth || thumb.clientWidth;
                            thumbHeight = thumb.naturalHeight || thumb.clientHeight;
                            trg.IMGS_thumb_ok =
                                Math.abs(
                                    img.naturalWidth / img.naturalHeight -
                                        thumbOkWidth / thumbHeight
                                ) <= 0.2;
                            thumbOkWidth =
                                (thumbOkWidth < 1024 || thumbHeight < 1024) &&
                                thumbOkWidth < img.naturalWidth &&
                                thumbHeight < img.naturalHeight;
                        }
                        if (thumbOkWidth && trg.IMGS_thumb_ok && viewer.PREVIEW) {
                            viewer.PREVIEW.style.backgroundImage = `url("${encodeURI(trg.IMGS_thumb)}")`;
                            viewer.PREVIEW.classList.add("show");
                        }
                        delete trg.IMGS_thumb;
                        delete trg.IMGS_thumb_ok;
                    }
                }
            }
            delete trg.IMGS_c_resolved;
            trg.IMGS_c = cnt === viewer.VIDEOJS ? viewer.VIDEOJS?.IMGS_src : cnt.src;
            if (!trg.IMGS_SVG && img.src) cache.markSeen(img.src);
            (viewer.show as (m: boolean) => void)(true);
            (viewer.HD_cursor as (r: boolean) => void)(trg.IMGS_HD !== false);
            if (cfg.hz.history) loader.history();
            if (!viewer.fullZm && viewer.anim.maxDelay && trg.IMGS_album)
                timers.setTimeout(
                    "no_anim_in_album",
                    function () {
                        if (viewer.DIV && viewer.anim.css) {
                            viewer.DIV.style.transition = viewer.anim.css;
                        }
                    },
                    100
                );
        },

        hide: function (e: { relatedTarget?: EventTarget | null }) {
            (viewer.HD_cursor as (r: boolean) => void)(true);
            viewer.fireHide = false;
            if (viewer.iFrame) {
                sendRuntimeMessage({ cmd: "from_frame", hide: true });
                return;
            } else win.removeEventListener("mousemove", viewer.m_move as EventListener, true);
            if (viewer.state < 3 || viewer.LDR_msg || viewer.state === null) {
                if (viewer.state >= 2) loader.reset();
                return;
            }
            if (viewer.fullZm) {
                if (!cfg.hz.waitHide) viewer.hideTime = Date.now();
                loader.reset();
                return;
            }
            (viewer.setState as (s: number) => void)(2);
            viewer.LDR?.classList.remove("show");
            viewer.CUR?.classList.remove("show");
            viewer.DIV?.classList.remove("show");
            timers.setTimeout(
                "anim_end",
                () => loader.reset(false, e?.relatedTarget as Node | null | undefined),
                viewer.anim.maxDelay
            );
        },

        reset: function (preventImmediateHover?: boolean, target?: Node | null, buble = true) {
            if (!viewer.DIV) return;
            if (viewer.iFrame && buble) sendRuntimeMessage({ cmd: "from_frame", reset: true });
            if (viewer.state > 0)
                win.removeEventListener("mousemove", viewer.m_move as EventListener, true);
            viewer.node = null;
            viewer.LDR_msg = null;
            viewer.onVideojsReady = null;
            win.removeEventListener("wheel", viewer.onWheel as EventListener, true);
            if (doc.fullscreenElement) doc.exitFullscreen();

            resetWheelState();

            viewer.LDR?.classList.remove("show");
            viewer.CUR?.classList.remove("show");
            viewer.DIV.classList.remove("show");
            viewer.DIV.classList.remove("video1", "video2", "album");
            if (viewer.CNT && viewer.CNT === viewer.IMG) viewer.CNT.removeAttribute("src");
            if (viewer.TBAR) viewer.TBAR.style.display = "";
            viewer.PLAYER?.pause();
            viewer.PLAYER?.poster("");
            if (viewer.PLAYER) {
                viewer.PLAYER._qualitySwitch = null;
                viewer.PLAYER._manualSources = [];
            }
            viewer.manualQualityBtn?.setSources([], null);
            if (viewer.VIDEOJS) viewer.VIDEOJS.IMGS_src = undefined;
            if (viewer.anim.left || viewer.anim.top)
                viewer.DIV.style.left = viewer.DIV.style.top = "auto";
            (viewer.hideCaption as (o: Record<string, boolean>) => void)({
                resetBadge: true,
                resetTime: true
            });
            for (const picture of [viewer.IMG, viewer.VID]) {
                if (!picture?.scale) continue;
                delete picture.scale;
                picture.style.transform = "";
            }
            if (viewer.VIDEOJS) viewer.VIDEOJS.dataset.rotate = "";
            if (viewer.CNT) viewer.CNT.filename = undefined;
            if (viewer.VID) viewer.VID.filename = undefined;
            if (viewer.IMG) viewer.IMG.filename = undefined;

            viewer.DIV.curdeg = 0;
            viewer.DIV.style.transform = "";
            viewer.DIV.dataset.rotate = "";
            viewer.DIV.classList.remove("fz", "fz1", "fz2", "dragging");
            doc.documentElement.classList.remove("imagus-fz");
            viewer.fzDefaultSuspended = false;
            viewer.pauseIsDown = 0;
            win.removeEventListener("keyup", viewer.keyup_pause as EventListener, true);
            (viewer.HD_cursor as (r: boolean) => void)(true);
            if (viewer.fullZm) {
                viewer.fullZm = false;
                viewer.hideTime = null;
                win.removeEventListener("click", viewer.fzClickAct as EventListener, true);
                win.removeEventListener("mouseup", viewer.fzDragEnd as EventListener, true);
                doc.addEventListener("wheel", viewer.onPageScroll as EventListener, {
                    capture: true,
                    passive: true
                });
                doc.documentElement.addEventListener("mouseleave", viewer.m_leave as EventListener);
            }
            if (preventImmediateHover) {
                viewer.lastScrollTRG = viewer.TRG;
                (viewer.onPageScroll as () => void)();
            }
            (viewer.showHVR as (v: boolean, t?: Node | null) => void)(false, target);
            (viewer.setCursor as () => void)();
            (viewer.gallery as (s: number) => void)(0);
            (viewer.setState as (s: number) => void)(1);

            if (!viewer.iFrame) {
                sendRuntimeMessage({ cmd: "to_frame", reset: true });
            }
        }
    };

    return loader;
}
