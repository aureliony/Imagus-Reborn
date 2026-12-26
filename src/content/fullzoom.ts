"use strict";

import { Port, cfg, sendRuntimeMessage } from "../common/app.ts";
import { RESIZE_MODE, pdsp } from "./utils.ts";
import type { DBoxMetrics, MediaCache, ViewerState } from "../types/viewer.ts";

export function computeFullZoomBox({
    contentW,
    contentH,
    dbox,
    rot
}: {
    contentW: number;
    contentH: number;
    dbox: DBoxMetrics;
    rot: boolean | number;
}) {
    let width = contentW + dbox["wpb"];
    let height = contentH + dbox["hpb"];
    let shift = 0;
    if (rot) {
        [width, height] = [height, width];
        shift = (width - height) / 2;
    }
    return { w: width, h: height, shift };
}

export function createSetResizeMode(
    viewer: Pick<ViewerState, "resizeMode" | "fullZm"> & {
        resize(mode?: string | false, xyImg?: Array<number | boolean | null>): void;
        fzEnable(e?: Event | null, mode?: string | null, noAnimation?: boolean): void;
    },
    { transitionOnce }: { transitionOnce(): void }
) {
    function setResizeMode(mode: string, e?: Event | null) {
        viewer.resizeMode = cfg.hz.resizeMode = mode;
        if (cfg.hz.resizeModeType === "memory") {
            Port.send({ cmd: "savePrefs", prefs: { hz: { resizeMode: viewer.resizeMode } } });
        }

        if (viewer.fullZm) {
            transitionOnce();
            viewer.resize(viewer.resizeMode);
        } else {
            viewer.fzEnable(e, viewer.resizeMode);
        }
    }

    return setResizeMode;
}

/**
 * @param {object} viewer
 * @param {Window} win
 * @param {Document} doc
 * @param {{ cache: ReturnType<import("./cache.ts").createMediaCache>, transitionOnce: Function, getMdownstart: Function, setMdownstart: Function, viewportDimensions: Function, getWinSize: Function }} deps
 */
export function createFullzoomMethods(
    viewer: Pick<
        ViewerState,
        | "ROOT"
        | "DIV"
        | "BOX"
        | "GLR"
        | "TBAR"
        | "IMG"
        | "CNT"
        | "VIDEOJS"
        | "PLAYER"
        | "TRG"
        | "DBOX"
        | "anim"
        | "state"
        | "fullZm"
        | "galleryState"
        | "iFrame"
        | "fzDefaultSuspended"
        | "resizeMode"
        | "lastEvent"
    > & {
        switchToHiResInFZ(): boolean;
        m_move(
            xyImg?: Array<number | boolean | null> | MouseEvent,
            incrementalZoom?: boolean
        ): void;
        resize(mode?: string | number | false, xyImg?: Array<number | boolean | null>): void;
        fzClickAct(e: MouseEvent): void;
        fzDragEnd(): void;
        onPageScroll(): void;
        setCursorHint(): void;
        setCursor(cursor?: string): void;
        show(): void;
        reset(preventImmediateHover?: boolean): void;
        gallery(): void;
        isVideo(): boolean;
        popupRotation(): number;
        getCapHeight(): number;
    },
    win: Window,
    doc: Document,
    {
        cache,
        transitionOnce,
        getMdownstart,
        setMdownstart,
        viewportDimensions,
        getWinSize
    }: {
        cache: MediaCache;
        transitionOnce(): void;
        getMdownstart(): number | boolean | null | undefined;
        setMdownstart(v: number | boolean | null): void;
        viewportDimensions(): void;
        getWinSize(): [number, number];
    }
) {
    const fullzoom = {
        toggleFullscreen: function () {
            if (doc.fullscreenElement) {
                doc.exitFullscreen();
            } else {
                fullzoom.fzEnable(null, null, true);
                viewer.ROOT?.requestFullscreen({ navigationUI: "hide" });
            }
        },

        fzEnable: function (
            e?: MouseEvent | KeyboardEvent | null,
            mode?: string | null,
            noAnimation?: boolean
        ) {
            if (!e && viewer.fullZm) return;
            doc.removeEventListener("wheel", viewer.onPageScroll, true);
            // entering full-zoom animates, except when "Always view in full-zoom" does it automatically
            if (
                !viewer.fullZm &&
                (!cfg.hz.fzDefault || viewer.fzDefaultSuspended) &&
                (e || !viewer.galleryState) &&
                !noAnimation
            )
                transitionOnce();
            viewer.fullZm = viewer.fullZm || cfg.hz.fzMode || 1;
            if (e?.shiftKey) viewer.fullZm = viewer.fullZm === 1 ? 2 : 1;
            if (viewer.iFrame) return;
            const div = viewer.DIV;
            if (!div) return;
            viewer.switchToHiResInFZ();
            div.style.transition = "";
            div.style.animation = "";
            if (viewer.anim.maxDelay) {
                setTimeout(function () {
                    if (!viewer.fullZm) return;
                    div.style.transition = "all 0s";
                    div.style.animation = "none";
                }, viewer.anim.maxDelay * 2);
            }
            if (viewer.state > 2) {
                if (!mode && cfg.hz.resizeModeType === "memory") {
                    mode = cfg.hz.resizeMode;
                }
                viewer.resizeMode = mode || cfg.hz.resizeModeType || RESIZE_MODE.ORIG;
                if (viewer.state === 3) {
                    viewer.m_move();
                } else if (viewer.fullZm !== 2) {
                    viewer.resize(viewer.resizeMode || false);
                } else {
                    viewer.resize(viewer.resizeMode || false, [0, 0]);
                }
            }
            if (!viewer.iFrame) win.addEventListener("mousemove", viewer.m_move, true);
            win.addEventListener("click", viewer.fzClickAct, true);
            div.classList.remove(`fz${viewer.fullZm === 1 ? 2 : 1}`);
            div.classList.add("fz", `fz${viewer.fullZm}`);
            doc.documentElement.classList.add("imagus-fz");
            viewer.setCursorHint();
            if (!viewer.iFrame) {
                sendRuntimeMessage({ cmd: "to_frame", fullZm: viewer.fullZm });
            }
        },

        // Leaves full-zoom, returning to the pop-up beside the pointer.
        fzDisable: function () {
            if (!viewer.fullZm) return;
            viewer.fullZm = false;
            // "Always view in full-zoom" stays off until the pop-up closes, even when the page
            // replaces the element under the pointer and the pop-up reloads for the new one
            viewer.fzDefaultSuspended = true;
            doc.addEventListener("wheel", viewer.onPageScroll, { capture: true, passive: true });
            if (viewer.iFrame) return;
            if (doc.fullscreenElement === viewer.ROOT) doc.exitFullscreen();
            win.removeEventListener("click", viewer.fzClickAct, true);
            win.removeEventListener("mouseup", viewer.fzDragEnd, true);
            const div = viewer.DIV;
            if (div) {
                div.classList.remove("fz", "fz1", "fz2", "dragging");
                div.style.transition = "";
                div.style.animation = "";
            }
            doc.documentElement.classList.remove("imagus-fz");
            transitionOnce();
            viewer.setCursor();
            viewer.show();
            sendRuntimeMessage({ cmd: "to_frame", fullZm: false });
        },

        fzDragEnd: function () {
            viewer.fullZm = Number(viewer.fullZm) > 1 ? 2 : 1;
            win.removeEventListener("mouseup", viewer.fzDragEnd, true);
            viewer.setCursor();
            viewer.DIV?.classList.remove("dragging");
            viewer.setCursorHint();
        },

        fzClickAct: function (e: MouseEvent) {
            if (e.button !== 0) return;
            if (e?.type) viewer.lastEvent = e;

            // get the real target element if clicked inside shadow DOM
            const rawTarget = e.composedPath()[0];
            const target = rawTarget instanceof Node ? rawTarget : null;
            const targetEl = rawTarget instanceof Element ? rawTarget : null;
            const targetHtml = rawTarget instanceof HTMLElement ? rawTarget : null;

            if (getMdownstart() === false) {
                setMdownstart(null);
                pdsp(e);
                return;
            }

            if (
                (target && viewer.GLR?.contains(target)) ||
                (target && viewer.TBAR?.contains(target))
            ) {
                // clicking inside the gallery or toolbar - ignore
                return;
            }

            if (viewer.isVideo() && targetEl?.closest?.(".vjs-control-bar")) {
                // leave Video.js controls to their own click handlers
                return;
            }

            if (target && viewer.VIDEOJS?.contains(target)) {
                if (
                    targetEl?.matches("video, .vjs-poster, .vjs-poster *") &&
                    viewer.CNT &&
                    viewer.PLAYER
                ) {
                    const rect = targetEl.getBoundingClientRect();
                    const relY = e.clientY - rect.top - targetEl.clientTop;
                    if (
                        relY <
                        Math.min(viewer.CNT.clientHeight - 40, (2 * viewer.CNT.clientHeight) / 3)
                    ) {
                        viewer.DIV?.click();
                    } else if (
                        relY < viewer.CNT.clientHeight - 40 &&
                        relY > (2 * viewer.CNT.clientHeight) / 3
                    ) {
                        if (viewer.PLAYER.paused()) {
                            viewer.PLAYER.play();
                        } else {
                            viewer.PLAYER.pause();
                        }
                    }
                    pdsp(e);
                }
            } else if (
                target &&
                viewer.DIV?.contains(target) &&
                (viewer.GLR?.childElementCount ?? 0) > 0
            ) {
                viewer.gallery();
            } else {
                viewer.reset(true);
            }

            if (
                targetHtml?.IMGS_ ||
                (target && viewer.ROOT?.shadowRoot?.contains(target)) ||
                viewer.ROOT === target
            )
                pdsp(e);
        },

        resize: function (mode?: string | number | false, xyImg?: Array<number | boolean | null>) {
            const [winW, winH] = getWinSize();
            if (viewer.state !== 4 || !viewer.fullZm || !viewer.CNT || !viewer.DBOX) return;
            const cnt = viewer.CNT;
            const div = viewer.DIV;
            const dbox = viewer.DBOX;
            const size: [number, number] = ((viewer.TRG?.IMGS_SVG &&
                cache.getSvgSize(viewer.IMG?.src)?.slice()) as [number, number]) || [
                cnt.naturalWidth,
                cnt.naturalHeight
            ];
            const rot = viewer.popupRotation() % 180;
            viewportDimensions();
            if (rot) size.reverse();
            const winWI = winW - dbox["wpb"] - dbox["wm"];
            const winHI = winH - dbox["hpb"] - dbox["hm"] - viewer.getCapHeight();
            if (mode === RESIZE_MODE.ZOOMLOCK) {
                size[0] *= cfg.hz.lockedZoom || 1;
                size[1] *= cfg.hz.lockedZoom || 1;
            } else if (mode === RESIZE_MODE.FIT || mode === false) {
                if (winWI / winHI < size[0] / size[1]) {
                    mode = winWI > size[0] ? false : RESIZE_MODE.FITW;
                } else {
                    mode = winHI > size[1] ? false : RESIZE_MODE.FITH;
                }
            } else if (mode === RESIZE_MODE.FITBOTH) {
                if (winWI / winHI < size[0] / size[1]) {
                    mode = RESIZE_MODE.FITW;
                } else {
                    mode = RESIZE_MODE.FITH;
                }
            }
            let incrementalZoom: boolean | undefined;
            switch (typeof mode === "number" ? "num" : mode) {
                case RESIZE_MODE.FITW:
                    size[1] *= winWI / size[0];
                    size[0] = winWI;
                    break;
                case RESIZE_MODE.FITH:
                    size[0] *= winHI / size[1];
                    size[1] = winHI;
                    break;
                case "+":
                case "-":
                case "num": {
                    incrementalZoom = true;
                    const curSize: [number, number] = [parseInt(div?.style.width || "", 10), 0];
                    curSize[1] = (curSize[0] * size[rot ? 0 : 1]) / size[rot ? 1 : 0];
                    if (xyImg) {
                        if (xyImg[1] === undefined) {
                            xyImg[0] = curSize[rot ? 1 : 0] / 2;
                            xyImg[1] = curSize[rot ? 0 : 1] / 2;
                        } else if (Number(viewer.fullZm) > 1 && xyImg.length) {
                            xyImg[0] =
                                Number(xyImg[0]) - (parseFloat(viewer.BOX?.style.left || "") || 0);
                            xyImg[1] =
                                Number(xyImg[1]) - (parseFloat(viewer.BOX?.style.top || "") || 0);
                        }
                        xyImg[0] = Number(xyImg[0]) / curSize[rot ? 1 : 0];
                        xyImg[1] = Number(xyImg[1]) / curSize[rot ? 0 : 1];
                    }
                    const factor =
                        typeof mode === "number"
                            ? Math.max(0.25, Math.min(4, Math.exp(-mode * 0.002877)))
                            : mode === "+"
                              ? 1.25
                              : 1 / 1.25;
                    size[0] = factor * Math.max(16, curSize[rot ? 1 : 0]);
                    size[1] = factor * Math.max(16, curSize[rot ? 0 : 1]);
                    if (xyImg) {
                        xyImg[0] = Number(xyImg[0]) * (curSize[rot ? 1 : 0] - size[0]);
                        xyImg[1] = Number(xyImg[1]) * (curSize[rot ? 0 : 1] - size[1]);
                    }
                    transitionOnce();
                    break;
                }
            }

            if (viewer.resizeMode === RESIZE_MODE.ZOOMLOCK) {
                const natW =
                    (viewer.TRG?.IMGS_SVG && cache.getSvgSize(viewer.IMG?.src)?.[0]) ||
                    cnt.naturalWidth;
                const zoom = natW > 0 ? size[rot ? 1 : 0] / natW : 1;
                if (zoom !== cfg.hz.lockedZoom) {
                    cfg.hz.lockedZoom = zoom;
                    Port.send({
                        cmd: "savePrefs",
                        prefs: { hz: { lockedZoom: cfg.hz.lockedZoom } }
                    });
                }
            }
            const nextXy: Array<number | boolean | null> = xyImg ?? [true, null];
            nextXy.push(Math.floor(size[rot ? 1 : 0]), Math.ceil(size[rot ? 0 : 1]));
            viewer.m_move(nextXy, incrementalZoom);
        }
    };
    return fullzoom;
}
