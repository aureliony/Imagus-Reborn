"use strict";

import { buildNodes, cfg } from "../common/app.mjs";
import { isVideoUrl } from "./video.mjs";

/**
 * @param {object} viewer
 * @param {{ cache: ReturnType<import("./cache.mjs").createMediaCache>, timers: ReturnType<import("./timers.mjs").createTimerRegistry> }} deps
 */
export function createGalleryMethods(viewer, { cache, timers }) {
    return {
        album: function (idx, manual) {
            var s, i;
            if (!viewer.TRG || !viewer.TRG.IMGS_album) return;
            var album = cache.getAlbum(viewer.TRG.IMGS_album);
            if (!album || album.length < 2) return;
            if (!viewer.fullZm && timers.has("no_anim_in_album")) {
                timers.clear("no_anim_in_album");
                viewer.DIV.style.transition = "all 0s";
            }
            switch (typeof idx) {
                case "boolean":
                    idx = idx ? 1 : album.length - 1;
                    break;
                case "number":
                    idx = album[0] + (idx || 0);
                    break;
                default:
                    if (/^[+-]?\d+$/.test(idx)) {
                        i = parseInt(idx, 10);
                        idx = idx[0] === "+" || idx[0] === "-" ? album[0] + i : i || 1;
                    } else {
                        idx = idx.trim();
                        if (!idx) return;
                        try {
                            idx = RegExp(idx, "i");
                        } catch {
                            return;
                        }
                        s = album[0];
                        i = s + 1;
                        for (
                            i = i < album.length ? i : 1;
                            i !== s;
                            ++i < album.length ? 0 : (i = 1)
                        )
                            if (album[i][1] && idx.test(album[i][1])) {
                                idx = i;
                                break;
                            }
                        if (typeof idx !== "number") return;
                    }
            }
            if (cfg.hz.pileCycle) {
                s = album.length - 1;
                idx = idx % s || s;
                idx = idx < 0 ? s + idx : idx;
            } else idx = Math.max(1, Math.min(idx, album.length - 1));
            s = album[0];
            if (s === idx && manual && viewer.state > 3) return;
            album[0] = idx;
            album[idx] = viewer.parseExtensionItem(album[idx]) || album[idx];

            viewer.gallery(1);
            viewer.resetNode(viewer.TRG, true);
            viewer.hideCaption({ resetTime: true });
            if (viewer.CAP) viewer.CAP.firstChild.textContent = idx + " / " + (album.length - 1);
            viewer.prepareCaption(viewer.TRG, album[idx][1]);
            viewer.set(album[idx][0]);

            s =
                (s <= idx && !(s === 1 && idx === album.length - 1)) ||
                (s === album.length - 1 && idx === 1)
                    ? 1
                    : -1;
            i = 0;
            var until = cfg.hz.preload < 3 ? 1 : 3;
            while (i++ <= until) {
                if (!album[idx + i * s] || idx + i * s < 1) return;
                viewer._preload(album[idx + i * s][0]);
            }
        },

        gallery: function (state) {
            let album = cache.getAlbum(viewer.TRG?.IMGS_album) || [];
            if (album.length < 2) return;

            viewer.galleryState = state ?? (viewer.galleryState === 2 ? 1 : 2);

            viewer.GLR.style.display = viewer.galleryState === 2 ? "" : "none";

            if (viewer.galleryState === 0) {
                viewer.GLR.scrollTop = 0;
                viewer.GLR.textContent = "";
            } else if (viewer.galleryState === 1) {
                if (state === undefined) {
                    viewer.album(0);
                }
            } else {
                viewer.fzEnable();
                viewer.PLAYER?.pause();
                viewer.resetNode(viewer.TRG, true);

                if (!viewer.GLR.childElementCount) {
                    let nodes = [];
                    for (let i = 1; i < album.length; i++) {
                        if (!album[i]?.[0]) continue;
                        let src = album[i][0];
                        let preview = album[i][2];
                        if (Array.isArray(src)) src = src[0];
                        if (!src) continue;
                        if (src[0] === "#") src = viewer.httpPrepend(src.slice(1));
                        let video = isVideoUrl(src) || album[i][1]?.includes(` type="videojs"`);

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
                    buildNodes(viewer.GLR, nodes);
                    setTimeout(() => {
                        viewer.GLR.scrollTop = 0;
                    }, 100);
                } else if (state === undefined) {
                    setTimeout(
                        () =>
                            viewer.GLR.querySelector(`[data-idx="${album[0]}"]`)?.scrollIntoView({
                                block: "center"
                            }),
                        100
                    );
                }

                // calculate gallery dimensions
                const GRID_SIZE = cfg.hz.galleryGridSize + 8;
                const ratio = window.innerWidth / window.innerHeight;
                const w = Math.max(
                    1,
                    Math.floor(Math.ceil(Math.sqrt(album.length)) * Math.sqrt(ratio))
                );
                const h = Math.max(2, Math.ceil(album.length / w));
                viewer.DIV.style.setProperty("--gallery-grid-size", `${cfg.hz.galleryGridSize}px`);
                viewer.GLR._height =
                    Math.floor(Math.min(h * GRID_SIZE, window.innerHeight / 1.2)) + 16;
                viewer.GLR._width = Math.floor(Math.min(w * GRID_SIZE, window.innerWidth / 1.2)) + 16;
                viewer.set(
                    `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="${viewer.GLR._width}" height="${viewer.GLR._height}"></svg>`
                );
            }
        },

        galleryClick: function (ev) {
            ev.preventDefault();
            if (ev.target.localName !== "img" && ev.target.localName !== "video") {
                return;
            }
            let idx = ev.target.dataset.idx;
            viewer.album("" + idx);
        },

        hiResToggle: function (e) {
            if (viewer.TRG.IMGS_HD_stack) {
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
            if (!viewer.fullZm || !viewer.TRG || cfg.hz.hiResOnFZ < 1) return false;
            if (viewer.TRG.IMGS_HD !== false) return false;
            if (viewer.IMG.naturalWidth < 800 && viewer.IMG.naturalHeight < 800) return false;
            var ratio = viewer.IMG.naturalWidth / viewer.IMG.naturalHeight;
            if ((ratio < 1 ? 1 / ratio : ratio) < cfg.hz.hiResOnFZ) return false;
            viewer.show("load");
            viewer.hiResToggle();
            return true;
        }
    };
}
