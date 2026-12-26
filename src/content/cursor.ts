"use strict";

import { cfg } from "../common/app.ts";
import { computeLoaderLayout } from "./positioning.ts";
import type { ViewerState } from "../types/viewer.ts";

interface CursorDeps {
    isDisabled(): boolean;
    getElementFromPoint(x: number, y: number): Element | null;
    getWinSize(): [number, number];
}

/**
 * Manages the popup cursor style, HD crosshair cursor, and floating cursor hint.
 */
export function createCursorMethods(
    viewer: Pick<
        ViewerState,
        | "TRG"
        | "DIV"
        | "CUR"
        | "GLR"
        | "x"
        | "y"
        | "wh"
        | "state"
        | "fullZm"
        | "galleryState"
        | "lastTRGStyle"
        | "lastEvent"
    > & {
        create(): void;
        shouldScroll(e: Event | null, target: Element | null): number;
    },
    win: Window,
    doc: Document,
    { isDisabled, getElementFromPoint, getWinSize }: CursorDeps
) {
    return {
        HD_cursor: function (reset?: boolean) {
            if (!viewer.TRG || (!reset && (cfg.hz.capWH || viewer.TRG.IMGS_HD === undefined)))
                return;
            if (reset) {
                if (viewer.DIV) viewer.DIV.style.cursor = "";
                if (viewer.lastTRGStyle.cursor !== null) {
                    viewer.TRG.style.cursor = viewer.lastTRGStyle.cursor;
                    viewer.lastTRGStyle.cursor = null;
                }
            } else {
                if (viewer.lastTRGStyle.cursor === null)
                    viewer.lastTRGStyle.cursor = viewer.TRG.style.cursor;
                if (viewer.DIV) viewer.DIV.style.cursor = "crosshair";
                viewer.TRG.style.cursor = "crosshair";
            }
        },

        setCursor: function (cursor?: string) {
            doc.documentElement.style.setProperty("cursor", cursor || "", "important");
            viewer.DIV?.style.setProperty("cursor", cursor || "");
        },

        setCursorHint: function (
            event?: MouseEvent | Event | false | null,
            target?: Element | null,
            state?: string
        ) {
            const cursorHintsEnabled =
                state === "zoom" ? cfg?.hz?.cursorHintsOnHovered : cfg?.hz?.cursorHints;
            if (!cursorHintsEnabled || event === false || target?.nodeName === "IFRAME") {
                viewer.CUR?.classList.remove("show");
                if (viewer.CUR) viewer.CUR.textContent = "";
                return;
            }
            viewer.create();
            if (!viewer.CUR) return;

            const [winW, winH] = getWinSize();
            const mouseEv = event && "clientX" in event ? event : null;
            const posX = mouseEv?.clientX !== undefined ? mouseEv.clientX : viewer.x;
            const posY = mouseEv?.clientY !== undefined ? mouseEv.clientY : viewer.y;
            if (
                posX === undefined ||
                posY === undefined ||
                posX < 0 ||
                posX >= winW ||
                posY < 0 ||
                posY >= winH
            ) {
                viewer.CUR.classList.remove("show");
                return;
            }

            const activeEv = event?.type ? event : viewer.lastEvent;
            target ||=
                getElementFromPoint(posX, posY) ||
                (activeEv?.target instanceof Element ? activeEv.target : null);
            const isTrgHover =
                state === "zoom" || (!viewer.fullZm && viewer.lastTRGStyle.cursor !== null);
            if (
                (!isTrgHover && viewer.state < 4) ||
                (target && win.getComputedStyle(target)?.cursor === "none")
            ) {
                viewer.CUR.classList.remove("show");
                return;
            }

            if (isTrgHover && viewer.state < 4) {
                viewer.CUR.classList.remove("scroll", "scroll-h", "zoom", "hover", "key");
                if (cfg.hz.actTrigger === "m2" && !isDisabled()) {
                    viewer.CUR.classList.add("mouse", "show");
                } else {
                    viewer.CUR.classList.remove("mouse");
                    const trigger = cfg.hz.actTrigger ?? "";
                    if (["shift", "ctrl", "alt"].includes(trigger) && !isDisabled()) {
                        viewer.CUR.dataset.content = trigger[0].toUpperCase() + trigger.slice(1);
                        viewer.CUR.classList.add("key", "show");
                    } else if (!viewer.CUR.classList.contains("hover")) {
                        viewer.CUR.style.setProperty(
                            "--imagus-hover-duration",
                            `${Math.max(cfg.hz.delay || 300, 50)}ms`
                        );
                        viewer.CUR.classList.add("hover");
                    }
                    if (!viewer.CUR.classList.contains("key")) viewer.CUR.classList.add("show");
                }
            } else {
                const scroll = viewer.shouldScroll(activeEv, target);
                if (scroll === 0 && !viewer.fullZm) {
                    viewer.CUR.classList.remove("show");
                    return;
                }
                const isControlBar =
                    target?.closest?.(".imagus-sidebar, .vjs-control-bar") &&
                    !target?.closest?.(".vjs-progress-control, .vjs-volume-panel");
                const isGallery =
                    viewer.galleryState === 2 &&
                    target !== null &&
                    viewer.GLR?.contains(target) &&
                    !(activeEv && "altKey" in activeEv && activeEv.altKey);
                const isDragging = viewer.DIV?.classList.contains("dragging") ?? false;

                if (!isGallery && !isDragging && !isControlBar) {
                    viewer.CUR.classList.remove("hover", "mouse", "key");
                    viewer.CUR.classList.toggle("scroll", scroll === 1);
                    viewer.CUR.classList.toggle("scroll-h", scroll === 2);
                    viewer.CUR.classList.toggle("zoom", scroll === 0 && !!viewer.fullZm);
                    viewer.CUR.classList.toggle("show", scroll > 0 || !!viewer.fullZm);
                } else {
                    viewer.CUR.classList.remove("show");
                }
            }

            const hoverHint =
                viewer.CUR.classList.contains("mouse") ||
                viewer.CUR.classList.contains("hover") ||
                viewer.CUR.classList.contains("key");
            if (hoverHint) {
                const loaderPos = computeLoaderLayout({
                    x: posX,
                    y: posY,
                    winW,
                    winH,
                    ldrW: viewer.wh.ldrW,
                    ldrH: viewer.wh.ldrH,
                    placement: cfg.hz.placement,
                    minPopupDistance: cfg.hz.minPopupDistance
                });
                viewer.CUR.style.left =
                    loaderPos.left + (viewer.wh.ldrW - viewer.wh.curW) / 2 + "px";
                viewer.CUR.style.top = loaderPos.top + (viewer.wh.ldrH - viewer.wh.curH) / 2 + "px";
            } else {
                viewer.CUR.style.left =
                    (posX + viewer.wh.curW + 10 <= winW ? posX + 10 : posX - viewer.wh.curW) + "px";
                viewer.CUR.style.top = Math.max(0, Math.min(posY, winH - viewer.wh.curH)) + "px";
            }
        }
    };
}
