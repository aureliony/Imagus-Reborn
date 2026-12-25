"use strict";

import { buildNodes, cfg } from "../common/app.ts";
import { isVideoUrl } from "./video.ts";
import type { AlbumEntry, MediaCache, TimerRegistry, ViewerState } from "../types/viewer.ts";

export function createGalleryMethods(
    viewer: Pick<
        ViewerState,
        "TRG" | "DIV" | "CAP" | "GLR" | "IMG" | "PLAYER" | "fullZm" | "state" | "galleryState"
    > & {
        parseExtensionItem(item: AlbumEntry): AlbumEntry | undefined;
        gallery(state?: number): void;
        resetNode(node: HTMLElement | null, keepAlbum?: boolean): void;
        hideCaption(opts?: { resetBadge?: boolean; resetTime?: boolean }): void;
        prepareCaption(trg: HTMLElement, caption?: string): void;
        set(src: unknown): void;
        _preload(src: unknown): void;
        fzEnable(): void;
        httpPrepend(url: string): string;
        album(idx: string | number | boolean, manual?: boolean): void;
        show(msg: string): void;
        hiResToggle(e?: KeyboardEvent): void;
    },
    { cache, timers }: { cache: MediaCache; timers: TimerRegistry }
) {
    return {
        album: function (idx: string | number | boolean, manual?: boolean) {
            let s: number;
            let i: number;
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
                        i = parseInt(idx, 10);
                        targetIdx = idx[0] === "+" || idx[0] === "-" ? album[0] + i : i || 1;
                    } else {
                        const pattern = idx.trim();
                        if (!pattern) return;
                        let regex: RegExp;
                        try {
                            regex = RegExp(pattern, "i");
                        } catch {
                            return;
                        }
                        s = album[0];
                        i = s + 1;
                        let found = -1;
                        for (
                            i = i < album.length ? i : 1;
                            i !== s;
                            ++i < album.length ? 0 : (i = 1)
                        ) {
                            const entry = album[i] as AlbumEntry;
                            if (entry[1] && regex.test(entry[1])) {
                                found = i;
                                break;
                            }
                        }
                        if (found === -1) return;
                        targetIdx = found;
                    }
            }
            if (cfg.hz.pileCycle) {
                s = album.length - 1;
                targetIdx = targetIdx % s || s;
                targetIdx = targetIdx < 0 ? s + targetIdx : targetIdx;
            } else targetIdx = Math.max(1, Math.min(targetIdx, album.length - 1));
            s = album[0];
            if (s === targetIdx && manual && viewer.state > 3) return;
            album[0] = targetIdx;
            const entry = album[targetIdx] as AlbumEntry;
            album[targetIdx] = viewer.parseExtensionItem(entry) || entry;
            const current = album[targetIdx] as AlbumEntry;

            viewer.gallery(1);
            viewer.resetNode(viewer.TRG, true);
            viewer.hideCaption({ resetTime: true });
            if (viewer.CAP?.firstChild) {
                viewer.CAP.firstChild.textContent = targetIdx + " / " + (album.length - 1);
            }
            viewer.prepareCaption(viewer.TRG, current[1]);
            viewer.set(current[0]);

            s =
                (s <= targetIdx && !(s === 1 && targetIdx === album.length - 1)) ||
                (s === album.length - 1 && targetIdx === 1)
                    ? 1
                    : -1;
            i = 0;
            const until = (cfg.hz.preload ?? 0) < 3 ? 1 : 3;
            while (i++ <= until) {
                const next = album[targetIdx + i * s] as AlbumEntry | undefined;
                if (!next || targetIdx + i * s < 1) return;
                viewer._preload(next[0]);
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
                    viewer.album(0);
                }
            } else {
                viewer.fzEnable();
                viewer.PLAYER?.pause();
                viewer.resetNode(viewer.TRG, true);

                if (!glr.childElementCount) {
                    const nodes = [];
                    for (let i = 1; i < album.length; i++) {
                        const entry = album[i] as AlbumEntry | undefined;
                        if (!entry?.[0]) continue;
                        let src = entry[0];
                        const preview = entry[2];
                        if (Array.isArray(src)) src = src[0];
                        if (!src) continue;
                        if (src[0] === "#") src = viewer.httpPrepend(src.slice(1));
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
                                        "data-idx": i,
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
                const GRID_SIZE = gridSize + 8;
                const ratio = window.innerWidth / window.innerHeight;
                const w = Math.max(
                    1,
                    Math.floor(Math.ceil(Math.sqrt(album.length)) * Math.sqrt(ratio))
                );
                const h = Math.max(2, Math.ceil(album.length / w));
                viewer.DIV.style.setProperty("--gallery-grid-size", `${gridSize}px`);
                glr._height =
                    Math.floor(Math.min(h * GRID_SIZE, window.innerHeight / 1.2)) + 16;
                glr._width = Math.floor(Math.min(w * GRID_SIZE, window.innerWidth / 1.2)) + 16;
                viewer.set(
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
            viewer.album("" + idx);
        },

        hiResToggle: function (e?: KeyboardEvent) {
            if (viewer.TRG?.IMGS_HD_stack) {
                viewer.hideCaption();
                viewer.TRG.IMGS_HD = !viewer.TRG.IMGS_HD;
                const stack = viewer.TRG.IMGS_c || viewer.TRG.IMGS_c_resolved;
                delete viewer.TRG.IMGS_c;
                viewer.set(viewer.TRG.IMGS_HD_stack);
                viewer.TRG.IMGS_HD_stack = stack;
            }
            if (e?.shiftKey) {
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
            viewer.show("load");
            viewer.hiResToggle();
            return true;
        }
    };
}
