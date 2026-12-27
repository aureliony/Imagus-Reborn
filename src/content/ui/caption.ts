"use strict";

import { buildNodes, cfg } from "../../common/app.ts";
import { parseExtensionTags } from "../extension/extension-tags.ts";
import { targetMeta } from "../resolver/rule-host.ts";
import type {
    DomRefs,
    HoverState,
    MediaCache,
    MediaElement,
    MediaPlaybackState,
    PopupState,
    TimerRegistry
} from "../../types/viewer.ts";

export function createCaptionMethods(
    slices: {
        dom: Pick<DomRefs, "CAP" | "CAP_TIME" | "CNT" | "DIV" | "IMG" | "VIDEOJS">;
        hover: Pick<HoverState, "TRG" | "domParser" | "pileflicker">;
        media: Pick<MediaPlaybackState, "PLAYER">;
        popup: Pick<PopupState, "DBOX" | "anim" | "galleryState" | "palette">;
    },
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
            if (slices.dom.CAP) return;
            const cap = doc.createElement("div") as MediaElement;
            slices.dom.CAP = cap;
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
            slices.dom.CAP_TIME = cap.children[2] as HTMLElement;
            let el = cap.firstElementChild as HTMLElement | null;
            while (el) {
                targetMeta.markPopupNode(el);
                targetMeta.setCandidates(el, true);
                el = el.nextElementSibling as HTMLElement | null;
            }
            targetMeta.markPopupNode(cap);
            targetMeta.setCandidates(cap, true);
            create();
            const capStyle = cfg.hz.capStyle;
            slices.popup.palette.wh_fg = capStyle ? "rgb(100, 0, 0)" : "rgb(204, 238, 255)";
            slices.popup.palette.wh_fg_hd = capStyle ? "rgb(255, 0, 0)" : "rgb(120, 210, 255)";
            cap.style.cssText = `white-space: ${cfg.hz.capWrapByDef ? "pre-line" : "nowrap"};`;
            const pos: "bottom" | "top" = cfg.hz.capPos ? "bottom" : "top";
            const capShift = cfg.hz.capOver ? 0 : -18;
            const dboxPad = slices.popup.DBOX?.[pos[0] + "p"] ?? 0;
            const dboxBorder = slices.popup.DBOX?.[pos[0] + "bm"] ?? 0;
            cap.overhead = Math.max(capShift, Math.min(0, dboxPad + capShift));
            cap.style[pos] = cap.overhead + "px";
            cap.overhead = Math.max(0, -cap.overhead - dboxBorder);

            cap.classList.toggle("bottom", cfg.hz.capPos === 1);
            cap.classList.toggle("outside", !cfg.hz.capOver);
            cap.classList.toggle("light", cfg.hz.capStyle === 1);
            slices.dom.DIV?.appendChild(cap);
        },

        prepareCaption: function (trg: HTMLElement, caption?: unknown) {
            if (caption && typeof caption === "string") {
                const parsed = parseExtensionTags(caption);
                let text: string;
                if (parsed) {
                    targetMeta.setExtensionMeta(trg, parsed);
                    text = parsed.caption;
                } else {
                    targetMeta.setExtensionMeta(trg, undefined);
                    text = caption;
                }
                if (text.includes("<")) {
                    text = text.replace(/<[^>]+>/g, "");
                }
                if (text.includes("&")) {
                    slices.hover.domParser = slices.hover.domParser || new DOMParser();
                    text =
                        slices.hover.domParser.parseFromString(text, "text/html").body
                            .textContent || "";
                }
                targetMeta.setCaption(trg, text.trim().replace(/[\n\r]+/g, " "));
            } else {
                targetMeta.setExtensionMeta(trg, undefined);
                targetMeta.setCaption(trg, "");
            }
        },

        getCapHeight() {
            return slices.dom.CAP?.overhead &&
                !popupRotation() &&
                slices.dom.CAP.state !== 0 &&
                (slices.dom.CAP.state === 2 ||
                    (targetMeta.getCaption(slices.hover.TRG) && cfg.hz.capText) ||
                    targetMeta.getAlbumId(slices.hover.TRG) ||
                    cfg.hz.capWH)
                ? slices.dom.CAP.overhead
                : 0;
        },

        flash_caption: function () {
            slices.hover.pileflicker = 0;
            timers.setInterval("pile_flash", captionMethods.flick_caption, 150);
        },

        flick_caption: function () {
            const count = slices.hover.pileflicker ?? 0;
            slices.hover.pileflicker = count + 1;
            if (count >= (cfg.hz.capFlashCount ?? 0) * 2) {
                slices.hover.pileflicker = null;
                timers.clear("pile_flash");
                return;
            }
            const first = slices.dom.CAP?.firstChild as HTMLElement | null;
            if (!first) return;
            first.style.backgroundColor =
                first.style.backgroundColor === slices.popup.palette.pile_bg
                    ? "red"
                    : slices.popup.palette.pile_bg;
        },

        hideCaption: function ({ resetBadge = false, resetTime = false } = {}) {
            if (!slices.dom.CAP) return;
            slices.dom.CAP.style.display = "none";
            if (resetBadge && slices.dom.CAP.children?.[0]) {
                (slices.dom.CAP.children[0] as HTMLElement).style.display = "none";
            }
            if (resetTime && slices.dom.CAP_TIME) {
                slices.dom.CAP_TIME.style.display = "none";
            }
        },

        toggleCaptionWrap: function () {
            if (slices.dom.CAP) {
                slices.dom.CAP.style.whiteSpace =
                    slices.dom.CAP.style.whiteSpace === "nowrap" ? "normal" : "nowrap";
            }
        },

        cycleCaptionState: function () {
            if (!slices.dom.CAP) return false;
            let captionState: number;
            switch (slices.dom.CAP.state) {
                case 0:
                    captionState = cfg.hz.capWH || cfg.hz.capText ? 1 : 2;
                    break;
                case 2:
                    captionState = 0;
                    break;
                default:
                    captionState = cfg.hz.capWH && cfg.hz.capText ? 0 : 2;
            }
            slices.dom.CAP.state = captionState;
            captionMethods.hideCaption();
            captionMethods.updateCaption();
            show();
            return true;
        },

        updateCaption: function (event?: Event | null, _width?: number, height?: number) {
            const cap = slices.dom.CAP;
            if (!cap || cap.state === 0 || !slices.hover.TRG) return;

            if (event?.type === "timeupdate" || event?.type === "loadedmetadata") {
                // display video remaining time
                const player = slices.media.PLAYER;
                if (player?.duration() && slices.dom.CAP_TIME) {
                    const remain = Math.max(
                        0,
                        Math.floor(player.duration() - player.currentTime())
                    );
                    if (
                        Number.isFinite(remain) &&
                        (player._remain !== remain || event.type === "loadedmetadata")
                    ) {
                        player._remain = remain;
                        const text = `[-${Math.floor(remain / 60)}:${String(remain % 60).padStart(2, "0")}]`;
                        slices.dom.CAP_TIME.textContent = text;
                        slices.dom.CAP_TIME.style.display = "inline-block";
                    }
                }
                return;
            }

            const firstChild = cap.firstChild as HTMLElement | null;
            const albumId = targetMeta.getAlbumId(slices.hover.TRG);
            if (albumId && firstChild) {
                const album = cache.getAlbum(albumId);
                if (firstChild.style.display === "none" && album && album[2]) {
                    firstChild.style.color = slices.popup.palette.pile_fg;
                    firstChild.style.backgroundColor = slices.popup.palette.pile_bg;
                    firstChild.style.display = "inline-block";
                    if (cfg.hz.capFlashCount) {
                        if (cfg.hz.capFlashCount > 5) cfg.hz.capFlashCount = 5;
                        timers.setTimeout(
                            "pile_flash",
                            captionMethods.flash_caption,
                            slices.popup.anim.maxDelay
                        );
                    }
                }
            }
            const whEl = cap.children[1] as HTMLElement | undefined;
            if (slices.dom.CNT && whEl) {
                if (cfg.hz.capWH || cap.state === 2) {
                    whEl.style.display = "inline-block";
                    whEl.style.color =
                        slices.popup.palette[
                            targetMeta.isHd(slices.hover.TRG) === false ? "wh_fg_hd" : "wh_fg"
                        ];
                    // a turned video's player takes the turned shape, but the caption gives the video's own size
                    const size = (slices.dom.CNT === slices.dom.VIDEOJS &&
                        slices.dom.VIDEOJS?.videoSize) || [
                        slices.dom.CNT.naturalWidth,
                        slices.dom.CNT.naturalHeight
                    ];
                    whEl.textContent = size.join("×");
                    const scale = Math.round(
                        ((height || slices.dom.CNT.offsetHeight) / slices.dom.CNT.naturalHeight) *
                            100
                    );
                    if (scale !== 100 && Number.isFinite(scale) && slices.popup.galleryState < 2) {
                        whEl.textContent += ` (${scale}%)`;
                    }
                } else whEl.style.display = "none";
            }

            const textEl = cap.lastChild as HTMLElement | null;
            if (textEl) {
                if (cfg.hz.capText || cap.state === 2) {
                    textEl.textContent = targetMeta.getCaption(slices.hover.TRG) || "";
                    textEl.style.display = "inline";
                } else textEl.style.display = "none";
            }
            cap.style.display = popupRotation() ? "none" : "block";
        }
    };
    return captionMethods;
}
