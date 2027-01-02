"use strict";

import { cfg } from "../../common/app.ts";
import { CSS_CLASSES } from "./dom-tokens.ts";
import type { ViewerContext } from "../viewer-context.ts";
import type { DomRefs, HoverState, PopupState } from "../../types/viewer.ts";

/**
 * Manages the styled hover outline/overlay that tracks the hovered element
 * during page or container scrolls.
 */
export function createHoverMarkMethods(
    slices: {
        dom: Pick<DomRefs, "hoverMark" | "root">;
        hover: Pick<HoverState, "target">;
        popup: Pick<PopupState, "x" | "y">;
    },
    win: Window,
    ctx: ViewerContext
) {
    const { timers, modules } = ctx;
    // where the pointer was when the page began moving under it
    let hoverMarkScrollPointer: { x: number; y: number } | null = null;

    const hoverMark = {
        showHVR: function (visible = true, target?: Node | null) {
            modules.domShell.create();
            if (!slices.dom.hoverMark) return;
            timers.clear("hvr_hide");
            if (!visible) {
                if (
                    slices.dom.hoverMark?.style.opacity !== "0" &&
                    (!target ||
                        !slices.hover.target ||
                        target === slices.hover.target ||
                        slices.dom.root?.contains(target))
                ) {
                    timers.setTimeout(
                        "hvr_hide",
                        () => {
                            if (slices.dom.hoverMark) slices.dom.hoverMark.style.opacity = "0";
                        },
                        0
                    );
                }
                return;
            }
            if (
                !slices.hover.target ||
                !slices.hover.target.isConnected ||
                (cfg.hz.markOnHovered !== "styled" && cfg.hz.markOnHovered !== "both")
            )
                return;
            slices.dom.hoverMark.target = slices.hover.target;
            hoverMark.placeHVR();
            const style = win.getComputedStyle(slices.hover.target);
            for (const prop of [
                "borderTopLeftRadius",
                "borderTopRightRadius",
                "borderBottomLeftRadius",
                "borderBottomRightRadius"
            ] as const) {
                slices.dom.hoverMark.style[prop] = (parseInt(style[prop], 10) || 2) + "px";
            }
            slices.dom.hoverMark.style.display = "block";
            slices.dom.hoverMark.style.opacity = "1";
            // scroll events don't bubble, so capturing them catches scrolling containers, too
            win.addEventListener("scroll", hoverMark.followHVR, { capture: true, passive: true });
        },

        // Sizes and places the hover mark over its element, unless the page has removed it.
        placeHVR: function () {
            const hvr = slices.dom.hoverMark;
            if (!hvr?.target?.isConnected) return;
            const rect = hvr.target.getBoundingClientRect();
            hvr.style.width = rect.width + "px";
            hvr.style.height = rect.height + "px";
            hvr.style.left = rect.x + "px";
            hvr.style.top = rect.y + "px";
        },

        // Keeps the hover mark on its element while the page, or a container in it, scrolls.  Until
        // the pointer moves again, the mark jumps instead of gliding, so it neither trails its element
        // nor slides in from far away when the scroll brings another element under the pointer.
        followHVR: function () {
            // a hidden mark that has finished fading out has nothing left to follow
            if (
                !slices.dom.hoverMark ||
                (slices.dom.hoverMark.style.opacity === "0" &&
                    win.getComputedStyle(slices.dom.hoverMark).opacity === "0")
            ) {
                win.removeEventListener("scroll", hoverMark.followHVR, true);
                return;
            }
            if (!hoverMarkScrollPointer) {
                hoverMarkScrollPointer = { x: slices.popup.x, y: slices.popup.y };
                slices.dom.hoverMark.classList.add(CSS_CLASSES.scrolled);
                win.addEventListener("mousemove", hoverMark.releaseHVR, {
                    capture: true,
                    passive: true
                });
            }
            if (timers.has("hoverMarkFrame")) return;
            timers.requestFrame("hoverMarkFrame", () => {
                hoverMark.placeHVR();
            });
        },

        // Lets the hover mark glide between elements again once the pointer moves.
        releaseHVR: function (e: MouseEvent) {
            if (
                hoverMarkScrollPointer &&
                e.clientX === hoverMarkScrollPointer.x &&
                e.clientY === hoverMarkScrollPointer.y
            )
                return;
            hoverMarkScrollPointer = null;
            slices.dom.hoverMark?.classList.remove(CSS_CLASSES.scrolled);
            win.removeEventListener("mousemove", hoverMark.releaseHVR, true);
        }
    };

    return hoverMark;
}
