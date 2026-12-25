"use strict";

import { cfg } from "../common/app.mjs";
import { computeLoaderLayout } from "./positioning.mjs";

/**
 * Manages the popup cursor style, HD crosshair cursor, and floating cursor hint.
 */
export function createCursorMethods(
    viewer,
    win,
    doc,
    { isDisabled, getElementFromPoint, getWinSize }
) {
    return {
        HD_cursor: function (reset) {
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
                viewer.DIV.style.cursor = viewer.TRG.style.cursor = "crosshair";
            }
        },

        setCursor: function (cursor) {
            doc.documentElement.style.setProperty("cursor", cursor || "", "important");
            viewer.DIV.style.setProperty("cursor", cursor || "");
        },

        setCursorHint: function (e, target, state) {
            const cursorHintsEnabled =
                state === "zoom" ? cfg?.hz?.cursorHintsOnHovered : cfg?.hz?.cursorHints;
            if (!cursorHintsEnabled || e === false || target?.nodeName === "IFRAME") {
                viewer.CUR?.classList.remove("show");
                if (viewer.CUR) viewer.CUR.textContent = "";
                return;
            }
            viewer.create();
            if (!viewer.CUR) return;

            const [winW, winH] = getWinSize();
            const x = e?.clientX !== undefined ? e.clientX : viewer.x;
            const y = e?.clientY !== undefined ? e.clientY : viewer.y;
            if (x === undefined || y === undefined || x < 0 || x >= winW || y < 0 || y >= winH) {
                viewer.CUR.classList.remove("show");
                return;
            }

            e = e?.type ? e : viewer.lastEvent;
            target ||= getElementFromPoint(x, y) || e?.target;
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
                    if (["shift", "ctrl", "alt"].includes(cfg.hz.actTrigger) && !isDisabled()) {
                        viewer.CUR.dataset.content =
                            cfg.hz.actTrigger[0].toUpperCase() + cfg.hz.actTrigger.slice(1);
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
                const scroll = viewer.shouldScroll(e, target);
                if (scroll === 0 && !viewer.fullZm) {
                    viewer.CUR.classList.remove("show");
                    return;
                }
                const isControlBar =
                    target?.closest?.(".imagus-sidebar, .vjs-control-bar") &&
                    !target?.closest?.(".vjs-progress-control, .vjs-volume-panel");
                const isGallery =
                    viewer.galleryState === 2 && viewer.GLR.contains(target) && !e?.altKey;
                const isDragging = viewer.DIV.classList.contains("dragging");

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
                    x,
                    y,
                    winW,
                    winH,
                    ldrW: viewer.wh.ldrW,
                    ldrH: viewer.wh.ldrH,
                    placement: cfg.hz.placement,
                    minPopupDistance: cfg.hz.minPopupDistance
                });
                viewer.CUR.style.left = loaderPos.left + (viewer.wh.ldrW - viewer.wh.curW) / 2 + "px";
                viewer.CUR.style.top = loaderPos.top + (viewer.wh.ldrH - viewer.wh.curH) / 2 + "px";
            } else {
                viewer.CUR.style.left =
                    (x + viewer.wh.curW + 10 <= winW ? x + 10 : x - viewer.wh.curW - 0) + "px";
                viewer.CUR.style.top = Math.max(0, Math.min(y, winH - viewer.wh.curH)) + "px";
            }
        }
    };
}
