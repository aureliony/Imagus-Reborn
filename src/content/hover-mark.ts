"use strict";

import { cfg } from "../common/app.ts";
import type { DomRefs, HoverState, PopupState, TimerRegistry } from "../types/viewer.ts";

/**
 * Manages the styled hover outline/overlay that tracks the hovered element
 * during page or container scrolls.
 */
export function createHoverMarkMethods(
    slices: {
        dom: Pick<DomRefs, "HVR" | "ROOT">;
        hover: Pick<HoverState, "TRG">;
        popup: Pick<PopupState, "x" | "y">;
    },
    win: Window,
    { timers, create }: { timers: TimerRegistry; create(): void }
) {
    // the pending frame that moves the hover mark along with a scroll, and where the pointer was
    // when the page began moving under it
    let hoverMarkFrame: number | null = null;
    let hoverMarkScrollPointer: { x: number; y: number } | null = null;

    const hoverMark = {
        showHVR: function (visible = true, target?: Node | null) {
            create();
            if (!slices.dom.HVR) return;
            timers.clear("hvr_hide");
            if (!visible) {
                if (
                    slices.dom.HVR?.style.opacity !== "0" &&
                    (!target ||
                        !slices.hover.TRG ||
                        target === slices.hover.TRG ||
                        slices.dom.ROOT?.contains(target))
                ) {
                    timers.setTimeout(
                        "hvr_hide",
                        () => {
                            if (slices.dom.HVR) slices.dom.HVR.style.opacity = "0";
                        },
                        0
                    );
                }
                return;
            }
            if (
                !slices.hover.TRG ||
                !slices.hover.TRG.isConnected ||
                (cfg.hz.markOnHovered !== "styled" && cfg.hz.markOnHovered !== "both")
            )
                return;
            slices.dom.HVR.TRG = slices.hover.TRG;
            hoverMark.placeHVR();
            const style = win.getComputedStyle(slices.hover.TRG);
            slices.dom.HVR.style.borderTopLeftRadius =
                (parseInt(style.borderTopLeftRadius, 10) || 2) + "px";
            slices.dom.HVR.style.borderTopRightRadius =
                (parseInt(style.borderTopRightRadius, 10) || 2) + "px";
            slices.dom.HVR.style.borderBottomLeftRadius =
                (parseInt(style.borderBottomLeftRadius, 10) || 2) + "px";
            slices.dom.HVR.style.borderBottomRightRadius =
                (parseInt(style.borderBottomRightRadius, 10) || 2) + "px";
            slices.dom.HVR.style.display = "block";
            slices.dom.HVR.style.opacity = "1";
            // scroll events don't bubble, so capturing them catches scrolling containers, too
            win.addEventListener("scroll", hoverMark.followHVR, { capture: true, passive: true });
        },

        // Sizes and places the hover mark over its element, unless the page has removed it.
        placeHVR: function () {
            const hvr = slices.dom.HVR;
            if (!hvr?.TRG?.isConnected) return;
            const rect = hvr.TRG.getBoundingClientRect();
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
                !slices.dom.HVR ||
                (slices.dom.HVR.style.opacity === "0" &&
                    win.getComputedStyle(slices.dom.HVR).opacity === "0")
            ) {
                win.removeEventListener("scroll", hoverMark.followHVR, true);
                return;
            }
            if (!hoverMarkScrollPointer) {
                hoverMarkScrollPointer = { x: slices.popup.x, y: slices.popup.y };
                slices.dom.HVR.classList.add("scrolled");
                win.addEventListener("mousemove", hoverMark.releaseHVR, {
                    capture: true,
                    passive: true
                });
            }
            if (hoverMarkFrame) return;
            hoverMarkFrame = win.requestAnimationFrame(function () {
                hoverMarkFrame = null;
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
            slices.dom.HVR?.classList.remove("scrolled");
            win.removeEventListener("mousemove", hoverMark.releaseHVR, true);
        }
    };

    return hoverMark;
}
