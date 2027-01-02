"use strict";

import { cfg } from "../../common/app.ts";
import { isVideoControlBarTarget } from "../runtime/utils.ts";
import { computeLoaderLayout } from "../media/positioning.ts";
import { CSS_CLASSES } from "./dom-tokens.ts";
import type { ViewerContext } from "../viewer-context.ts";
import type { DomRefs, HoverState, PopupState } from "../../types/viewer.ts";

/**
 * Manages the popup cursor style, HD crosshair cursor, and floating cursor hint.
 */
export function createCursorMethods(
    slices: {
        dom: Pick<DomRefs, "cursorIndicator" | "popup" | "gallery">;
        hover: Pick<HoverState, "target" | "lastEvent" | "lastTargetStyle" | "isHd">;
        popup: Pick<
            PopupState,
            "fullZoomMode" | "galleryState" | "state" | "loaderSize" | "x" | "y"
        >;
    },
    win: Window,
    doc: Document,
    ctx: ViewerContext
) {
    const { isDisabled, getElementFromPoint, modules } = ctx;
    return {
        HD_cursor: function (reset?: boolean) {
            if (
                !slices.hover.target ||
                (!reset && (cfg.hz.capWH || slices.hover.isHd === undefined))
            )
                return;
            if (reset) {
                if (slices.dom.popup) slices.dom.popup.style.cursor = "";
                if (slices.hover.lastTargetStyle.cursor !== null) {
                    slices.hover.target.style.cursor = slices.hover.lastTargetStyle.cursor;
                    slices.hover.lastTargetStyle.cursor = null;
                }
            } else {
                if (slices.hover.lastTargetStyle.cursor === null)
                    slices.hover.lastTargetStyle.cursor = slices.hover.target.style.cursor;
                if (slices.dom.popup) slices.dom.popup.style.cursor = "crosshair";
                slices.hover.target.style.cursor = "crosshair";
            }
        },

        setCursor: function (cursor?: string) {
            doc.documentElement.style.setProperty("cursor", cursor || "", "important");
            slices.dom.popup?.style.setProperty("cursor", cursor || "");
        },

        setCursorHint: function (
            event?:
                | MouseEvent
                | Event
                | { type?: string; target?: EventTarget | null; clientX?: number; clientY?: number }
                | boolean
                | null,
            target?: Element | null,
            state?: string
        ) {
            const cursorHintsEnabled =
                state === "zoom" ? cfg?.hz?.cursorHintsOnHovered : cfg?.hz?.cursorHints;
            if (!cursorHintsEnabled || event === false || target?.nodeName === "IFRAME") {
                slices.dom.cursorIndicator?.classList.remove(CSS_CLASSES.show);
                if (slices.dom.cursorIndicator) slices.dom.cursorIndicator.textContent = "";
                return;
            }
            modules.domShell.create();
            if (!slices.dom.cursorIndicator) return;

            const [winW, winH] = modules.events.getWinSize();
            const mouseEv = event && typeof event === "object" && "clientX" in event ? event : null;
            const posX = mouseEv?.clientX !== undefined ? mouseEv.clientX : slices.popup.x;
            const posY = mouseEv?.clientY !== undefined ? mouseEv.clientY : slices.popup.y;
            if (
                posX === undefined ||
                posY === undefined ||
                posX < 0 ||
                posX >= winW ||
                posY < 0 ||
                posY >= winH
            ) {
                slices.dom.cursorIndicator.classList.remove(CSS_CLASSES.show);
                return;
            }

            const evObj = event && typeof event === "object" ? event : null;
            const activeEv = (evObj?.type ? (evObj as Event) : null) ?? slices.hover.lastEvent;
            target ||=
                getElementFromPoint(posX, posY) ||
                (activeEv?.target instanceof Element ? activeEv.target : null);
            const isTrgHover =
                state === "zoom" ||
                (slices.popup.fullZoomMode === "off" &&
                    slices.hover.lastTargetStyle.cursor !== null);
            if (
                (!isTrgHover && slices.popup.state < 4) ||
                (target && win.getComputedStyle(target)?.cursor === "none")
            ) {
                slices.dom.cursorIndicator.classList.remove(CSS_CLASSES.show);
                return;
            }

            if (isTrgHover && slices.popup.state < 4) {
                slices.dom.cursorIndicator.classList.remove(
                    CSS_CLASSES.scroll,
                    CSS_CLASSES.scrollH,
                    CSS_CLASSES.zoom,
                    CSS_CLASSES.hover,
                    CSS_CLASSES.key
                );
                if (cfg.hz.actTrigger === "m2" && !isDisabled()) {
                    slices.dom.cursorIndicator.classList.add(CSS_CLASSES.mouse, CSS_CLASSES.show);
                } else {
                    slices.dom.cursorIndicator.classList.remove(CSS_CLASSES.mouse);
                    const trigger = cfg.hz.actTrigger ?? "";
                    if (["shift", "ctrl", "alt"].includes(trigger) && !isDisabled()) {
                        slices.dom.cursorIndicator.dataset.content =
                            trigger[0].toUpperCase() + trigger.slice(1);
                        slices.dom.cursorIndicator.classList.add(CSS_CLASSES.key, CSS_CLASSES.show);
                    } else if (!slices.dom.cursorIndicator.classList.contains(CSS_CLASSES.hover)) {
                        slices.dom.cursorIndicator.style.setProperty(
                            "--imagus-hover-duration",
                            `${Math.max(cfg.hz.delay || 300, 50)}ms`
                        );
                        slices.dom.cursorIndicator.classList.add(CSS_CLASSES.hover);
                    }
                    if (!slices.dom.cursorIndicator.classList.contains(CSS_CLASSES.key))
                        slices.dom.cursorIndicator.classList.add(CSS_CLASSES.show);
                }
            } else {
                const scroll = modules.events.methods.shouldScroll(activeEv, target);
                if (scroll === 0 && slices.popup.fullZoomMode === "off") {
                    slices.dom.cursorIndicator.classList.remove(CSS_CLASSES.show);
                    return;
                }
                const isControlBar = isVideoControlBarTarget(target);
                const isGallery =
                    slices.popup.galleryState === 2 &&
                    target !== undefined &&
                    target !== null &&
                    slices.dom.gallery?.contains(target) &&
                    !(activeEv && "altKey" in activeEv && activeEv.altKey);
                const isDragging =
                    slices.dom.popup?.classList.contains(CSS_CLASSES.dragging) ?? false;

                if (!isGallery && !isDragging && !isControlBar) {
                    slices.dom.cursorIndicator.classList.remove(
                        CSS_CLASSES.hover,
                        CSS_CLASSES.mouse,
                        CSS_CLASSES.key
                    );
                    slices.dom.cursorIndicator.classList.toggle(CSS_CLASSES.scroll, scroll === 1);
                    slices.dom.cursorIndicator.classList.toggle(CSS_CLASSES.scrollH, scroll === 2);
                    slices.dom.cursorIndicator.classList.toggle(
                        CSS_CLASSES.zoom,
                        scroll === 0 && slices.popup.fullZoomMode !== "off"
                    );
                    slices.dom.cursorIndicator.classList.toggle(
                        CSS_CLASSES.show,
                        scroll > 0 || slices.popup.fullZoomMode !== "off"
                    );
                } else {
                    slices.dom.cursorIndicator.classList.remove(CSS_CLASSES.show);
                }
            }

            const hoverHint =
                slices.dom.cursorIndicator.classList.contains(CSS_CLASSES.mouse) ||
                slices.dom.cursorIndicator.classList.contains(CSS_CLASSES.hover) ||
                slices.dom.cursorIndicator.classList.contains(CSS_CLASSES.key);
            if (hoverHint) {
                const loaderPos = computeLoaderLayout({
                    x: posX,
                    y: posY,
                    winW,
                    winH,
                    loaderWidth: slices.popup.loaderSize.loaderWidth,
                    loaderHeight: slices.popup.loaderSize.loaderHeight,
                    placement: cfg.hz.placement,
                    minPopupDistance: cfg.hz.minPopupDistance
                });
                slices.dom.cursorIndicator.style.left =
                    loaderPos.left +
                    (slices.popup.loaderSize.loaderWidth - slices.popup.loaderSize.cursorWidth) /
                        2 +
                    "px";
                slices.dom.cursorIndicator.style.top =
                    loaderPos.top +
                    (slices.popup.loaderSize.loaderHeight - slices.popup.loaderSize.cursorHeight) /
                        2 +
                    "px";
            } else {
                slices.dom.cursorIndicator.style.left =
                    (posX + slices.popup.loaderSize.cursorWidth + 10 <= winW
                        ? posX + 10
                        : posX - slices.popup.loaderSize.cursorWidth) + "px";
                slices.dom.cursorIndicator.style.top =
                    Math.max(0, Math.min(posY, winH - slices.popup.loaderSize.cursorHeight)) + "px";
            }
        }
    };
}
