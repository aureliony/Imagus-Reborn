"use strict";

import { cfg } from "../common/app.ts";
import { rgxIsSVG } from "./utils.ts";
import type { TimerRegistry, ViewerState } from "../types/viewer.ts";

/**
 * Manages background image preloading and the eager page preload queue.
 *
 * NOTE: Preserves legacy `DOMNodeInserted` listener behavior intentionally;
 * migrate to `MutationObserver` in a separate follow-up PR.
 */
export function createPreloadMethods(
    viewer: Pick<ViewerState, "state" | "preloading" | "resolve_delay"> & {
        httpPrepend(url: string): string;
        find(node: HTMLElement): unknown;
    },
    doc: Document,
    { timers, ImageCtor = Image }: { timers: TimerRegistry; ImageCtor?: typeof Image }
) {
    const preload = {
        _preload: function (srcs: unknown) {
            let list: unknown[];
            if (!Array.isArray(srcs)) {
                if (typeof srcs !== "string") return;
                list = [srcs];
            } else {
                list = srcs;
            }
            for (let i = 0, lastIdx = list.length - 1; i <= lastIdx; ++i) {
                const candidate = list[i];
                if (typeof candidate !== "string") continue;
                let url = candidate;
                let isHDUrl = url[0] === "#";
                if (!((cfg.hz.hiRes && isHDUrl) || (!cfg.hz.hiRes && !isHDUrl))) {
                    if (i !== lastIdx) continue;
                    const first = list[0];
                    if (i !== 0 && typeof first === "string") {
                        url = first;
                        isHDUrl = url[0] === "#";
                    }
                }
                if (isHDUrl) url = url.slice(1);
                if (url.indexOf("&amp;") !== -1) url = url.replace(/&amp;/g, "&");
                new ImageCtor().src = url[1] === "/" ? viewer.httpPrepend(url) : url;
                return;
            }
        },

        preload: function (e?: Event | false | null) {
            if (viewer.state < 0) return;

            if (viewer.preloading) {
                if (!e || e.type !== "DOMNodeInserted") {
                    if (e === false) {
                        delete viewer.preloading;
                        doc.body.removeEventListener("DOMNodeInserted", preload.preload, true);
                    }
                    return;
                }
            } else {
                e = null;
                viewer.preloading = [];
                doc.body.addEventListener("DOMNodeInserted", preload.preload, true);
            }
            const root = (e && e.target instanceof HTMLElement ? e.target : null) || doc.body;
            if (!root || root.IMGS_ || root.nodeType !== 1) return;
            const found = root.querySelectorAll<HTMLElement>(
                'img[src], :not(img)[style*="background-image"], a[href]'
            );
            if (!found.length) return;
            const nodes = Array.from(found);
            viewer.preloading = viewer.preloading
                ? viewer.preloading.concat(nodes)
                : viewer.preloading;
            const processQueue = function () {
                let node: HTMLElement | undefined;
                let src: unknown;
                let process_amount = 50;
                const onImgError = function (this: HTMLImageElement) {
                    const next = this.IMGS_src_arr?.shift();
                    if (next !== undefined) this.src = next.replace(/^#/, "");
                    if (!this.IMGS_src_arr?.length) this.onerror = null;
                };
                viewer.resolve_delay = 200;
                while ((node = viewer.preloading?.shift())) {
                    if (
                        (node.nodeName.toUpperCase() === "A" && node.childElementCount) ||
                        node.IMGS_c_resolved ||
                        node.IMGS_c ||
                        typeof node.IMGS_caption === "string" ||
                        node.IMGS_thumb
                    )
                        continue;
                    if ((src = viewer.find(node))) {
                        node.IMGS_c_resolved = src;
                        if (Array.isArray(src)) {
                            const img = new ImageCtor();
                            img.IMGS_src_arr = [];
                            for (let i = 0; i < src.length; ++i) {
                                if (typeof src[i] !== "string") continue;
                                if (cfg.hz.hiRes && src[i][0] === "#")
                                    img.IMGS_src_arr.push(src[i].slice(1));
                                else if (src[i][0] !== "#") img.IMGS_src_arr.push(src[i]);
                            }
                            if (!img.IMGS_src_arr.length) continue;
                            img.onerror = onImgError;
                            img.onerror(new Event("error"));
                        } else if (typeof src === "string" && !rgxIsSVG.test(src))
                            new ImageCtor().src = src;
                        break;
                    }
                    if (src === null || process_amount-- < 1) break;
                }
                viewer.resolve_delay = 0;
                if (viewer.preloading?.length) timers.setTimeout("preload", processQueue, 300);
                else timers.clear("preload");
            };
            if (timers.has("preload")) {
                timers.setTimeout("preload", processQueue, 300);
            } else processQueue();
        }
    };

    return preload;
}
