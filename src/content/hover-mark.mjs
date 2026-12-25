"use strict";

import { cfg } from "../common/app.mjs";

/**
 * Manages the styled hover outline/overlay that tracks the hovered element
 * during page or container scrolls.
 */
export function createHoverMarkMethods(viewer, win, { timers }) {
    // the pending frame that moves the hover mark along with a scroll, and where the pointer was
    // when the page began moving under it
    let hoverMarkFrame = null;
    let hoverMarkScrollPointer = null;

    const hoverMark = {
        showHVR: function (visible = true, target) {
            viewer.create();
            if (!viewer.HVR) return;
            timers.clear("hvr_hide");
            if (!visible) {
                if (
                    viewer.HVR?.style.opacity !== "0" &&
                    (!target ||
                        !viewer.TRG ||
                        target === viewer.TRG ||
                        viewer.ROOT.contains(target))
                ) {
                    timers.setTimeout(
                        "hvr_hide",
                        () => {
                            viewer.HVR.style.opacity = "0";
                        },
                        0
                    );
                }
                return;
            }
            if (
                !viewer.TRG ||
                !viewer.TRG.isConnected ||
                (cfg.hz.markOnHovered !== "styled" && cfg.hz.markOnHovered !== "both")
            )
                return;
            viewer.HVR.TRG = viewer.TRG;
            hoverMark.placeHVR();
            const style = win.getComputedStyle(viewer.TRG);
            viewer.HVR.style.borderTopLeftRadius =
                (parseInt(style.borderTopLeftRadius, 10) || 2) + "px";
            viewer.HVR.style.borderTopRightRadius =
                (parseInt(style.borderTopRightRadius, 10) || 2) + "px";
            viewer.HVR.style.borderBottomLeftRadius =
                (parseInt(style.borderBottomLeftRadius, 10) || 2) + "px";
            viewer.HVR.style.borderBottomRightRadius =
                (parseInt(style.borderBottomRightRadius, 10) || 2) + "px";
            viewer.HVR.style.display = "block";
            viewer.HVR.style.opacity = "1";
            // scroll events don't bubble, so capturing them catches scrolling containers, too
            win.addEventListener("scroll", hoverMark.followHVR, { capture: true, passive: true });
        },

        // Sizes and places the hover mark over its element, unless the page has removed it.
        placeHVR: function () {
            if (!viewer.HVR.TRG?.isConnected) return;
            const rect = viewer.HVR.TRG.getBoundingClientRect();
            viewer.HVR.style.width = rect.width + "px";
            viewer.HVR.style.height = rect.height + "px";
            viewer.HVR.style.left = rect.x + "px";
            viewer.HVR.style.top = rect.y + "px";
        },

        // Keeps the hover mark on its element while the page, or a container in it, scrolls.  Until
        // the pointer moves again, the mark jumps instead of gliding, so it neither trails its element
        // nor slides in from far away when the scroll brings another element under the pointer.
        followHVR: function () {
            // a hidden mark that has finished fading out has nothing left to follow
            if (
                !viewer.HVR ||
                (viewer.HVR.style.opacity === "0" &&
                    win.getComputedStyle(viewer.HVR).opacity === "0")
            ) {
                win.removeEventListener("scroll", hoverMark.followHVR, true);
                return;
            }
            if (!hoverMarkScrollPointer) {
                hoverMarkScrollPointer = { x: viewer.x, y: viewer.y };
                viewer.HVR.classList.add("scrolled");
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
        releaseHVR: function (e) {
            if (e.clientX === hoverMarkScrollPointer.x && e.clientY === hoverMarkScrollPointer.y)
                return;
            hoverMarkScrollPointer = null;
            viewer.HVR?.classList.remove("scrolled");
            win.removeEventListener("mousemove", hoverMark.releaseHVR, true);
        }
    };

    return hoverMark;
}
