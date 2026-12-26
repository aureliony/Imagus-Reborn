"use strict";

import { Port, cfg, sendRuntimeMessage } from "../common/app.ts";
import { RESIZE_MODE, pdsp } from "./utils.ts";
import type {
    DBoxMetrics,
    DomRefs,
    HoverState,
    MediaCache,
    MediaPlaybackState,
    PopupState
} from "../types/viewer.ts";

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
    slices: {
        popup: Pick<PopupState, "resizeMode" | "fullZm">;
    },
    {
        transitionOnce,
        resize,
        fzEnable
    }: {
        transitionOnce(): void;
        resize(mode?: string | false, xyImg?: Array<number | boolean | null>): void;
        fzEnable(e?: Event | null, mode?: string | null, noAnimation?: boolean): void;
    }
) {
    function setResizeMode(mode: string, e?: Event | null) {
        slices.popup.resizeMode = cfg.hz.resizeMode = mode;
        if (cfg.hz.resizeModeType === "memory") {
            Port.send({ cmd: "savePrefs", prefs: { hz: { resizeMode: slices.popup.resizeMode } } });
        }

        if (slices.popup.fullZm) {
            transitionOnce();
            resize(slices.popup.resizeMode);
        } else {
            fzEnable(e, slices.popup.resizeMode);
        }
    }

    return setResizeMode;
}

export function createFullzoomMethods(
    slices: {
        dom: Pick<DomRefs, "BOX" | "CNT" | "DIV" | "GLR" | "IMG" | "ROOT" | "TBAR" | "VIDEOJS">;
        hover: Pick<HoverState, "TRG" | "lastEvent">;
        media: Pick<MediaPlaybackState, "PLAYER">;
        popup: Pick<
            PopupState,
            | "DBOX"
            | "anim"
            | "fullZm"
            | "fzDefaultSuspended"
            | "galleryState"
            | "iFrame"
            | "resizeMode"
            | "state"
        >;
    },
    win: Window,
    doc: Document,
    {
        cache,
        transitionOnce,
        getMdownstart,
        setMdownstart,
        viewportDimensions,
        getWinSize,
        switchToHiResInFZ,
        m_move,
        onPageScroll,
        setCursorHint,
        setCursor,
        show,
        reset,
        gallery,
        isVideo,
        popupRotation,
        getCapHeight
    }: {
        cache: MediaCache;
        transitionOnce(): void;
        getMdownstart(): number | boolean | null | undefined;
        setMdownstart(v: number | boolean | null): void;
        viewportDimensions(): void;
        getWinSize(): [number, number];
        switchToHiResInFZ(): boolean;
        m_move(
            xyImg?: Array<number | boolean | null> | MouseEvent,
            incrementalZoom?: boolean
        ): void;
        onPageScroll(): void;
        setCursorHint(): void;
        setCursor(cursor?: string): void;
        show(): void;
        reset(preventImmediateHover?: boolean): void;
        gallery(): void;
        isVideo(): boolean;
        popupRotation(): number;
        getCapHeight(): number;
    }
) {
    const fullzoom = {
        toggleFullscreen: function () {
            if (doc.fullscreenElement) {
                doc.exitFullscreen();
            } else {
                fullzoom.fzEnable(null, null, true);
                slices.dom.ROOT?.requestFullscreen({ navigationUI: "hide" });
            }
        },

        fzEnable: function (
            e?: MouseEvent | KeyboardEvent | null,
            mode?: string | null,
            noAnimation?: boolean
        ) {
            if (!e && slices.popup.fullZm) return;
            doc.removeEventListener("wheel", onPageScroll, true);
            // entering full-zoom animates, except when "Always view in full-zoom" does it automatically
            if (
                !slices.popup.fullZm &&
                (!cfg.hz.fzDefault || slices.popup.fzDefaultSuspended) &&
                (e || !slices.popup.galleryState) &&
                !noAnimation
            )
                transitionOnce();
            slices.popup.fullZm = slices.popup.fullZm || cfg.hz.fzMode || 1;
            if (e?.shiftKey) slices.popup.fullZm = slices.popup.fullZm === 1 ? 2 : 1;
            if (slices.popup.iFrame) return;
            const div = slices.dom.DIV;
            if (!div) return;
            switchToHiResInFZ();
            div.style.transition = "";
            div.style.animation = "";
            if (slices.popup.anim.maxDelay) {
                setTimeout(function () {
                    if (!slices.popup.fullZm) return;
                    div.style.transition = "all 0s";
                    div.style.animation = "none";
                }, slices.popup.anim.maxDelay * 2);
            }
            if (slices.popup.state > 2) {
                if (!mode && cfg.hz.resizeModeType === "memory") {
                    mode = cfg.hz.resizeMode;
                }
                slices.popup.resizeMode = mode || cfg.hz.resizeModeType || RESIZE_MODE.ORIG;
                if (slices.popup.state === 3) {
                    m_move();
                } else if (slices.popup.fullZm !== 2) {
                    fullzoom.resize(slices.popup.resizeMode || false);
                } else {
                    fullzoom.resize(slices.popup.resizeMode || false, [0, 0]);
                }
            }
            if (!slices.popup.iFrame) win.addEventListener("mousemove", m_move, true);
            win.addEventListener("click", fullzoom.fzClickAct, true);
            div.classList.remove(`fz${slices.popup.fullZm === 1 ? 2 : 1}`);
            div.classList.add("fz", `fz${slices.popup.fullZm}`);
            doc.documentElement.classList.add("imagus-fz");
            setCursorHint();
            if (!slices.popup.iFrame) {
                sendRuntimeMessage({ cmd: "to_frame", fullZm: slices.popup.fullZm });
            }
        },

        // Leaves full-zoom, returning to the pop-up beside the pointer.
        fzDisable: function () {
            if (!slices.popup.fullZm) return;
            slices.popup.fullZm = false;
            // "Always view in full-zoom" stays off until the pop-up closes, even when the page
            // replaces the element under the pointer and the pop-up reloads for the new one
            slices.popup.fzDefaultSuspended = true;
            doc.addEventListener("wheel", onPageScroll, { capture: true, passive: true });
            if (slices.popup.iFrame) return;
            if (doc.fullscreenElement === slices.dom.ROOT) doc.exitFullscreen();
            win.removeEventListener("click", fullzoom.fzClickAct, true);
            win.removeEventListener("mouseup", fullzoom.fzDragEnd, true);
            const div = slices.dom.DIV;
            if (div) {
                div.classList.remove("fz", "fz1", "fz2", "dragging");
                div.style.transition = "";
                div.style.animation = "";
            }
            doc.documentElement.classList.remove("imagus-fz");
            transitionOnce();
            setCursor();
            show();
            sendRuntimeMessage({ cmd: "to_frame", fullZm: false });
        },

        fzDragEnd: function () {
            slices.popup.fullZm = Number(slices.popup.fullZm) > 1 ? 2 : 1;
            win.removeEventListener("mouseup", fullzoom.fzDragEnd, true);
            setCursor();
            slices.dom.DIV?.classList.remove("dragging");
            setCursorHint();
        },

        fzClickAct: function (e: MouseEvent) {
            if (e.button !== 0) return;
            if (e?.type) slices.hover.lastEvent = e;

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
                (target && slices.dom.GLR?.contains(target)) ||
                (target && slices.dom.TBAR?.contains(target))
            ) {
                // clicking inside the gallery or toolbar - ignore
                return;
            }

            if (isVideo() && targetEl?.closest?.(".vjs-control-bar")) {
                // leave Video.js controls to their own click handlers
                return;
            }

            if (target && slices.dom.VIDEOJS?.contains(target)) {
                if (
                    targetEl?.matches("video, .vjs-poster, .vjs-poster *") &&
                    slices.dom.CNT &&
                    slices.media.PLAYER
                ) {
                    const rect = targetEl.getBoundingClientRect();
                    const relY = e.clientY - rect.top - targetEl.clientTop;
                    if (
                        relY <
                        Math.min(
                            slices.dom.CNT.clientHeight - 40,
                            (2 * slices.dom.CNT.clientHeight) / 3
                        )
                    ) {
                        slices.dom.DIV?.click();
                    } else if (
                        relY < slices.dom.CNT.clientHeight - 40 &&
                        relY > (2 * slices.dom.CNT.clientHeight) / 3
                    ) {
                        if (slices.media.PLAYER.paused()) {
                            slices.media.PLAYER.play();
                        } else {
                            slices.media.PLAYER.pause();
                        }
                    }
                    pdsp(e);
                }
            } else if (
                target &&
                slices.dom.DIV?.contains(target) &&
                (slices.dom.GLR?.childElementCount ?? 0) > 0
            ) {
                gallery();
            } else {
                reset(true);
            }

            if (
                targetHtml?.IMGS_ ||
                (target && slices.dom.ROOT?.shadowRoot?.contains(target)) ||
                slices.dom.ROOT === target
            )
                pdsp(e);
        },

        resize: function (mode?: string | number | false, xyImg?: Array<number | boolean | null>) {
            const [winW, winH] = getWinSize();
            if (
                slices.popup.state !== 4 ||
                !slices.popup.fullZm ||
                !slices.dom.CNT ||
                !slices.popup.DBOX
            )
                return;
            const cnt = slices.dom.CNT;
            const div = slices.dom.DIV;
            const dbox = slices.popup.DBOX;
            const size: [number, number] = ((slices.hover.TRG?.IMGS_SVG &&
                cache.getSvgSize(slices.dom.IMG?.src)?.slice()) as [number, number]) || [
                cnt.naturalWidth,
                cnt.naturalHeight
            ];
            const rot = popupRotation() % 180;
            viewportDimensions();
            if (rot) size.reverse();
            const winWI = winW - dbox["wpb"] - dbox["wm"];
            const winHI = winH - dbox["hpb"] - dbox["hm"] - getCapHeight();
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
                        } else if (Number(slices.popup.fullZm) > 1 && xyImg.length) {
                            xyImg[0] =
                                Number(xyImg[0]) -
                                (parseFloat(slices.dom.BOX?.style.left || "") || 0);
                            xyImg[1] =
                                Number(xyImg[1]) -
                                (parseFloat(slices.dom.BOX?.style.top || "") || 0);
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

            if (slices.popup.resizeMode === RESIZE_MODE.ZOOMLOCK) {
                const natW =
                    (slices.hover.TRG?.IMGS_SVG && cache.getSvgSize(slices.dom.IMG?.src)?.[0]) ||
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
            m_move(nextXy, incrementalZoom);
        }
    };
    return fullzoom;
}
