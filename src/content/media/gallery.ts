"use strict";

import { buildNodes, cfg } from "../../common/app.ts";
import { resolveExtensionEntry } from "../extension/extension-tags.ts";
import type { ParsedExtensionCaption } from "../extension/extension-tags.ts";
import { ensureTargetState, getLegacy, getTargetState, setLegacy } from "../resolver/rule-host.ts";
import { isVideoUrl } from "./video.ts";
import type {
    AlbumEntry,
    DomRefs,
    HoverState,
    MediaCache,
    MediaPlaybackState,
    PopupState,
    TimerRegistry
} from "../../types/viewer.ts";

export function createGalleryMethods(
    slices: {
        dom: Pick<DomRefs, "caption" | "popup" | "gallery" | "image">;
        hover: Pick<HoverState, "target">;
        media: Pick<MediaPlaybackState, "player">;
        popup: Pick<PopupState, "fullZoomMode" | "galleryState" | "state">;
    },
    {
        cache,
        timers,
        resetNode,
        hideCaption,
        prepareCaption,
        set,
        _preload,
        fzEnable,
        httpPrepend,
        show
    }: {
        cache: MediaCache;
        timers: TimerRegistry;
        resetNode(node: HTMLElement | null, keepAlbum?: boolean): void;
        hideCaption(opts?: { resetBadge?: boolean; resetTime?: boolean }): void;
        prepareCaption(
            trg: HTMLElement,
            caption?: string,
            parsedExt?: ParsedExtensionCaption | null
        ): void;
        set(src: unknown): void;
        _preload(src: unknown): void;
        fzEnable(): void;
        httpPrepend(url: string): string;
        show(msg: string): void;
    }
) {
    const galleryMethods = {
        album: function (idx: string | number | boolean, manual?: boolean) {
            let stateVal: number;
            let index: number;
            const albumId = getLegacy(slices.hover.target, "albumId");
            if (!slices.hover.target || !albumId) return;
            const album = cache.getAlbum(albumId);
            if (!album || album.length < 2) return;
            if (
                slices.popup.fullZoomMode === "off" &&
                timers.has("no_anim_in_album") &&
                slices.dom.popup
            ) {
                timers.clear("no_anim_in_album");
                slices.dom.popup.style.transition = "all 0s";
            }
            let targetIdx: number;
            switch (typeof idx) {
                case "boolean":
                    targetIdx = idx ? 1 : album.length - 1;
                    break;
                case "number":
                    targetIdx = album[0] + (idx || 0);
                    break;
                default:
                    if (/^[+-]?\d+$/.test(idx)) {
                        index = parseInt(idx, 10);
                        targetIdx =
                            idx[0] === "+" || idx[0] === "-" ? album[0] + index : index || 1;
                    } else {
                        const pattern = idx.trim();
                        if (!pattern) return;
                        let regex: RegExp;
                        try {
                            regex = RegExp(pattern, "i");
                        } catch {
                            return;
                        }
                        stateVal = album[0];
                        index = stateVal + 1;
                        let found = -1;
                        for (
                            index = index < album.length ? index : 1;
                            index !== stateVal;
                            ++index < album.length ? 0 : (index = 1)
                        ) {
                            const entry = album[index] as AlbumEntry;
                            if (entry[1] && regex.test(entry[1])) {
                                found = index;
                                break;
                            }
                        }
                        if (found === -1) return;
                        targetIdx = found;
                    }
            }
            if (cfg.hz.pileCycle) {
                stateVal = album.length - 1;
                targetIdx = targetIdx % stateVal || stateVal;
                targetIdx = targetIdx < 0 ? stateVal + targetIdx : targetIdx;
            } else targetIdx = Math.max(1, Math.min(targetIdx, album.length - 1));
            stateVal = album[0];
            if (stateVal === targetIdx && manual && slices.popup.state > 3) return;
            album[0] = targetIdx;
            const entry = album[targetIdx] as AlbumEntry;
            const resolvedExt = resolveExtensionEntry(entry, window.innerHeight);
            const current = resolvedExt?.entry ?? entry;

            galleryMethods.gallery(1);
            resetNode(slices.hover.target, true);
            hideCaption({ resetTime: true });
            if (slices.dom.caption?.firstChild) {
                slices.dom.caption.firstChild.textContent = targetIdx + " / " + (album.length - 1);
            }
            prepareCaption(slices.hover.target, entry[1], resolvedExt?.ext ?? null);
            set(current[0]);

            stateVal =
                (stateVal <= targetIdx && !(stateVal === 1 && targetIdx === album.length - 1)) ||
                (stateVal === album.length - 1 && targetIdx === 1)
                    ? 1
                    : -1;
            index = 0;
            const until = (cfg.hz.preload ?? 0) < 3 ? 1 : 3;
            while (index++ <= until) {
                const next = album[targetIdx + index * stateVal] as AlbumEntry | undefined;
                if (!next || targetIdx + index * stateVal < 1) return;
                _preload(next[0]);
            }
        },

        gallery: function (state?: number) {
            const album = cache.getAlbum(getLegacy(slices.hover.target, "albumId"));
            if (!album || album.length < 2 || !slices.dom.gallery || !slices.dom.popup) return;
            const glr = slices.dom.gallery;

            slices.popup.galleryState = state ?? (slices.popup.galleryState === 2 ? 1 : 2);

            glr.style.display = slices.popup.galleryState === 2 ? "" : "none";

            if (slices.popup.galleryState === 0) {
                glr.scrollTop = 0;
                glr.textContent = "";
            } else if (slices.popup.galleryState === 1) {
                if (state === undefined) {
                    galleryMethods.album(0);
                }
            } else {
                fzEnable();
                slices.media.player?.pause();
                resetNode(slices.hover.target, true);

                if (!glr.childElementCount) {
                    const nodes = [];
                    for (let index = 1; index < album.length; index++) {
                        const entry = album[index] as AlbumEntry | undefined;
                        if (!entry) continue;
                        const resolvedExt = resolveExtensionEntry(entry, window.innerHeight);
                        const resolvedEntry = resolvedExt?.entry ?? entry;
                        let src = resolvedEntry[0];
                        const preview = entry[2];
                        if (Array.isArray(src)) src = src[0];
                        if (!src && !preview) continue;
                        if (src && src[0] === "#") src = httpPrepend(src.slice(1));
                        const video =
                            Boolean(src && isVideoUrl(src)) ||
                            Boolean(resolvedExt?.ext?.tags.some((tag) => tag.type === "videojs"));

                        nodes.push({
                            tag: "div",
                            attrs: { class: video ? "vid" : "" },
                            nodes: [
                                {
                                    tag: video && !preview ? "video" : "img",
                                    attrs: {
                                        loading: "lazy",
                                        preload: "metadata",
                                        "data-idx": index,
                                        src: preview || src
                                    }
                                }
                            ]
                        });
                    }
                    buildNodes(glr, nodes);
                    timers.setTimeout(
                        "galleryScroll",
                        () => {
                            glr.scrollTop = 0;
                        },
                        100
                    );
                } else if (state === undefined) {
                    timers.setTimeout(
                        "galleryScroll",
                        () =>
                            glr.querySelector(`[data-idx="${album[0]}"]`)?.scrollIntoView({
                                block: "center"
                            }),
                        100
                    );
                }

                // calculate gallery dimensions
                const gridSize = cfg.hz.galleryGridSize ?? 150;
                const cellSize = gridSize + 8;
                const ratio = window.innerWidth / window.innerHeight;
                const cols = Math.max(
                    1,
                    Math.floor(Math.ceil(Math.sqrt(album.length)) * Math.sqrt(ratio))
                );
                const rows = Math.max(2, Math.ceil(album.length / cols));
                slices.dom.popup.style.setProperty("--gallery-grid-size", `${gridSize}px`);
                glr._height = Math.floor(Math.min(rows * cellSize, window.innerHeight / 1.2)) + 16;
                glr._width = Math.floor(Math.min(cols * cellSize, window.innerWidth / 1.2)) + 16;
                set(
                    `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="${glr._width}" height="${glr._height}"></svg>`
                );
            }
        },

        galleryClick: function (ev: Event) {
            ev.preventDefault();
            const target = ev.target;
            if (!(target instanceof HTMLElement)) return;
            if (target.localName !== "img" && target.localName !== "video") {
                return;
            }
            const idx = target.dataset.idx;
            galleryMethods.album("" + idx);
        },

        hiResToggle: function (event?: KeyboardEvent) {
            const hdToggle = getTargetState(slices.hover.target)?.hdToggleSources;
            if (slices.hover.target && hdToggle) {
                hideCaption();
                ensureTargetState(slices.hover.target).isHd = !getTargetState(slices.hover.target)
                    ?.isHd;
                const stack =
                    getLegacy(slices.hover.target, "candidates") ||
                    getLegacy(slices.hover.target, "remaining");
                setLegacy(slices.hover.target, "candidates", undefined);
                set(hdToggle);
                ensureTargetState(slices.hover.target).hdToggleSources = stack;
            }
            if (event?.shiftKey) {
                cfg.hz.hiRes = !cfg.hz.hiRes;
            }
        },

        switchToHiResInFZ: function () {
            if (
                slices.popup.fullZoomMode === "off" ||
                !slices.hover.target ||
                (cfg.hz.hiResOnFZ ?? 0) < 1 ||
                !slices.dom.image
            )
                return false;
            if (getTargetState(slices.hover.target)?.isHd !== false) return false;
            if (slices.dom.image.naturalWidth < 800 && slices.dom.image.naturalHeight < 800)
                return false;
            const ratio = slices.dom.image.naturalWidth / slices.dom.image.naturalHeight;
            if ((ratio < 1 ? 1 / ratio : ratio) < (cfg.hz.hiResOnFZ ?? 0)) return false;
            show("load");
            galleryMethods.hiResToggle();
            return true;
        }
    };
    return galleryMethods;
}
