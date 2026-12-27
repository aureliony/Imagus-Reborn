"use strict";

import { cfg, sendCommand } from "../../common/app.ts";
import { RESIZE_MODE, pdsp } from "../runtime/utils.ts";
import { getTargetState } from "../resolver/rule-host.ts";
import type { ListenerScope } from "../runtime/listener-scope.ts";
import type {
    DBoxMetrics,
    DomRefs,
    HoverState,
    MediaPlaybackState,
    PopupState
} from "../../types/viewer.ts";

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
    let width = contentW + dbox.paddingBorderX;
    let height = contentH + dbox.paddingBorderY;
    let shift = 0;
    if (rot) {
        [width, height] = [height, width];
        shift = (width - height) / 2;
    }
    return { w: width, h: height, shift };
}

export function createFullzoomMethods(
    slices: {
        dom: Pick<DomRefs, "box" | "media" | "popup" | "gallery" | "image" | "root" | "videojs">;
        hover: Pick<HoverState, "target" | "lastEvent">;
        media: Pick<MediaPlaybackState, "player">;
        popup: Pick<
            PopupState,
            | "boxMetrics"
            | "anim"
            | "fullZoomMode"
            | "isFullZoomDragging"
            | "fullZoomDefaultSuspended"
            | "galleryState"
            | "iFrame"
            | "resizeMode"
            | "state"
        >;
    },
    win: Window,
    doc: Document,
    {
        transitionOnce,
        getMdownstart,
        setMdownstart,
        viewportDimensions,
        getWinSize,
        switchToHiResInFZ,
        onMouseMove,
        moveScope,
        fullzoomScope,
        dragScope,
        setCursorHint,
        setCursor,
        show,
        reset,
        gallery,
        isVideo,
        popupRotation,
        getCapHeight
    }: {
        transitionOnce(): void;
        getMdownstart(): number | boolean | null | undefined;
        setMdownstart(v: number | boolean | null): void;
        viewportDimensions(): void;
        getWinSize(): [number, number];
        switchToHiResInFZ(): boolean;
        onMouseMove(
            xyImg?: Array<number | boolean | null> | MouseEvent,
            incrementalZoom?: boolean
        ): void;
        moveScope: ListenerScope;
        fullzoomScope: ListenerScope;
        dragScope: ListenerScope;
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
                slices.dom.root?.requestFullscreen({ navigationUI: "hide" });
            }
        },

        fzEnable: function (
            e?: MouseEvent | KeyboardEvent | null,
            mode?: string | null,
            noAnimation?: boolean
        ) {
            if (!e && slices.popup.fullZoomMode !== "off") return;
            // entering full-zoom animates, except when "Always view in full-zoom" does it automatically
            if (
                slices.popup.fullZoomMode === "off" &&
                (!cfg.hz.fzDefault || slices.popup.fullZoomDefaultSuspended) &&
                (e || !slices.popup.galleryState) &&
                !noAnimation
            )
                transitionOnce();
            if (slices.popup.fullZoomMode === "off") {
                slices.popup.fullZoomMode = cfg.hz.fzMode === 2 ? "pan" : "follow";
            }
            if (e?.shiftKey) {
                slices.popup.fullZoomMode =
                    slices.popup.fullZoomMode === "follow" ? "pan" : "follow";
            }
            if (slices.popup.iFrame) return;
            const div = slices.dom.popup;
            if (!div) return;
            switchToHiResInFZ();
            div.style.transition = "";
            div.style.animation = "";
            if (slices.popup.anim.maxDelay) {
                setTimeout(function () {
                    if (slices.popup.fullZoomMode === "off") return;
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
                    onMouseMove();
                } else if (slices.popup.fullZoomMode !== "pan") {
                    fullzoom.resize(slices.popup.resizeMode || false);
                } else {
                    fullzoom.resize(slices.popup.resizeMode || false, [0, 0]);
                }
            }
            if (!slices.popup.iFrame)
                win.addEventListener("mousemove", onMouseMove as EventListener, {
                    capture: true,
                    signal: moveScope.signal()
                });
            win.addEventListener("click", fullzoom.fzClickAct as EventListener, {
                capture: true,
                signal: fullzoomScope.signal()
            });
            div.classList.remove(slices.popup.fullZoomMode === "follow" ? "fz2" : "fz1");
            div.classList.add("fz", slices.popup.fullZoomMode === "follow" ? "fz1" : "fz2");
            doc.documentElement.classList.add("imagus-fz");
            setCursorHint();
            if (!slices.popup.iFrame) {
                sendCommand({ cmd: "to_frame", fullZoom: true });
            }
        },

        // Leaves full-zoom, returning to the pop-up beside the pointer.
        fzDisable: function () {
            if (slices.popup.fullZoomMode === "off") return;
            slices.popup.fullZoomMode = "off";
            slices.popup.isFullZoomDragging = false;
            // "Always view in full-zoom" stays off until the pop-up closes, even when the page
            // replaces the element under the pointer and the pop-up reloads for the new one
            slices.popup.fullZoomDefaultSuspended = true;
            if (slices.popup.iFrame) return;
            if (doc.fullscreenElement === slices.dom.root) doc.exitFullscreen();
            fullzoomScope.abort();
            dragScope.abort();
            const div = slices.dom.popup;
            if (div) {
                div.classList.remove("fz", "fz1", "fz2", "dragging");
                div.style.transition = "";
                div.style.animation = "";
            }
            doc.documentElement.classList.remove("imagus-fz");
            transitionOnce();
            setCursor();
            show();
            sendCommand({ cmd: "to_frame", fullZoom: false });
        },

        fzDragEnd: function () {
            slices.popup.isFullZoomDragging = false;
            dragScope.abort();
            setCursor();
            slices.dom.popup?.classList.remove("dragging");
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
                (target && slices.dom.gallery?.contains(target)) ||
                targetEl?.closest?.("#imagus-extension, .imagus-iframe-control")
            ) {
                // clicking inside the gallery or extension overlay - ignore
                return;
            }

            if (isVideo() && targetEl?.closest?.(".vjs-control-bar")) {
                // leave Video.js controls to their own click handlers
                return;
            }

            if (target && slices.dom.videojs?.contains(target)) {
                if (
                    targetEl?.matches("video, .vjs-poster, .vjs-poster *") &&
                    slices.dom.media &&
                    slices.media.player
                ) {
                    const rect = targetEl.getBoundingClientRect();
                    const relY = e.clientY - rect.top - targetEl.clientTop;
                    if (
                        relY <
                        Math.min(
                            slices.dom.media.clientHeight - 40,
                            (2 * slices.dom.media.clientHeight) / 3
                        )
                    ) {
                        slices.dom.popup?.click();
                    } else if (
                        relY < slices.dom.media.clientHeight - 40 &&
                        relY > (2 * slices.dom.media.clientHeight) / 3
                    ) {
                        if (slices.media.player.paused()) {
                            slices.media.player.play();
                        } else {
                            slices.media.player.pause();
                        }
                    }
                    pdsp(e);
                }
            } else if (
                target &&
                slices.dom.popup?.contains(target) &&
                (slices.dom.gallery?.childElementCount ?? 0) > 0
            ) {
                gallery();
            } else {
                reset(true);
            }

            if (
                Boolean(getTargetState(targetHtml)?.isPopup) ||
                (target && slices.dom.root?.shadowRoot?.contains(target)) ||
                slices.dom.root === target
            )
                pdsp(e);
        },

        resize: function (
            mode?: string | number | boolean | null,
            xyImg?: Array<number | boolean | null>
        ) {
            const [winW, winH] = getWinSize();
            if (
                slices.popup.state !== 4 ||
                slices.popup.fullZoomMode === "off" ||
                !slices.dom.media ||
                !slices.popup.boxMetrics
            )
                return;
            const cnt = slices.dom.media;
            const div = slices.dom.popup;
            const dbox = slices.popup.boxMetrics;
            const size: [number, number] = [cnt.naturalWidth, cnt.naturalHeight];
            const rot = popupRotation() % 180;
            viewportDimensions();
            if (rot) size.reverse();
            const winWI = winW - dbox.paddingBorderX - dbox.marginX;
            const winHI = winH - dbox.paddingBorderY - dbox.marginY - getCapHeight();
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
                        } else if (slices.popup.fullZoomMode === "pan" && xyImg.length) {
                            xyImg[0] =
                                Number(xyImg[0]) -
                                (parseFloat(slices.dom.box?.style.left || "") || 0);
                            xyImg[1] =
                                Number(xyImg[1]) -
                                (parseFloat(slices.dom.box?.style.top || "") || 0);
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
                const natW = cnt.naturalWidth;
                const zoom = natW > 0 ? size[rot ? 1 : 0] / natW : 1;
                if (zoom !== cfg.hz.lockedZoom) {
                    cfg.hz.lockedZoom = zoom;
                }
            }
            const nextXy: Array<number | boolean | null> = xyImg ?? [true, null];
            nextXy.push(Math.floor(size[rot ? 1 : 0]), Math.ceil(size[rot ? 0 : 1]));
            onMouseMove(nextXy, incrementalZoom);
        },

        setResizeMode: function (mode: string, e?: Event | null) {
            slices.popup.resizeMode = cfg.hz.resizeMode = mode;

            if (slices.popup.fullZoomMode !== "off") {
                transitionOnce();
                fullzoom.resize(slices.popup.resizeMode);
            } else {
                fullzoom.fzEnable(
                    e as MouseEvent | KeyboardEvent | null | undefined,
                    slices.popup.resizeMode
                );
            }
        }
    };
    return fullzoom;
}
