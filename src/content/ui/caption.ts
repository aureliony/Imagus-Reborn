"use strict";

import { buildNodes, cfg } from "../../common/app.ts";
import { parseExtensionTags } from "../extension/extension-tags.ts";
import type { ParsedExtensionCaption } from "../extension/extension-tags.ts";
import { ensureTargetState, getLegacy, getTargetState, setLegacy } from "../resolver/rule-host.ts";
import type {
    DomRefs,
    HoverState,
    MediaCache,
    MediaPlaybackState,
    PopupState,
    TimerRegistry
} from "../../types/viewer.ts";

export function createCaptionMethods(
    slices: {
        dom: Pick<DomRefs, "caption" | "captionTime" | "media" | "popup" | "image" | "videojs">;
        hover: Pick<HoverState, "target" | "domParser" | "pileFlickerTimer">;
        media: Pick<MediaPlaybackState, "player">;
        popup: Pick<PopupState, "boxMetrics" | "anim" | "galleryState" | "palette">;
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
            if (slices.dom.caption) return;
            const cap = doc.createElement("div") as NonNullable<DomRefs["caption"]>;
            slices.dom.caption = cap;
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
            slices.dom.captionTime = cap.children[2] as HTMLElement;
            let el = cap.firstElementChild as HTMLElement | null;
            while (el) {
                ensureTargetState(el).isPopup = true;
                setLegacy(el, "candidates", true);
                el = el.nextElementSibling as HTMLElement | null;
            }
            ensureTargetState(cap).isPopup = true;
            setLegacy(cap, "candidates", true);
            create();
            const capStyle = cfg.hz.capStyle;
            slices.popup.palette.wh_fg = capStyle ? "rgb(100, 0, 0)" : "rgb(204, 238, 255)";
            slices.popup.palette.wh_fg_hd = capStyle ? "rgb(255, 0, 0)" : "rgb(120, 210, 255)";
            cap.style.cssText = `white-space: ${cfg.hz.capWrapByDef ? "pre-line" : "nowrap"};`;
            const pos: "bottom" | "top" = cfg.hz.capPos ? "bottom" : "top";
            const capShift = cfg.hz.capOver ? 0 : -18;
            const dboxPad =
                (pos === "top"
                    ? slices.popup.boxMetrics?.paddingTop
                    : slices.popup.boxMetrics?.paddingBottom) ?? 0;
            const dboxBorder =
                (pos === "top"
                    ? slices.popup.boxMetrics?.topInset
                    : slices.popup.boxMetrics?.bottomInset) ?? 0;
            cap.overhead = Math.max(capShift, Math.min(0, dboxPad + capShift));
            cap.style[pos] = cap.overhead + "px";
            cap.overhead = Math.max(0, -cap.overhead - dboxBorder);

            cap.classList.toggle("bottom", cfg.hz.capPos === 1);
            cap.classList.toggle("outside", !cfg.hz.capOver);
            cap.classList.toggle("light", cfg.hz.capStyle === 1);
            slices.dom.popup?.appendChild(cap);
        },

        prepareCaption: function (
            trg: HTMLElement,
            caption?: unknown,
            parsedExt?: ParsedExtensionCaption | null
        ) {
            if (caption && typeof caption === "string") {
                const parsed = parsedExt !== undefined ? parsedExt : parseExtensionTags(caption);
                let text: string;
                if (parsed) {
                    ensureTargetState(trg).extensionMeta = parsed;
                    text = parsed.caption;
                } else {
                    ensureTargetState(trg).extensionMeta = undefined;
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
                setLegacy(trg, "caption", text.trim().replace(/[\n\r]+/g, " "));
            } else {
                ensureTargetState(trg).extensionMeta = undefined;
                setLegacy(trg, "caption", "");
            }
        },

        getCapHeight() {
            return slices.dom.caption?.overhead &&
                !popupRotation() &&
                slices.dom.caption.state !== 0 &&
                (slices.dom.caption.state === 2 ||
                    (getLegacy(slices.hover.target, "caption") && cfg.hz.capText) ||
                    getLegacy(slices.hover.target, "albumId") ||
                    cfg.hz.capWH)
                ? slices.dom.caption.overhead
                : 0;
        },

        flash_caption: function () {
            slices.hover.pileFlickerTimer = 0;
            timers.setInterval("pile_flash", captionMethods.flick_caption, 150);
        },

        flick_caption: function () {
            const count = slices.hover.pileFlickerTimer ?? 0;
            slices.hover.pileFlickerTimer = count + 1;
            if (count >= (cfg.hz.capFlashCount ?? 0) * 2) {
                slices.hover.pileFlickerTimer = null;
                timers.clear("pile_flash");
                return;
            }
            const first = slices.dom.caption?.firstChild as HTMLElement | null;
            if (!first) return;
            first.style.backgroundColor =
                first.style.backgroundColor === slices.popup.palette.pile_bg
                    ? "red"
                    : slices.popup.palette.pile_bg;
        },

        hideCaption: function ({ resetBadge = false, resetTime = false } = {}) {
            if (!slices.dom.caption) return;
            slices.dom.caption.style.display = "none";
            if (resetBadge && slices.dom.caption.children?.[0]) {
                (slices.dom.caption.children[0] as HTMLElement).style.display = "none";
            }
            if (resetTime && slices.dom.captionTime) {
                slices.dom.captionTime.style.display = "none";
            }
        },

        toggleCaptionWrap: function () {
            if (slices.dom.caption) {
                slices.dom.caption.style.whiteSpace =
                    slices.dom.caption.style.whiteSpace === "nowrap" ? "normal" : "nowrap";
            }
        },

        cycleCaptionState: function () {
            if (!slices.dom.caption) return false;
            let captionState: number;
            switch (slices.dom.caption.state) {
                case 0:
                    captionState = cfg.hz.capWH || cfg.hz.capText ? 1 : 2;
                    break;
                case 2:
                    captionState = 0;
                    break;
                default:
                    captionState = cfg.hz.capWH && cfg.hz.capText ? 0 : 2;
            }
            slices.dom.caption.state = captionState;
            captionMethods.hideCaption();
            captionMethods.updateCaption();
            show();
            return true;
        },

        updateCaptionTime: function (eventType: string) {
            const player = slices.media.player;
            if (!player?.duration() || !slices.dom.captionTime) return;
            const remain = Math.max(0, Math.floor(player.duration() - player.currentTime()));
            if (
                Number.isFinite(remain) &&
                (player._remain !== remain || eventType === "loadedmetadata")
            ) {
                player._remain = remain;
                const text = `[-${Math.floor(remain / 60)}:${String(remain % 60).padStart(2, "0")}]`;
                slices.dom.captionTime.textContent = text;
                slices.dom.captionTime.style.display = "inline-block";
            }
        },

        updateCaption: function (event?: Event | null, _width?: number, height?: number) {
            const cap = slices.dom.caption;
            if (!cap || cap.state === 0 || !slices.hover.target) return;

            if (event?.type === "timeupdate" || event?.type === "loadedmetadata") {
                captionMethods.updateCaptionTime(event.type);
                return;
            }

            const firstChild = cap.firstChild as HTMLElement | null;
            const albumId = getLegacy(slices.hover.target, "albumId");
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
            if (slices.dom.media && whEl) {
                if (cfg.hz.capWH || cap.state === 2) {
                    whEl.style.display = "inline-block";
                    whEl.style.color =
                        slices.popup.palette[
                            getTargetState(slices.hover.target)?.isHd === false
                                ? "wh_fg_hd"
                                : "wh_fg"
                        ];
                    // a turned video's player takes the turned shape, but the caption gives the video's own size
                    const size = (slices.dom.media === slices.dom.videojs &&
                        slices.dom.videojs?.videoSize) || [
                        slices.dom.media.naturalWidth,
                        slices.dom.media.naturalHeight
                    ];
                    whEl.textContent = size.join("×");
                    const scale = Math.round(
                        ((height || slices.dom.media.offsetHeight) /
                            slices.dom.media.naturalHeight) *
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
                    textEl.textContent = getLegacy(slices.hover.target, "caption") || "";
                    textEl.style.display = "inline";
                } else textEl.style.display = "none";
            }
            cap.style.display = popupRotation() ? "none" : "block";
        }
    };
    return captionMethods;
}
