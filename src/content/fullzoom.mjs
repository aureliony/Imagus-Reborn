"use strict";

import { Port, cfg } from "../common/app.mjs";
import { RESIZE_MODE, pdsp } from "./utils.mjs";

export function computeFullZoomBox({ contentW, contentH, dbox, rot }) {
    let w = contentW + dbox["wpb"];
    let h = contentH + dbox["hpb"];
    let shift = 0;
    if (rot) {
        [w, h] = [h, w];
        shift = (w - h) / 2;
    }
    return { w, h, shift };
}

export function createSetResizeMode(PVI, { transitionOnce }) {
    function setResizeMode(mode, e) {
        PVI.resizeMode = cfg.hz.resizeMode = mode;
        if (cfg.hz.resizeModeType === "memory") {
            Port.send({ cmd: "savePrefs", prefs: { hz: { resizeMode: PVI.resizeMode } } });
        }

        if (PVI.fullZm) {
            transitionOnce();
            PVI.resize(PVI.resizeMode);
        } else {
            PVI.fzEnable(e, PVI.resizeMode);
        }
    }

    return setResizeMode;
}

/**
 * @param {object} PVI
 * @param {Window} win
 * @param {Document} doc
 * @param {{ cache: ReturnType<import("./cache.mjs").createMediaCache>, transitionOnce: Function, getMdownstart: Function, setMdownstart: Function, viewportDimensions: Function, getWinSize: Function }} deps
 */
export function createFullzoomMethods(
    PVI,
    win,
    doc,
    { cache, transitionOnce, getMdownstart, setMdownstart, viewportDimensions, getWinSize }
) {
    return {
        toggleFullscreen: function () {
            if (doc.fullscreenElement) {
                doc.exitFullscreen();
            } else {
                PVI.fzEnable(null, null, true);
                PVI.ROOT.requestFullscreen({ navigationUI: "hide" });
            }
        },

        fzEnable: function (e, mode, noAnimation) {
            if (!e && PVI.fullZm) return;
            doc.removeEventListener("wheel", PVI.onPageScroll, true);
            // entering full-zoom animates, except when "Always view in full-zoom" does it automatically
            if (
                !PVI.fullZm &&
                (!cfg.hz.fzDefault || PVI.fzDefaultSuspended) &&
                (e || !PVI.galleryState) &&
                !noAnimation
            )
                transitionOnce();
            PVI.fullZm = PVI.fullZm || cfg.hz.fzMode;
            if (e?.shiftKey) PVI.fullZm = PVI.fullZm === 1 ? 2 : 1;
            if (PVI.iFrame) return;
            PVI.switchToHiResInFZ();
            PVI.DIV.style.transition = "";
            PVI.DIV.style.animation = "";
            if (PVI.anim.maxDelay) {
                setTimeout(function () {
                    if (!PVI.fullZm) return;
                    PVI.DIV.style.transition = "all 0s";
                    PVI.DIV.style.animation = "none";
                }, PVI.anim.maxDelay * 2);
            }
            if (PVI.state > 2) {
                if (!mode && cfg.hz.resizeModeType === "memory") {
                    mode = cfg.hz.resizeMode;
                }
                PVI.resizeMode = mode || cfg.hz.resizeModeType || RESIZE_MODE.ORIG;
                if (PVI.state === 3) {
                    PVI.m_move();
                } else if (PVI.fullZm !== 2) {
                    PVI.resize(PVI.resizeMode || false);
                } else {
                    PVI.resize(PVI.resizeMode || false, [0, 0]);
                }
            }
            if (!PVI.iFrame) win.addEventListener("mousemove", PVI.m_move, true);
            win.addEventListener("click", PVI.fzClickAct, true);
            PVI.DIV.classList.remove(`fz${PVI.fullZm === 1 ? 2 : 1}`);
            PVI.DIV.classList.add("fz", `fz${PVI.fullZm}`);
            doc.documentElement.classList.add("imagus-fz");
            PVI.setCursorHint();
            if (!PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "to_frame", fullZm: PVI.fullZm });
            }
        },

        // Leaves full-zoom, returning to the pop-up beside the pointer.
        fzDisable: function () {
            if (!PVI.fullZm) return;
            PVI.fullZm = false;
            // "Always view in full-zoom" stays off until the pop-up closes, even when the page
            // replaces the element under the pointer and the pop-up reloads for the new one
            PVI.fzDefaultSuspended = true;
            doc.addEventListener("wheel", PVI.onPageScroll, { capture: true, passive: true });
            if (PVI.iFrame) return;
            if (doc.fullscreenElement === PVI.ROOT) doc.exitFullscreen();
            win.removeEventListener("click", PVI.fzClickAct, true);
            win.removeEventListener("mouseup", PVI.fzDragEnd, true);
            PVI.DIV.classList.remove("fz", "fz1", "fz2", "dragging");
            doc.documentElement.classList.remove("imagus-fz");
            PVI.DIV.style.transition = "";
            PVI.DIV.style.animation = "";
            transitionOnce();
            PVI.setCursor();
            PVI.show();
            chrome.runtime.sendMessage({ cmd: "to_frame", fullZm: false });
        },

        fzDragEnd: function () {
            PVI.fullZm = PVI.fullZm > 1 ? 2 : 1;
            win.removeEventListener("mouseup", PVI.fzDragEnd, true);
            PVI.setCursor();
            PVI.DIV.classList.remove("dragging");
            PVI.setCursorHint();
        },

        fzClickAct: function (e) {
            if (e.button !== 0) return;
            if (e?.type) PVI.lastEvent = e;

            // get the real target element if clicked inside shadow DOM
            const target = e.composedPath()[0];

            if (getMdownstart() === false) {
                setMdownstart(null);
                pdsp(e);
                return;
            }

            if (PVI.GLR.contains(target) || PVI.TBAR?.contains(target)) {
                // clicking inside the gallery or toolbar - ignore
                return;
            }

            if (PVI.isVideo() && target?.closest?.(".vjs-control-bar")) {
                // leave Video.js controls to their own click handlers
                return;
            }

            if (PVI.VIDEOJS?.contains(target)) {
                if (
                    target instanceof Element &&
                    target.matches("video, .vjs-poster, .vjs-poster *")
                ) {
                    const rect = target.getBoundingClientRect();
                    const y = e.clientY - rect.top - target.clientTop;
                    if (y < Math.min(PVI.CNT.clientHeight - 40, (2 * PVI.CNT.clientHeight) / 3)) {
                        PVI.DIV.click();
                    } else if (
                        y < PVI.CNT.clientHeight - 40 &&
                        y > (2 * PVI.CNT.clientHeight) / 3
                    ) {
                        if (PVI.PLAYER.paused()) {
                            PVI.PLAYER.play();
                        } else {
                            PVI.PLAYER.pause();
                        }
                    }
                    pdsp(e);
                }
            } else if (PVI.DIV.contains(target) && PVI.GLR.childElementCount > 0) {
                PVI.gallery();
            } else {
                PVI.reset(true);
            }

            if (target.IMGS_ || PVI.ROOT.shadowRoot.contains(target) || PVI.ROOT === target)
                pdsp(e);
        },

        resize: function (x, xy_img) {
            const [winW, winH] = getWinSize();
            if (PVI.state !== 4 || !PVI.fullZm) return;
            var s = (PVI.TRG?.IMGS_SVG && cache.getSvgSize(PVI.IMG.src)?.slice()) || [
                PVI.CNT.naturalWidth,
                PVI.CNT.naturalHeight
            ];
            var rot = PVI.popupRotation() % 180;
            viewportDimensions();
            if (rot) s.reverse();
            let winWI = winW - PVI.DBOX["wpb"] - PVI.DBOX["wm"];
            let winHI = winH - PVI.DBOX["hpb"] - PVI.DBOX["hm"] - PVI.getCapHeight();
            if (x === RESIZE_MODE.ZOOMLOCK) {
                s[0] *= cfg.hz.lockedZoom || 1;
                s[1] *= cfg.hz.lockedZoom || 1;
            } else if (x === RESIZE_MODE.FIT || x === false) {
                if (winWI / winHI < s[0] / s[1]) {
                    x = winWI > s[0] ? false : RESIZE_MODE.FITW;
                } else {
                    x = winHI > s[1] ? false : RESIZE_MODE.FITH;
                }
            } else if (x === RESIZE_MODE.FITBOTH) {
                if (winWI / winHI < s[0] / s[1]) {
                    x = RESIZE_MODE.FITW;
                } else {
                    x = RESIZE_MODE.FITH;
                }
            }
            let incrementalZoom;
            switch (typeof x === "number" ? "num" : x) {
                case RESIZE_MODE.FITW:
                    s[1] *= winWI / s[0];
                    s[0] = winWI;
                    break;
                case RESIZE_MODE.FITH:
                    s[0] *= winHI / s[1];
                    s[1] = winHI;
                    break;
                case "+":
                case "-":
                case "num": {
                    incrementalZoom = true;
                    let k = [parseInt(PVI.DIV.style.width, 10), 0];
                    k[1] = (k[0] * s[rot ? 0 : 1]) / s[rot ? 1 : 0];
                    if (xy_img) {
                        if (xy_img[1] === undefined) {
                            xy_img[0] = k[rot ? 1 : 0] / 2;
                            xy_img[1] = k[rot ? 0 : 1] / 2;
                        } else if (PVI.fullZm > 1 && xy_img.length) {
                            xy_img[0] -= parseFloat(PVI.BOX.style.left) || 0;
                            xy_img[1] -= parseFloat(PVI.BOX.style.top) || 0;
                        }
                        xy_img[0] /= k[rot ? 1 : 0];
                        xy_img[1] /= k[rot ? 0 : 1];
                    }
                    x =
                        typeof x === "number"
                            ? Math.max(0.25, Math.min(4, Math.exp(-x * 0.002877)))
                            : x === "+"
                              ? 1.25
                              : 1 / 1.25;
                    s[0] = x * Math.max(16, k[rot ? 1 : 0]);
                    s[1] = x * Math.max(16, k[rot ? 0 : 1]);
                    if (xy_img) {
                        xy_img[0] *= k[rot ? 1 : 0] - s[0];
                        xy_img[1] *= k[rot ? 0 : 1] - s[1];
                    }
                    transitionOnce();
                    break;
                }
            }

            if (PVI.resizeMode === RESIZE_MODE.ZOOMLOCK) {
                const natW =
                    (PVI.TRG?.IMGS_SVG && cache.getSvgSize(PVI.IMG.src)?.[0]) ||
                    PVI.CNT.naturalWidth;
                const zoom = natW > 0 ? s[rot ? 1 : 0] / natW : 1;
                if (zoom !== cfg.hz.lockedZoom) {
                    cfg.hz.lockedZoom = zoom;
                    Port.send({
                        cmd: "savePrefs",
                        prefs: { hz: { lockedZoom: cfg.hz.lockedZoom } }
                    });
                }
            }
            if (!xy_img) xy_img = [true, null];
            xy_img.push(Math.floor(s[rot ? 1 : 0]), Math.ceil(s[rot ? 0 : 1]));
            PVI.m_move(xy_img, incrementalZoom);
        }
    };
}
