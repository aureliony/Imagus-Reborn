"use strict";

import { cfg } from "../../common/app.ts";
import { isVideoControlBarTarget } from "../runtime/utils.ts";
import { computeLoaderLayout } from "../media/positioning.ts";
import { targetMeta } from "../resolver/rule-host.ts";
import type { DomRefs, HoverState, PopupState } from "../../types/viewer.ts";

interface CursorDeps {
    isDisabled(): boolean;
    getElementFromPoint(x: number, y: number): Element | null;
    getWinSize(): [number, number];
    create(): void;
    shouldScroll(e: Event | null, target: Element | null): number;
}

/**
 * Manages the popup cursor style, HD crosshair cursor, and floating cursor hint.
 */
export function createCursorMethods(
    slices: {
        dom: Pick<DomRefs, "CUR" | "DIV" | "GLR">;
        hover: Pick<HoverState, "TRG" | "lastEvent" | "lastTRGStyle">;
        popup: Pick<PopupState, "fullZm" | "galleryState" | "state" | "wh" | "x" | "y">;
    },
    win: Window,
    doc: Document,
    { isDisabled, getElementFromPoint, getWinSize, create, shouldScroll }: CursorDeps
) {
    return {
        HD_cursor: function (reset?: boolean) {
            if (
                !slices.hover.TRG ||
                (!reset && (cfg.hz.capWH || targetMeta.isHd(slices.hover.TRG) === undefined))
            )
                return;
            if (reset) {
                if (slices.dom.DIV) slices.dom.DIV.style.cursor = "";
                if (slices.hover.lastTRGStyle.cursor !== null) {
                    slices.hover.TRG.style.cursor = slices.hover.lastTRGStyle.cursor;
                    slices.hover.lastTRGStyle.cursor = null;
                }
            } else {
                if (slices.hover.lastTRGStyle.cursor === null)
                    slices.hover.lastTRGStyle.cursor = slices.hover.TRG.style.cursor;
                if (slices.dom.DIV) slices.dom.DIV.style.cursor = "crosshair";
                slices.hover.TRG.style.cursor = "crosshair";
            }
        },

        setCursor: function (cursor?: string) {
            doc.documentElement.style.setProperty("cursor", cursor || "", "important");
            slices.dom.DIV?.style.setProperty("cursor", cursor || "");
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
                slices.dom.CUR?.classList.remove("show");
                if (slices.dom.CUR) slices.dom.CUR.textContent = "";
                return;
            }
            create();
            if (!slices.dom.CUR) return;

            const [winW, winH] = getWinSize();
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
                slices.dom.CUR.classList.remove("show");
                return;
            }

            const evObj = event && typeof event === "object" ? event : null;
            const activeEv = (evObj?.type ? (evObj as Event) : null) ?? slices.hover.lastEvent;
            target ||=
                getElementFromPoint(posX, posY) ||
                (activeEv?.target instanceof Element ? activeEv.target : null);
            const isTrgHover =
                state === "zoom" ||
                (!slices.popup.fullZm && slices.hover.lastTRGStyle.cursor !== null);
            if (
                (!isTrgHover && slices.popup.state < 4) ||
                (target && win.getComputedStyle(target)?.cursor === "none")
            ) {
                slices.dom.CUR.classList.remove("show");
                return;
            }

            if (isTrgHover && slices.popup.state < 4) {
                slices.dom.CUR.classList.remove("scroll", "scroll-h", "zoom", "hover", "key");
                if (cfg.hz.actTrigger === "m2" && !isDisabled()) {
                    slices.dom.CUR.classList.add("mouse", "show");
                } else {
                    slices.dom.CUR.classList.remove("mouse");
                    const trigger = cfg.hz.actTrigger ?? "";
                    if (["shift", "ctrl", "alt"].includes(trigger) && !isDisabled()) {
                        slices.dom.CUR.dataset.content =
                            trigger[0].toUpperCase() + trigger.slice(1);
                        slices.dom.CUR.classList.add("key", "show");
                    } else if (!slices.dom.CUR.classList.contains("hover")) {
                        slices.dom.CUR.style.setProperty(
                            "--imagus-hover-duration",
                            `${Math.max(cfg.hz.delay || 300, 50)}ms`
                        );
                        slices.dom.CUR.classList.add("hover");
                    }
                    if (!slices.dom.CUR.classList.contains("key"))
                        slices.dom.CUR.classList.add("show");
                }
            } else {
                const scroll = shouldScroll(activeEv, target);
                if (scroll === 0 && !slices.popup.fullZm) {
                    slices.dom.CUR.classList.remove("show");
                    return;
                }
                const isControlBar = isVideoControlBarTarget(target);
                const isGallery =
                    slices.popup.galleryState === 2 &&
                    target !== undefined &&
                    target !== null &&
                    slices.dom.GLR?.contains(target) &&
                    !(activeEv && "altKey" in activeEv && activeEv.altKey);
                const isDragging = slices.dom.DIV?.classList.contains("dragging") ?? false;

                if (!isGallery && !isDragging && !isControlBar) {
                    slices.dom.CUR.classList.remove("hover", "mouse", "key");
                    slices.dom.CUR.classList.toggle("scroll", scroll === 1);
                    slices.dom.CUR.classList.toggle("scroll-h", scroll === 2);
                    slices.dom.CUR.classList.toggle("zoom", scroll === 0 && !!slices.popup.fullZm);
                    slices.dom.CUR.classList.toggle("show", scroll > 0 || !!slices.popup.fullZm);
                } else {
                    slices.dom.CUR.classList.remove("show");
                }
            }

            const hoverHint =
                slices.dom.CUR.classList.contains("mouse") ||
                slices.dom.CUR.classList.contains("hover") ||
                slices.dom.CUR.classList.contains("key");
            if (hoverHint) {
                const loaderPos = computeLoaderLayout({
                    x: posX,
                    y: posY,
                    winW,
                    winH,
                    ldrW: slices.popup.wh.ldrW,
                    ldrH: slices.popup.wh.ldrH,
                    placement: cfg.hz.placement,
                    minPopupDistance: cfg.hz.minPopupDistance
                });
                slices.dom.CUR.style.left =
                    loaderPos.left + (slices.popup.wh.ldrW - slices.popup.wh.curW) / 2 + "px";
                slices.dom.CUR.style.top =
                    loaderPos.top + (slices.popup.wh.ldrH - slices.popup.wh.curH) / 2 + "px";
            } else {
                slices.dom.CUR.style.left =
                    (posX + slices.popup.wh.curW + 10 <= winW
                        ? posX + 10
                        : posX - slices.popup.wh.curW) + "px";
                slices.dom.CUR.style.top =
                    Math.max(0, Math.min(posY, winH - slices.popup.wh.curH)) + "px";
            }
        }
    };
}
