"use strict";

import { buildNodes, cfg } from "../common/app.ts";
import type { MediaCache, MediaElement, TimerRegistry, ViewerState } from "../types/viewer.ts";

export function createCaptionMethods(
    viewer: Pick<
        ViewerState,
        | "CAP"
        | "CAP_TIME"
        | "DBOX"
        | "DIV"
        | "TRG"
        | "CNT"
        | "IMG"
        | "VIDEOJS"
        | "PLAYER"
        | "palette"
        | "anim"
        | "galleryState"
        | "pileflicker"
        | "domParser"
    >,
    _win: Window,
    doc: Document,
    {
        cache,
        timers,
        create,
        popupRotation,
        show
    }: {
        cache: MediaCache;
        timers: TimerRegistry;
        create(): void;
        popupRotation(): number;
        show(msg?: string): void;
    }
) {
    const captionMethods = {
        createCAP: function () {
            if (viewer.CAP) return;
            const cap = doc.createElement("div") as MediaElement;
            viewer.CAP = cap;
            cap.id = "imagus-caption";
            buildNodes(cap, [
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
            viewer.CAP_TIME = cap.children[2] as HTMLElement;
            let el = cap.firstElementChild as HTMLElement | null;
            while (el) {
                el.IMGS_ = el.IMGS_c = true;
                el = el.nextElementSibling as HTMLElement | null;
            }
            cap.IMGS_ = cap.IMGS_c = true;
            create();
            const capStyle = cfg.hz.capStyle;
            viewer.palette.wh_fg = capStyle ? "rgb(100, 0, 0)" : "rgb(204, 238, 255)";
            viewer.palette.wh_fg_hd = capStyle ? "rgb(255, 0, 0)" : "rgb(120, 210, 255)";
            cap.style.cssText = `white-space: ${cfg.hz.capWrapByDef ? "pre-line" : "nowrap"};`;
            const pos: "bottom" | "top" = cfg.hz.capPos ? "bottom" : "top";
            const capShift = cfg.hz.capOver ? 0 : -18;
            const dboxPad = viewer.DBOX?.[pos[0] + "p"] ?? 0;
            const dboxBorder = viewer.DBOX?.[pos[0] + "bm"] ?? 0;
            cap.overhead = Math.max(capShift, Math.min(0, dboxPad + capShift));
            cap.style[pos] = cap.overhead + "px";
            cap.overhead = Math.max(0, -cap.overhead - dboxBorder);

            cap.classList.toggle("bottom", cfg.hz.capPos === 1);
            cap.classList.toggle("outside", !cfg.hz.capOver);
            cap.classList.toggle("light", cfg.hz.capStyle === 1);
            viewer.DIV?.appendChild(cap);
        },

        prepareCaption: function (trg: HTMLElement, caption?: unknown) {
            if (caption && typeof caption === "string") {
                let text = caption;
                if (text.includes("<")) {
                    text = text.replace(/<[^>]+>/g, "");
                }
                if (text.includes("&")) {
                    viewer.domParser = viewer.domParser || new DOMParser();
                    text =
                        viewer.domParser.parseFromString(text, "text/html").body.textContent || "";
                }
                trg.IMGS_caption = text.trim().replace(/[\n\r]+/g, " ");
            } else trg.IMGS_caption = "";
        },

        getCapHeight() {
            return viewer.CAP?.overhead &&
                !popupRotation() &&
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
            timers.setInterval("pile_flash", captionMethods.flick_caption, 150);
        },

        flick_caption: function () {
            const count = viewer.pileflicker ?? 0;
            viewer.pileflicker = count + 1;
            if (count >= (cfg.hz.capFlashCount ?? 0) * 2) {
                viewer.pileflicker = null;
                timers.clear("pile_flash");
                return;
            }
            const first = viewer.CAP?.firstChild as HTMLElement | null;
            if (!first) return;
            first.style.backgroundColor =
                first.style.backgroundColor === viewer.palette.pile_bg
                    ? "red"
                    : viewer.palette.pile_bg;
        },

        hideCaption: function ({ resetBadge = false, resetTime = false } = {}) {
            if (!viewer.CAP) return;
            viewer.CAP.style.display = "none";
            if (resetBadge && viewer.CAP.children?.[0]) {
                (viewer.CAP.children[0] as HTMLElement).style.display = "none";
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
            let captionState: number;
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
            captionMethods.hideCaption();
            captionMethods.updateCaption();
            show();
            return true;
        },

        updateCaption: function (event?: Event | null, _width?: number, height?: number) {
            const cap = viewer.CAP;
            if (!cap || cap.state === 0 || !viewer.TRG) return;

            if (event?.type === "timeupdate" || event?.type === "loadedmetadata") {
                // display video remaining time
                const player = viewer.PLAYER;
                if (player?.duration() && viewer.CAP_TIME) {
                    const remain = Math.max(
                        0,
                        Math.floor(player.duration() - player.currentTime())
                    );
                    if (
                        Number.isFinite(remain) &&
                        (player._remain !== remain || event.type === "loadedmetadata")
                    ) {
                        player._remain = remain;
                        const text = `[-${Math.floor(remain / 60)}:${("0" + (remain % 60)).slice(-2)}]`;
                        viewer.CAP_TIME.textContent = text;
                        viewer.CAP_TIME.style.display = "inline-block";
                    }
                }
                return;
            }

            const firstChild = cap.firstChild as HTMLElement | null;
            if (viewer.TRG?.IMGS_album && firstChild) {
                const album = cache.getAlbum(viewer.TRG.IMGS_album);
                if (firstChild.style.display === "none" && album && album[2]) {
                    firstChild.style.color = viewer.palette.pile_fg;
                    firstChild.style.backgroundColor = viewer.palette.pile_bg;
                    firstChild.style.display = "inline-block";
                    if (cfg.hz.capFlashCount) {
                        if (cfg.hz.capFlashCount > 5) cfg.hz.capFlashCount = 5;
                        timers.setTimeout(
                            "pile_flash",
                            captionMethods.flash_caption,
                            viewer.anim.maxDelay
                        );
                    }
                }
            }
            const whEl = cap.children[1] as HTMLElement | undefined;
            if (viewer.CNT && whEl) {
                if (cfg.hz.capWH || cap.state === 2) {
                    whEl.style.display = "inline-block";
                    whEl.style.color =
                        viewer.palette[viewer.TRG.IMGS_HD === false ? "wh_fg_hd" : "wh_fg"];
                    // a turned video's player takes the turned shape, but the caption gives the video's own size
                    const size = (viewer.TRG.IMGS_SVG && cache.getSvgSize(viewer.IMG?.src)) ||
                        (viewer.CNT === viewer.VIDEOJS && viewer.VIDEOJS?.videoSize) || [
                            viewer.CNT.naturalWidth,
                            viewer.CNT.naturalHeight
                        ];
                    whEl.textContent = size.join("×");
                    const scale = Math.round(
                        ((height || viewer.CNT.offsetHeight) / viewer.CNT.naturalHeight) * 100
                    );
                    if (scale !== 100 && Number.isFinite(scale) && viewer.galleryState < 2) {
                        whEl.textContent += ` (${scale}%)`;
                    }
                } else whEl.style.display = "none";
            }

            const textEl = cap.lastChild as HTMLElement | null;
            if (textEl) {
                if (cfg.hz.capText || cap.state === 2) {
                    textEl.textContent = viewer.TRG.IMGS_caption || "";
                    textEl.style.display = "inline";
                } else textEl.style.display = "none";
            }
            cap.style.display = popupRotation() ? "none" : "block";
        }
    };
    return captionMethods;
}
