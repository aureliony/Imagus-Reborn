"use strict";

import { Port, cfg, sendRuntimeMessage } from "../common/app.ts";
import { rgxIsSVG } from "./utils.ts";
import { isVideoUrl, normalizeVideoSourceEntry, buildVideoSources } from "./video.ts";

/**
 * Manages media loading, readiness polling, fallback/error handling,
 * enlargeability checks, history recording, hiding, and popup reset.
 */
export function createMediaLoader(
    viewer: any,
    win: Window,
    doc: Document,
    { cache, timers, rotate, resetWheelState, getTopWinSize }: any
) {
    const loader = {
        parseExtensionItem(item: any) {
            if (typeof item?.[1] !== "string") return;
            const m =
                /<imagus-extension type="videojs" url="(.+)">.*<\/imagus-extension>(.*)/i.exec(
                    item[1]
                );
            if (m) return [m[1], m[2], item[2]];
        },

        set: function (src: any) {
            var i, src_left, src_HD;
            if (!src) return;
            if (viewer.iFrame) {
                i = viewer.TRG;
                sendRuntimeMessage({
                    cmd: "from_frame",
                    src: src,
                    thumb: i.IMGS_thumb ? [i.IMGS_thumb, i.IMGS_thumb_ok] : null,
                    album: i.IMGS_album
                        ? { id: i.IMGS_album, list: cache.getAlbum(i.IMGS_album) }
                        : null,
                    caption: i.IMGS_caption,
                    x: viewer.x,
                    y: viewer.y,
                    x0: viewer.x0,
                    y0: viewer.y0,
                    tbox: viewer.TBOX
                });
                return;
            }
            timers.clear("onReady");
            viewer.create();
            viewer.DIV.classList.remove("video1", "video2");
            let videoSources = [];
            if (Array.isArray(src)) {
                if (!src.length) {
                    viewer.show("R_load");
                    return;
                }
                src_left = [];
                src_HD = [];
                const leftEntries = [];
                const hdEntries = [];
                for (i = 0; i < src.length; ++i) {
                    const entry = normalizeVideoSourceEntry(src[i]);
                    if (!entry) continue;
                    if (entry.raw[0] === "#") {
                        src_HD.push(viewer.httpPrepend(entry.raw.slice(1)));
                        hdEntries.push(entry);
                    } else {
                        src_left.push(viewer.httpPrepend(entry.raw));
                        leftEntries.push(entry);
                    }
                }
                const orderedEntries = cfg.hz.hiRes
                    ? hdEntries.concat(leftEntries)
                    : leftEntries.concat(hdEntries);
                videoSources = buildVideoSources(orderedEntries, viewer.httpPrepend);
                if (!src_left.length) src_left = src_HD;
                else if (src_HD.length) {
                    viewer.TRG.IMGS_HD = cfg.hz.hiRes;
                    i = cfg.hz.hiRes ? src_left : src_HD;
                    viewer.TRG.IMGS_HD_stack = i.length > 1 ? i : i[0];
                    src_left = cfg.hz.hiRes ? src_HD : src_left;
                }
                viewer.TRG.IMGS_c_resolved = src_left;
                src = src_left[0];
                if (!src) {
                    viewer.show("R_load");
                    return;
                }
            } else {
                const entry = normalizeVideoSourceEntry(src);
                if (entry) {
                    src = entry.raw[0] === "#" ? entry.raw.slice(1) : entry.raw;
                    videoSources = buildVideoSources([entry], viewer.httpPrepend);
                } else if (src[0] === "#") {
                    src = src.slice(1);
                }
            }
            if (src[1] === "/") src = viewer.httpPrepend(src);
            if (typeof src === "string" && src.includes("&amp;")) src = src.replace(/&amp;/g, "&");
            if (rgxIsSVG.test(src)) viewer.TRG.IMGS_SVG = true;
            else delete viewer.TRG.IMGS_SVG;
            if (src === viewer.CNT.src) {
                loader.checkContentRediness(src);
                return;
            }
            if (isVideoUrl(src)) {
                if (!viewer.VIDEOJS) viewer.show("load");
                viewer.openVideojs(src, videoSources);
                return;
            }
            viewer.PLAYER?.pause();
            viewer.onVideojsReady = null;
            if (viewer.CNT !== viewer.IMG) {
                viewer.CNT = viewer.IMG;
            }
            viewer.PREVIEW.classList.remove("show");
            viewer.CNT.loaded = viewer.TRG.IMGS_SVG || cache.isFullyLoaded(src);
            if (!viewer.TRG.IMGS_SVG && !cache.hasLoaded(src) && cfg.hz.preload === 1)
                new Image().src = src;
            if (viewer.CNT.src) {
                viewer.POSTVIEW.style.backgroundImage = `url("${encodeURI(viewer.CNT.src)}")`;
                viewer.POSTVIEW.classList.add("show");
            }
            viewer.CNT.removeAttribute("src");
            if (viewer.TRG.IMGS_SVG && !cache.getSvgSize(src)) {
                var svg = doc.createElement("img");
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
                svg.src = src;
                svg.counter = 0;
                timers.setInterval(
                    "onReady",
                    function () {
                        if (svg.width || svg.counter++ > 300) {
                            var hasDims = svg.naturalWidth > 0 && svg.naturalHeight > 0;
                            timers.clear("onReady");
                            if (svg.parentNode) svg.parentNode.removeChild(svg);
                            if (hasDims) {
                                cache.setSvgSize(src, [svg.naturalWidth, svg.naturalHeight]);
                                viewer.IMG.src = src;
                                loader.assign_src();
                            } else viewer.show("R_load");
                            svg = null;
                        }
                    },
                    100
                );
                doc.body.appendChild(svg);
                viewer.show("load");
                return;
            }
            viewer.CNT.src = src;
            loader.checkContentRediness(src, !src.startsWith("data:image/"));
        },

        checkContentRediness: function (src, showLoader) {
            if (viewer.CNT.naturalWidth || (viewer.TRG.IMGS_SVG && cache.getSvgSize(src))) {
                loader.assign_src();
                return;
            }
            if (showLoader) viewer.show("load");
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
                viewer.setPlayerNaturalSize(
                    viewer.PLAYER.videoWidth() || 640,
                    viewer.PLAYER.videoHeight() || 480
                );
                viewer.DIV.classList.add(
                    viewer.PLAYER.tech_?.src().startsWith("blob:") ? "video2" : "video1"
                );
            } else if (!viewer.IMG.naturalWidth) return;
            timers.clear("onReady");
            viewer.POSTVIEW.classList.remove("show");
            // an album step can switch between an image and a video, which turn differently
            rotate(0);
            loader.assign_src();
        },

        content_onerror: function (e) {
            timers.clear("onReady");
            if (!viewer.TRG || (this !== viewer.CNT && this !== viewer.PLAYER)) return;
            viewer.POSTVIEW.classList.remove("show");
            var src_left;
            var t = viewer.TRG;
            var src_res_arr = t.IMGS_c_resolved;
            var src = typeof this.src === "function" ? this.src() : this.src;
            if (!src) return;
            if (typeof this.removeAttribute === "function") this.removeAttribute("src");
            do src_left = Array.isArray(src_res_arr) ? src_res_arr.shift() : null;
            while (src_left === src);
            if (!src_res_arr || !src_res_arr.length)
                if (src_left) t.IMGS_c_resolved = src_left;
                else delete t.IMGS_c_resolved;
            if (src_left && !src_left.URL) loader.set(src_left);
            else if (t.IMGS_HD_stack) {
                src_left = t.IMGS_HD_stack;
                delete t.IMGS_HD_stack;
                delete t.IMGS_HD;
                loader.set(src_left);
            } else if (t.IMGS_fallback_zoom) {
                loader.set(t.IMGS_fallback_zoom);
                delete t.IMGS_fallback_zoom;
            } else {
                viewer.hideCaption();
                delete t.IMGS_c_resolved;
                if (this !== viewer.PLAYER) {
                    viewer.show("R_load");
                }
            }
            console.info(`${cfg.app?.name}: Load error > ${src}`, e);
        },

        content_onload: function (e) {
            this.loaded = true;
            if (viewer.TRG) delete viewer.TRG.IMGS_c_resolved;
            if (cache.hasLoaded(this.src) && !(viewer.TRG || e).IMGS_SVG)
                cache.markLoaded(this.src);
            viewer.PREVIEW.classList.remove("show");
            viewer.POSTVIEW.classList.remove("show");
        },

        history: function (manual) {
            var url, i, n;
            if (!viewer.CNT || !viewer.TRG || chrome?.extension?.inIncognitoContext) return;
            if (manual) {
                cfg.hz.history = !cfg.hz.history;
                return;
            }
            manual = manual !== undefined;
            if (!manual && viewer.TRG.IMGS_nohistory) return;
            if (viewer.TRG.IMGS_album) {
                url = cache.getAlbum(viewer.TRG.IMGS_album);
                if (url) {
                    if (!manual && (url.in_history || (url.length > 4 && url[0] === 1))) return;
                    url.in_history = !url.in_history;
                }
            }
            n = viewer.TRG;
            i = 0;
            do {
                if (n.localName !== "a") continue;
                url = n.href;
                if (url && url.baseVal) url = url.baseVal;
                break;
            } while (++i < 5 && (n = n.parentNode) && n.nodeType === 1);
            if (url) Port.send({ cmd: "history", url: url, manual: manual });
        },

        isEnlargeable: function (img, oImg, isOverflow) {
            if (!img) return true;
            if (viewer.CNT && viewer.CNT !== viewer.IMG) return true;
            if (!oImg) oImg = img;
            var w = img.clientWidth;
            var h = img.clientHeight;
            var ow = oImg.naturalWidth;
            var oh = oImg.naturalHeight;
            if ((ow <= 64 && oh <= 64 && !isOverflow) || ow <= 1 || oh <= 1) return false;
            if (isOverflow) {
                w = img.getBoundingClientRect();
                ow = oImg.getBoundingClientRect();
                if (
                    ow.right - 10 > w.right ||
                    ow.bottom - 10 > w.bottom ||
                    ow.left + 10 < w.left ||
                    ow.top + 10 < w.top
                )
                    return true;
                return false;
            }
            if (img === oImg) {
                if (
                    ow < 600 &&
                    oh < 600 &&
                    Math.abs(ow / 2 - (img.width || w)) < 8 &&
                    Math.abs(oh / 2 - (img.height || h)) < 8
                )
                    return false;
            } else if (/^[^?#]+\.(?:gif|apng)(?:$|[?#])/.test(oImg.src)) return true;
            const [topWinW, topWinH] = getTopWinSize();
            if ((w >= ow || h >= oh) && Math.abs(ow / oh - w / h) <= 0.2) return false;
            return (
                (w < topWinW * 0.9 && 100 - (w * 100) / ow >= cfg.hz.zoomresized) ||
                (h < topWinH * 0.9 && 100 - (h * 100) / oh >= cfg.hz.zoomresized)
            );
        },

        not_enlargeable: function () {
            viewer.resetNode(viewer.TRG);
            viewer.TRG.IMGS_c = true;
            loader.reset();
            if (!cfg.hz.markOnHovered) return;
            if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                viewer.lastTRGStyle.cursor = viewer.TRG.style.cursor;
                viewer.TRG.style.cursor = "not-allowed";
                return;
            }
            if (viewer.lastTRGStyle.outline === null)
                viewer.lastTRGStyle.outline = viewer.TRG.style.outline;
            viewer.lastScrollTRG = viewer.TRG;
            viewer.TRG.style.outline = "1px solid purple";
        },

        assign_src: function () {
            if (!viewer.TRG || viewer.switchToHiResInFZ()) return;
            if (!viewer.TRG.IMGS_SVG) {
                if (
                    viewer.TRG !== viewer.HLP &&
                    viewer.TRG.IMGS_thumb &&
                    !loader.isEnlargeable(viewer.TRG, viewer.IMG)
                ) {
                    if (viewer.TRG.IMGS_HD_stack && !viewer.TRG.IMGS_HD) {
                        viewer.show("load");
                        viewer.hiResToggle();
                        return;
                    }
                    if (!viewer.TRG.IMGS_fallback_zoom) {
                        loader.not_enlargeable();
                        return;
                    }
                    viewer.TRG.IMGS_thumb = false;
                }
                if (
                    viewer.CNT === viewer.IMG &&
                    !viewer.IMG.loaded &&
                    viewer.TRG.IMGS_thumb !== false
                ) {
                    var inner_thumb, w, h;
                    if (viewer.TRG.IMGS_album) {
                        const album = cache.getAlbum(viewer.TRG.IMGS_album) || [];
                        const thumb = album[album[0]]?.[2];
                        if (thumb && thumb !== viewer.IMG.src) {
                            viewer.TRG.IMGS_thumb = thumb;
                            viewer.TRG.IMGS_thumb_ok = true;
                        } else {
                            delete viewer.TRG.IMGS_thumb;
                            delete viewer.TRG.IMGS_thumb_ok;
                            viewer.PREVIEW.classList.remove("show");
                        }
                    } else if (typeof viewer.TRG.IMGS_thumb !== "string") {
                        viewer.TRG.IMGS_thumb =
                            viewer.TRG?.src || viewer.TRG?.IMGS_MEDIA?.src || null;
                        if (!viewer.TRG.IMGS_thumb && viewer.TRG.childElementCount) {
                            inner_thumb = viewer.TRG.querySelector("img[src]");
                            if (inner_thumb) viewer.TRG.IMGS_thumb = inner_thumb.src;
                        }
                    }
                    if (viewer.TRG.IMGS_thumb === viewer.IMG.src) {
                        delete viewer.TRG.IMGS_thumb;
                        delete viewer.TRG.IMGS_thumb_ok;
                    } else if (viewer.TRG.IMGS_thumb) {
                        w = true;
                        if (!viewer.TRG.IMGS_thumb_ok) {
                            const thumb = inner_thumb || viewer.TRG;
                            w = thumb.naturalWidth || thumb.clientWidth;
                            h = thumb.naturalHeight || thumb.clientHeight;
                            viewer.TRG.IMGS_thumb_ok =
                                Math.abs(
                                    viewer.IMG.naturalWidth / viewer.IMG.naturalHeight - w / h
                                ) <= 0.2;
                            w =
                                (w < 1024 || h < 1024) &&
                                w < viewer.IMG.naturalWidth &&
                                h < viewer.IMG.naturalHeight;
                        }
                        if (w && viewer.TRG.IMGS_thumb_ok) {
                            viewer.PREVIEW.style.backgroundImage = `url("${encodeURI(viewer.TRG.IMGS_thumb)}")`;
                            viewer.PREVIEW.classList.add("show");
                        }
                        delete viewer.TRG.IMGS_thumb;
                        delete viewer.TRG.IMGS_thumb_ok;
                    }
                }
            }
            delete viewer.TRG.IMGS_c_resolved;
            viewer.TRG.IMGS_c =
                viewer.CNT === viewer.VIDEOJS ? viewer.VIDEOJS.IMGS_src : viewer.CNT.src;
            if (!viewer.TRG.IMGS_SVG) cache.markSeen(viewer.IMG.src);
            viewer.show(true);
            viewer.HD_cursor(viewer.TRG.IMGS_HD !== false);
            if (cfg.hz.history) loader.history();
            if (!viewer.fullZm && viewer.anim.maxDelay && viewer.TRG.IMGS_album)
                timers.setTimeout(
                    "no_anim_in_album",
                    function () {
                        viewer.DIV.style.transition = viewer.anim.css;
                    },
                    100
                );
        },

        hide: function (e) {
            viewer.HD_cursor(true);
            viewer.fireHide = false;
            if (viewer.iFrame) {
                sendRuntimeMessage({ cmd: "from_frame", hide: true });
                return;
            } else win.removeEventListener("mousemove", viewer.m_move, true);
            if (viewer.state < 3 || viewer.LDR_msg || viewer.state === null) {
                if (viewer.state >= 2) loader.reset();
                return;
            }
            if (viewer.fullZm) {
                if (!cfg.hz.waitHide) viewer.hideTime = Date.now();
                loader.reset();
                return;
            }
            viewer.setState(2);
            viewer.LDR.classList.remove("show");
            viewer.CUR.classList.remove("show");
            viewer.DIV.classList.remove("show");
            timers.setTimeout(
                "anim_end",
                loader.reset,
                viewer.anim.maxDelay,
                null,
                e.relatedTarget
            );
        },

        reset: function (preventImmediateHover, target, buble = true) {
            if (!viewer.DIV) return;
            if (viewer.iFrame && buble) sendRuntimeMessage({ cmd: "from_frame", reset: true });
            if (viewer.state > 0) win.removeEventListener("mousemove", viewer.m_move, true);
            viewer.node = null;
            viewer.LDR_msg = null;
            viewer.onVideojsReady = null;
            win.removeEventListener("wheel", viewer.onWheel, true);
            if (doc.fullscreenElement) doc.exitFullscreen();

            resetWheelState();

            viewer.LDR.classList.remove("show");
            viewer.CUR.classList.remove("show");
            viewer.DIV.classList.remove("show");
            viewer.DIV.classList.remove("video1", "video2", "album");
            if (viewer.CNT === viewer.IMG) viewer.CNT.removeAttribute("src");
            viewer.TBAR.style.display = "";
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
            viewer.hideCaption({ resetBadge: true, resetTime: true });
            for (const picture of [viewer.IMG, viewer.VID]) {
                if (!picture.scale) continue;
                delete picture.scale;
                picture.style.transform = "";
            }
            if (viewer.VIDEOJS) viewer.VIDEOJS.dataset.rotate = "";
            viewer.CNT.filename = viewer.VID.filename = viewer.IMG.filename = undefined;

            viewer.DIV.curdeg = 0;
            viewer.DIV.style.transform = "";
            viewer.DIV.dataset.rotate = "";
            viewer.DIV.classList.remove("fz", "fz1", "fz2", "dragging");
            doc.documentElement.classList.remove("imagus-fz");
            viewer.fzDefaultSuspended = false;
            viewer.pauseIsDown = 0;
            win.removeEventListener("keyup", viewer.keyup_pause, true);
            viewer.HD_cursor(true);
            if (viewer.fullZm) {
                viewer.fullZm = false;
                viewer.hideTime = null;
                win.removeEventListener("click", viewer.fzClickAct, true);
                win.removeEventListener("mouseup", viewer.fzDragEnd, true);
                doc.addEventListener("wheel", viewer.onPageScroll, {
                    capture: true,
                    passive: true
                });
                doc.documentElement.addEventListener("mouseleave", viewer.m_leave);
            }
            if (preventImmediateHover) {
                viewer.lastScrollTRG = viewer.TRG;
                viewer.onPageScroll();
            }
            viewer.showHVR(false, target);
            viewer.setCursor();
            viewer.gallery(0);
            viewer.setState(1);

            if (!viewer.iFrame) {
                sendRuntimeMessage({ cmd: "to_frame", reset: true });
            }
        }
    };

    return loader;
}
