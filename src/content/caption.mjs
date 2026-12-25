"use strict";

import { buildNodes, cfg } from "../common/app.mjs";

/**
 * @param {object} viewer
 * @param {Window} win
 * @param {Document} doc
 * @param {{ cache: ReturnType<import("./cache.mjs").createMediaCache>, timers: ReturnType<import("./timers.mjs").createTimerRegistry> }} deps
 */
export function createCaptionMethods(viewer, win, doc, { cache, timers }) {
    return {
        createCAP: function () {
            if (viewer.CAP) return;
            viewer.CAP = doc.createElement("div");
            viewer.CAP.id = "imagus-caption";
            buildNodes(viewer.CAP, [
                { tag: "b", attrs: { style: "display: none;" } },
                {
                    tag: "b",
                    attrs: { style: `display: ${cfg.hz.capWH ? "inline-block" : "none"}` }
                },
                { tag: "b", attrs: { class: "time", style: "display: none;" } },
                { tag: "b", attrs: { class: "side" } },
                {
                    tag: "span",
                    attrs: {
                        style:
                            "color: inherit; display: " + (cfg.hz.capText ? "inline-block" : "none")
                    }
                }
            ]);
            viewer.CAP_TIME = viewer.CAP.children[2];
            var e = viewer.CAP.firstElementChild;
            do {
                e.IMGS_ = e.IMGS_c = true;
            } while ((e = e.nextElementSibling));
            viewer.CAP.IMGS_ = viewer.CAP.IMGS_c = true;
            viewer.create();
            e = cfg.hz.capStyle;
            viewer.palette.wh_fg = e ? "rgb(100, 0, 0)" : "rgb(204, 238, 255)";
            viewer.palette.wh_fg_hd = e ? "rgb(255, 0, 0)" : "rgb(120, 210, 255)";
            viewer.CAP.style.cssText = `white-space: ${cfg.hz.capWrapByDef ? "pre-line" : "nowrap"};`;
            e = cfg.hz.capPos ? "bottom" : "top";
            const capShift = cfg.hz.capOver ? 0 : -18;
            viewer.CAP.overhead = Math.max(capShift, Math.min(0, viewer.DBOX[e[0] + "p"] + capShift));
            viewer.CAP.style[e] = viewer.CAP.overhead + "px";
            viewer.CAP.overhead = Math.max(0, -viewer.CAP.overhead - viewer.DBOX[e[0] + "bm"]);

            viewer.CAP.classList.toggle("bottom", cfg.hz.capPos === 1);
            viewer.CAP.classList.toggle("outside", !cfg.hz.capOver);
            viewer.CAP.classList.toggle("light", cfg.hz.capStyle === 1);
            viewer.DIV.appendChild(viewer.CAP);
        },

        prepareCaption: function (trg, caption) {
            if (caption && typeof caption === "string") {
                if (caption.includes("<")) {
                    caption = caption.replace(/<[^>]+>/g, "");
                }
                if (caption.includes("&")) {
                    viewer.domParser = viewer.domParser || new win.DOMParser();
                    caption =
                        viewer.domParser.parseFromString(caption, "text/html").body.textContent || "";
                }
                trg.IMGS_caption = caption.trim().replace(/[\n\r]+/g, " ");
            } else trg.IMGS_caption = "";
        },

        getCapHeight() {
            return viewer.CAP?.overhead &&
                !viewer.popupRotation() &&
                viewer.CAP.state !== 0 &&
                (viewer.CAP.state === 2 ||
                    (viewer.TRG?.IMGS_caption && cfg.hz.capText) ||
                    viewer.TRG?.IMGS_album ||
                    cfg.hz.capWH)
                ? viewer.CAP.overhead
                : 0;
        },

        flash_caption: function () {
            viewer.pileflicker = 0;
            timers.setInterval("pile_flash", viewer.flick_caption, 150);
        },

        flick_caption: function () {
            if (viewer.pileflicker++ >= cfg.hz.capFlashCount * 2) {
                viewer.pileflicker = null;
                timers.clear("pile_flash");
                return;
            }
            var s = viewer.CAP.firstChild.style;
            s.backgroundColor =
                s.backgroundColor === viewer.palette.pile_bg ? "red" : viewer.palette.pile_bg;
        },

        hideCaption: function ({ resetBadge = false, resetTime = false } = {}) {
            if (!viewer.CAP) return;
            viewer.CAP.style.display = "none";
            if (resetBadge && viewer.CAP.children?.[0]) {
                viewer.CAP.children[0].style.display = "none";
            }
            if (resetTime && viewer.CAP_TIME) {
                viewer.CAP_TIME.style.display = "none";
            }
        },

        toggleCaptionWrap: function () {
            if (viewer.CAP) {
                viewer.CAP.style.whiteSpace =
                    viewer.CAP.style.whiteSpace === "nowrap" ? "normal" : "nowrap";
            }
        },

        cycleCaptionState: function () {
            if (!viewer.CAP) return false;
            let captionState;
            switch (viewer.CAP.state) {
                case 0:
                    captionState = cfg.hz.capWH || cfg.hz.capText ? 1 : 2;
                    break;
                case 2:
                    captionState = 0;
                    break;
                default:
                    captionState = cfg.hz.capWH && cfg.hz.capText ? 0 : 2;
            }
            viewer.CAP.state = captionState;
            viewer.hideCaption();
            viewer.updateCaption();
            viewer.show();
            return true;
        },

        updateCaption: function (e, width, height) {
            var c = viewer.CAP,
                h;
            if (!c || c.state === 0 || !viewer.TRG) return;

            if (e?.type === "timeupdate" || e?.type === "loadedmetadata") {
                // display video remaining time
                if (viewer.PLAYER.duration()) {
                    let remain = Math.max(
                        0,
                        Math.floor(viewer.PLAYER.duration() - viewer.PLAYER.currentTime())
                    );
                    if (
                        Number.isFinite(remain) &&
                        (viewer.PLAYER._remain !== remain || e.type === "loadedmetadata")
                    ) {
                        viewer.PLAYER._remain = remain;
                        const text = `[-${Math.floor(remain / 60)}:${("0" + (remain % 60)).slice(-2)}]`;
                        viewer.CAP_TIME.textContent = text;
                        viewer.CAP_TIME.style.display = "inline-block";
                    }
                }
                return;
            }

            if (viewer.TRG?.IMGS_album)
                if (
                    c.firstChild.style.display === "none" &&
                    (h = cache.getAlbum(viewer.TRG.IMGS_album)) &&
                    h[2]
                ) {
                    h = c.firstChild.style;
                    h.color = viewer.palette.pile_fg;
                    h.backgroundColor = viewer.palette.pile_bg;
                    h.display = "inline-block";
                    if (cfg.hz.capFlashCount) {
                        if (cfg.hz.capFlashCount > 5) cfg.hz.capFlashCount = 5;
                        timers.setTimeout("pile_flash", viewer.flash_caption, viewer.anim.maxDelay);
                    }
                }
            if (viewer.CNT !== viewer.IFR) {
                h = c.children[1];
                if (cfg.hz.capWH || c.state === 2) {
                    h.style.display = "inline-block";
                    h.style.color = viewer.palette[viewer.TRG.IMGS_HD === false ? "wh_fg_hd" : "wh_fg"];
                    // a turned video's player takes the turned shape, but the caption gives the video's own size
                    const size = (viewer.TRG.IMGS_SVG && cache.getSvgSize(viewer.IMG.src)) ||
                        (viewer.CNT === viewer.VIDEOJS && viewer.VIDEOJS.videoSize) || [
                            viewer.CNT.naturalWidth,
                            viewer.CNT.naturalHeight
                        ];
                    h.textContent = size.join("×");
                    const scale = Math.round(
                        ((height || viewer.CNT.offsetHeight) / viewer.CNT.naturalHeight) * 100
                    );
                    if (scale !== 100 && Number.isFinite(scale) && viewer.galleryState < 2) {
                        h.textContent += ` (${scale}%)`;
                    }
                } else h.style.display = "none";
            }

            h = c.lastChild;
            if (cfg.hz.capText || c.state === 2) {
                h.textContent = viewer.TRG.IMGS_caption || "";
                h.style.display = "inline";
            } else h.style.display = "none";
            c.style.display = viewer.popupRotation() ? "none" : "block";
        }
    };
}
