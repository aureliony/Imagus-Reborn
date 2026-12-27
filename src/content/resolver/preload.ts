"use strict";

import { cfg } from "../../common/app.ts";
import { SVG_RE } from "../runtime/utils.ts";
import { ensureTargetState, getLegacy, getTargetState, setLegacy } from "./rule-host.ts";
import type { ViewerContext } from "../viewer-context.ts";
import type { HoverState, PopupState } from "../../types/viewer.ts";

/**
 * Manages background image preloading and the eager page preload queue.
 */
const PRELOAD_SELECTOR = 'img[src], :not(img)[style*="background-image"], a[href]';

export function createPreloadMethods(
    slices: {
        popup: Pick<PopupState, "state">;
        hover: Pick<HoverState, "preloading" | "resolveDelay">;
    },
    doc: Document,
    ctx: ViewerContext,
    {
        ImageCtor = Image,
        ObserverCtor = typeof MutationObserver !== "undefined" ? MutationObserver : undefined
    }: {
        ImageCtor?: typeof Image;
        ObserverCtor?: typeof MutationObserver;
    } = {}
) {
    const { timers, modules } = ctx;
    let domObserver: MutationObserver | null = null;

    function enqueueFromRoot(root: HTMLElement) {
        if (!root || Boolean(getTargetState(root)?.isPopup) || root.nodeType !== 1) return;
        const nodes: HTMLElement[] = [];
        if (root.matches?.(PRELOAD_SELECTOR)) {
            nodes.push(root);
        }
        const found = root.querySelectorAll?.<HTMLElement>(PRELOAD_SELECTOR);
        if (found?.length) {
            nodes.push(...Array.from(found));
        }
        if (!nodes.length || !slices.hover.preloading) return;
        slices.hover.preloading = slices.hover.preloading.concat(nodes);
        if (timers.has("preload")) {
            timers.setTimeout("preload", processQueue, 300);
        } else {
            processQueue();
        }
    }

    function processQueue() {
        let node: HTMLElement | undefined;
        let src: unknown;
        let processAmount = 50;
        const onImgError = function (this: HTMLImageElement) {
            const urls = getTargetState(this)?.sourceUrls;
            const next = urls?.shift();
            if (next !== undefined) this.src = next.replace(/^#/, "");
            if (!urls?.length) this.onerror = null;
        };
        slices.hover.resolveDelay = 200;
        while ((node = slices.hover.preloading?.shift())) {
            if (
                (node.nodeName.toUpperCase() === "A" && node.childElementCount) ||
                getLegacy(node, "remaining") ||
                getLegacy(node, "candidates") ||
                typeof getLegacy(node, "caption") === "string" ||
                getTargetState(node)?.thumb
            )
                continue;
            if ((src = ctx.withRuleTarget(node, () => ctx.hostFind(node)))) {
                setLegacy(node, "remaining", src);
                if (Array.isArray(src)) {
                    const img = new ImageCtor();
                    const urls: string[] = [];
                    for (let index = 0; index < src.length; ++index) {
                        if (typeof src[index] !== "string") continue;
                        if (cfg.hz.hiRes && src[index][0] === "#") urls.push(src[index].slice(1));
                        else if (src[index][0] !== "#") urls.push(src[index]);
                    }
                    ensureTargetState(img).sourceUrls = urls;
                    if (!urls.length) continue;
                    img.onerror = onImgError;
                    img.onerror(new Event("error"));
                } else if (typeof src === "string" && !SVG_RE.test(src)) new ImageCtor().src = src;
                break;
            }
            if (src === null || processAmount-- < 1) break;
        }
        slices.hover.resolveDelay = 0;
        if (slices.hover.preloading?.length) timers.setTimeout("preload", processQueue, 300);
        else timers.clear("preload");
    }

    const preload = {
        _preload: function (srcs: unknown) {
            let list: unknown[];
            if (!Array.isArray(srcs)) {
                if (typeof srcs !== "string") return;
                list = [srcs];
            } else {
                list = srcs;
            }
            for (let index = 0, lastIdx = list.length - 1; index <= lastIdx; ++index) {
                const candidate = list[index];
                if (typeof candidate !== "string") continue;
                let url = candidate;
                let isHDUrl = url[0] === "#";
                if (!((cfg.hz.hiRes && isHDUrl) || (!cfg.hz.hiRes && !isHDUrl))) {
                    if (index !== lastIdx) continue;
                    const first = list[0];
                    if (index !== 0 && typeof first === "string") {
                        url = first;
                        isHDUrl = url[0] === "#";
                    }
                }
                if (isHDUrl) url = url.slice(1);
                if (url.indexOf("&amp;") !== -1) url = url.replace(/&amp;/g, "&");
                new ImageCtor().src = url[1] === "/" ? modules.resolver.httpPrepend(url) : url;
                return;
            }
        },

        preload: function (event?: Event | false | null) {
            if (slices.popup.state < 0) return;

            if (slices.hover.preloading) {
                if (event === false) {
                    delete slices.hover.preloading;
                    domObserver?.disconnect();
                    domObserver = null;
                    timers.clear("preload");
                }
                return;
            }

            if (event === false) return;

            slices.hover.preloading = [];
            if (ObserverCtor && doc.body) {
                domObserver = new ObserverCtor((mutations) => {
                    if (slices.popup.state < 0 || !slices.hover.preloading) return;
                    for (const mutation of mutations) {
                        for (const added of Array.from(mutation.addedNodes)) {
                            if (added && added.nodeType === 1) {
                                enqueueFromRoot(added as HTMLElement);
                            }
                        }
                    }
                });
                domObserver.observe(doc.body, { childList: true, subtree: true });
            }
            if (doc.body) {
                enqueueFromRoot(doc.body);
            }
        }
    };

    return preload;
}
