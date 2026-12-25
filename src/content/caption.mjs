"use strict";

import { buildNodes, cfg } from "../common/app.mjs";

/**
 * @param {object} PVI
 * @param {Window} win
 * @param {Document} doc
 * @param {{ cache: ReturnType<import("./cache.mjs").createMediaCache>, timers: ReturnType<import("./timers.mjs").createTimerRegistry> }} deps
 */
export function createCaptionMethods(PVI, win, doc, { cache, timers }) {
    return {
        createCAP: function () {
            if (PVI.CAP) return;
            PVI.CAP = doc.createElement("div");
            PVI.CAP.id = "imagus-caption";
            buildNodes(PVI.CAP, [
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
            PVI.CAP_TIME = PVI.CAP.children[2];
            var e = PVI.CAP.firstElementChild;
            do {
                e.IMGS_ = e.IMGS_c = true;
            } while ((e = e.nextElementSibling));
            PVI.CAP.IMGS_ = PVI.CAP.IMGS_c = true;
            PVI.create();
            e = cfg.hz.capStyle;
            PVI.palette.wh_fg = e ? "rgb(100, 0, 0)" : "rgb(204, 238, 255)";
            PVI.palette.wh_fg_hd = e ? "rgb(255, 0, 0)" : "rgb(120, 210, 255)";
            PVI.CAP.style.cssText = `white-space: ${cfg.hz.capWrapByDef ? "pre-line" : "nowrap"};`;
            e = cfg.hz.capPos ? "bottom" : "top";
            const capShift = cfg.hz.capOver ? 0 : -18;
            PVI.CAP.overhead = Math.max(capShift, Math.min(0, PVI.DBOX[e[0] + "p"] + capShift));
            PVI.CAP.style[e] = PVI.CAP.overhead + "px";
            PVI.CAP.overhead = Math.max(0, -PVI.CAP.overhead - PVI.DBOX[e[0] + "bm"]);

            PVI.CAP.classList.toggle("bottom", cfg.hz.capPos === 1);
            PVI.CAP.classList.toggle("outside", !cfg.hz.capOver);
            PVI.CAP.classList.toggle("light", cfg.hz.capStyle === 1);
            PVI.DIV.appendChild(PVI.CAP);
        },

        prepareCaption: function (trg, caption) {
            if (caption && typeof caption === "string") {
                if (caption.includes("<")) {
                    caption = caption.replace(/<[^>]+>/g, "");
                }
                if (caption.includes("&")) {
                    PVI.domParser = PVI.domParser || new win.DOMParser();
                    caption =
                        PVI.domParser.parseFromString(caption, "text/html").body.textContent || "";
                }
                trg.IMGS_caption = caption.trim().replace(/[\n\r]+/g, " ");
            } else trg.IMGS_caption = "";
        },

        getCapHeight() {
            return PVI.CAP?.overhead &&
                !PVI.popupRotation() &&
                PVI.CAP.state !== 0 &&
                (PVI.CAP.state === 2 ||
                    (PVI.TRG?.IMGS_caption && cfg.hz.capText) ||
                    PVI.TRG?.IMGS_album ||
                    cfg.hz.capWH)
                ? PVI.CAP.overhead
                : 0;
        },

        flash_caption: function () {
            PVI.pileflicker = 0;
            timers.setInterval("pile_flash", PVI.flick_caption, 150);
        },

        flick_caption: function () {
            if (PVI.pileflicker++ >= cfg.hz.capFlashCount * 2) {
                PVI.pileflicker = null;
                timers.clear("pile_flash");
                return;
            }
            var s = PVI.CAP.firstChild.style;
            s.backgroundColor =
                s.backgroundColor === PVI.palette.pile_bg ? "red" : PVI.palette.pile_bg;
        },

        hideCaption: function ({ resetBadge = false, resetTime = false } = {}) {
            if (!PVI.CAP) return;
            PVI.CAP.style.display = "none";
            if (resetBadge && PVI.CAP.children?.[0]) {
                PVI.CAP.children[0].style.display = "none";
            }
            if (resetTime && PVI.CAP_TIME) {
                PVI.CAP_TIME.style.display = "none";
            }
        },

        toggleCaptionWrap: function () {
            if (PVI.CAP) {
                PVI.CAP.style.whiteSpace =
                    PVI.CAP.style.whiteSpace === "nowrap" ? "normal" : "nowrap";
            }
        },

        cycleCaptionState: function () {
            if (!PVI.CAP) return false;
            let captionState;
            switch (PVI.CAP.state) {
                case 0:
                    captionState = cfg.hz.capWH || cfg.hz.capText ? 1 : 2;
                    break;
                case 2:
                    captionState = 0;
                    break;
                default:
                    captionState = cfg.hz.capWH && cfg.hz.capText ? 0 : 2;
            }
            PVI.CAP.state = captionState;
            PVI.hideCaption();
            PVI.updateCaption();
            PVI.show();
            return true;
        },

        updateCaption: function (e, width, height) {
            var c = PVI.CAP,
                h;
            if (!c || c.state === 0 || !PVI.TRG) return;

            if (e?.type === "timeupdate" || e?.type === "loadedmetadata") {
                // display video remaining time
                if (PVI.PLAYER.duration()) {
                    let remain = Math.max(
                        0,
                        Math.floor(PVI.PLAYER.duration() - PVI.PLAYER.currentTime())
                    );
                    if (
                        Number.isFinite(remain) &&
                        (PVI.PLAYER._remain !== remain || e.type === "loadedmetadata")
                    ) {
                        PVI.PLAYER._remain = remain;
                        const text = `[-${Math.floor(remain / 60)}:${("0" + (remain % 60)).slice(-2)}]`;
                        PVI.CAP_TIME.textContent = text;
                        PVI.CAP_TIME.style.display = "inline-block";
                    }
                }
                return;
            }

            if (PVI.TRG?.IMGS_album)
                if (
                    c.firstChild.style.display === "none" &&
                    (h = cache.getAlbum(PVI.TRG.IMGS_album)) &&
                    h[2]
                ) {
                    h = c.firstChild.style;
                    h.color = PVI.palette.pile_fg;
                    h.backgroundColor = PVI.palette.pile_bg;
                    h.display = "inline-block";
                    if (cfg.hz.capFlashCount) {
                        if (cfg.hz.capFlashCount > 5) cfg.hz.capFlashCount = 5;
                        timers.setTimeout("pile_flash", PVI.flash_caption, PVI.anim.maxDelay);
                    }
                }
            if (PVI.CNT !== PVI.IFR) {
                h = c.children[1];
                if (cfg.hz.capWH || c.state === 2) {
                    h.style.display = "inline-block";
                    h.style.color = PVI.palette[PVI.TRG.IMGS_HD === false ? "wh_fg_hd" : "wh_fg"];
                    // a turned video's player takes the turned shape, but the caption gives the video's own size
                    const size = (PVI.TRG.IMGS_SVG && cache.getSvgSize(PVI.IMG.src)) ||
                        (PVI.CNT === PVI.VIDEOJS && PVI.VIDEOJS.videoSize) || [
                            PVI.CNT.naturalWidth,
                            PVI.CNT.naturalHeight
                        ];
                    h.textContent = size.join("×");
                    const scale = Math.round(
                        ((height || PVI.CNT.offsetHeight) / PVI.CNT.naturalHeight) * 100
                    );
                    if (scale !== 100 && Number.isFinite(scale) && PVI.galleryState < 2) {
                        h.textContent += ` (${scale}%)`;
                    }
                } else h.style.display = "none";
            }

            h = c.lastChild;
            if (cfg.hz.capText || c.state === 2) {
                h.textContent = PVI.TRG.IMGS_caption || "";
                h.style.display = "inline";
            } else h.style.display = "none";
            c.style.display = PVI.popupRotation() ? "none" : "block";
        }
    };
}
