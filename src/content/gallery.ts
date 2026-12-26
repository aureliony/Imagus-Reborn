"use strict";

import { buildNodes, cfg } from "../common/app.ts";
import { isVideoUrl } from "./video.ts";
import type { AlbumEntry, MediaCache, TimerRegistry, ViewerState } from "../types/viewer.ts";

export function createGalleryMethods(
    viewer: Pick<
        ViewerState,
        "TRG" | "DIV" | "CAP" | "GLR" | "IMG" | "PLAYER" | "fullZm" | "state" | "galleryState"
    >,
    {
        cache,
        timers,
        parseExtensionItem,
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
        parseExtensionItem(item: AlbumEntry): AlbumEntry | undefined;
        resetNode(node: HTMLElement | null, keepAlbum?: boolean): void;
        hideCaption(opts?: { resetBadge?: boolean; resetTime?: boolean }): void;
        prepareCaption(trg: HTMLElement, caption?: string): void;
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
            if (!viewer.TRG || !viewer.TRG.IMGS_album) return;
            const album = cache.getAlbum(viewer.TRG.IMGS_album);
            if (!album || album.length < 2) return;
            if (!viewer.fullZm && timers.has("no_anim_in_album") && viewer.DIV) {
                timers.clear("no_anim_in_album");
                viewer.DIV.style.transition = "all 0s";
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
            if (stateVal === targetIdx && manual && viewer.state > 3) return;
            album[0] = targetIdx;
            const entry = album[targetIdx] as AlbumEntry;
            album[targetIdx] = parseExtensionItem(entry) || entry;
            const current = album[targetIdx] as AlbumEntry;

            galleryMethods.gallery(1);
            resetNode(viewer.TRG, true);
            hideCaption({ resetTime: true });
            if (viewer.CAP?.firstChild) {
                viewer.CAP.firstChild.textContent = targetIdx + " / " + (album.length - 1);
            }
            prepareCaption(viewer.TRG, current[1]);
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
            const album = cache.getAlbum(viewer.TRG?.IMGS_album);
            if (!album || album.length < 2 || !viewer.GLR || !viewer.DIV) return;
            const glr = viewer.GLR;

            viewer.galleryState = state ?? (viewer.galleryState === 2 ? 1 : 2);

            glr.style.display = viewer.galleryState === 2 ? "" : "none";

            if (viewer.galleryState === 0) {
                glr.scrollTop = 0;
                glr.textContent = "";
            } else if (viewer.galleryState === 1) {
                if (state === undefined) {
                    galleryMethods.album(0);
                }
            } else {
                fzEnable();
                viewer.PLAYER?.pause();
                resetNode(viewer.TRG, true);

                if (!glr.childElementCount) {
                    const nodes = [];
                    for (let index = 1; index < album.length; index++) {
                        const entry = album[index] as AlbumEntry | undefined;
                        if (!entry?.[0]) continue;
                        let src = entry[0];
                        const preview = entry[2];
                        if (Array.isArray(src)) src = src[0];
                        if (!src) continue;
                        if (src[0] === "#") src = httpPrepend(src.slice(1));
                        const video = isVideoUrl(src) || entry[1]?.includes(` type="videojs"`);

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
                    setTimeout(() => {
                        glr.scrollTop = 0;
                    }, 100);
                } else if (state === undefined) {
                    setTimeout(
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
                viewer.DIV.style.setProperty("--gallery-grid-size", `${gridSize}px`);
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
            if (viewer.TRG?.IMGS_HD_stack) {
                hideCaption();
                viewer.TRG.IMGS_HD = !viewer.TRG.IMGS_HD;
                const stack = viewer.TRG.IMGS_c || viewer.TRG.IMGS_c_resolved;
                delete viewer.TRG.IMGS_c;
                set(viewer.TRG.IMGS_HD_stack);
                viewer.TRG.IMGS_HD_stack = stack;
            }
            if (event?.shiftKey) {
                cfg.hz.hiRes = !cfg.hz.hiRes;
            }
        },

        switchToHiResInFZ: function () {
            if (!viewer.fullZm || !viewer.TRG || (cfg.hz.hiResOnFZ ?? 0) < 1 || !viewer.IMG)
                return false;
            if (viewer.TRG.IMGS_HD !== false) return false;
            if (viewer.IMG.naturalWidth < 800 && viewer.IMG.naturalHeight < 800) return false;
            const ratio = viewer.IMG.naturalWidth / viewer.IMG.naturalHeight;
            if ((ratio < 1 ? 1 / ratio : ratio) < (cfg.hz.hiResOnFZ ?? 0)) return false;
            show("load");
            galleryMethods.hiResToggle();
            return true;
        }
    };
    return galleryMethods;
}
