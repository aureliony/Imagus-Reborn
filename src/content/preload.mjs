"use strict";

import { cfg } from "../common/app.mjs";
import { rgxIsSVG } from "./utils.mjs";

/**
 * Manages background image preloading and the eager page preload queue.
 *
 * NOTE: Preserves legacy `DOMNodeInserted` listener behavior intentionally;
 * migrate to `MutationObserver` in a separate follow-up PR.
 */
export function createPreloadMethods(viewer, doc, { timers, ImageCtor = Image }) {
    const preload = {
        _preload: function (srcs) {
            if (!Array.isArray(srcs)) {
                if (typeof srcs !== "string") return;
                srcs = [srcs];
            }
            for (var i = 0, lastIdx = srcs.length - 1; i <= lastIdx; ++i) {
                var url = srcs[i];
                if (typeof url !== "string") continue;
                var isHDUrl = url[0] === "#";
                if (!((cfg.hz.hiRes && isHDUrl) || (!cfg.hz.hiRes && !isHDUrl))) {
                    if (i !== lastIdx) continue;
                    if (i !== 0 && typeof srcs[0] === "string") {
                        url = srcs[0];
                        isHDUrl = url[0] === "#";
                    }
                }
                if (isHDUrl) url = url.slice(1);
                if (typeof url !== "string") return;
                if (url.indexOf("&amp;") !== -1) url = url.replace(/&amp;/g, "&");
                new ImageCtor().src = url[1] === "/" ? viewer.httpPrepend(url) : url;
                return;
            }
        },

        preload: function (e) {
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
            var nodes = (e && e.target) || doc.body;
            if (
                !nodes ||
                nodes.IMGS_ ||
                nodes.nodeType !== 1 ||
                !(nodes = nodes.querySelectorAll(
                    'img[src], :not(img)[style*="background-image"], a[href]'
                )) ||
                !nodes.length
            )
                return;
            nodes = [].slice.call(nodes);
            viewer.preloading = viewer.preloading
                ? viewer.preloading.concat(nodes)
                : viewer.preloading;
            nodes = function () {
                var node, src;
                var process_amount = 50;
                var onImgError = function () {
                    this.src = this.IMGS_src_arr.shift().replace(/^#/, "");
                    if (!this.IMGS_src_arr.length) this.onerror = null;
                };
                viewer.resolve_delay = 200;
                while ((node = viewer.preloading.shift())) {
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
                            var i,
                                img = new ImageCtor();
                            img.IMGS_src_arr = [];
                            for (i = 0; i < src.length; ++i) {
                                if (typeof src[i] !== "string") continue;
                                if (cfg.hz.hiRes && src[i][0] === "#")
                                    img.IMGS_src_arr.push(src[i].slice(1));
                                else if (src[i][0] !== "#") img.IMGS_src_arr.push(src[i]);
                            }
                            if (!img.IMGS_src_arr.length) continue;
                            img.onerror = onImgError;
                            img.onerror();
                        } else if (typeof src === "string" && !rgxIsSVG.test(src))
                            new ImageCtor().src = src;
                        break;
                    }
                    if (src === null || process_amount-- < 1) break;
                }
                viewer.resolve_delay = 0;
                if (viewer.preloading.length) timers.setTimeout("preload", nodes, 300);
                else timers.clear("preload");
            };
            if (timers.has("preload")) {
                timers.setTimeout("preload", nodes, 300);
            } else nodes();
        }
    };

    return preload;
}
