"use strict";

import { cfg, sendCommandToListener } from "../../common/app.ts";
import { HASH_RE, SVG_RE, shouldResetForStyleChange } from "../runtime/utils.ts";
import {
    decodeIfEnabled,
    dedupeResolvedUrls,
    expandHashTokens,
    httpPrepend as httpPrependHelper,
    parseSrcsetCandidates
} from "./resolver-url.ts";
import {
    extractElementImages,
    findOverflowParent,
    resetAllNodes,
    resetNode
} from "./resolver-dom.ts";
import { createRuleConfigView, targetMeta } from "./rule-host.ts";
import type { ExtractedImages, ResolverSieveRule, ResolverTarget } from "./resolver-dom.ts";
import type { MediaCache, TimerRegistry, ViewerSlices } from "../../types/viewer.ts";

export type { ExtractedImages, ResolverSieveRule, ResolverTarget };

type ResolverViewer = Pick<ViewerSlices, "dom" | "hover" | "popup">;

interface ResolverDeps {
    cache: MediaCache;
    timers: TimerRegistry;
    ruleHost?: object;
    isDisabled(): boolean;
    isUrlIgnored(url: string, ...args: unknown[]): boolean;
    getElementsFromPoint(x: number, y: number): Element[];
    getTopWinSize(): [number, number];
    isEnlargeable(img: unknown, src?: unknown, isContainer?: boolean): boolean;
    onMessage(msg: unknown): unknown;
    prepareCaption(trg: HTMLElement, caption: unknown): void;
    showMsg(msg: string): void;
}

export function createResolverMethods(
    slices: ResolverViewer,
    win: Window & typeof globalThis,
    doc: Document,
    {
        cache,
        timers,
        ruleHost = slices,
        isDisabled,
        isUrlIgnored,
        getElementsFromPoint,
        getTopWinSize,
        isEnlargeable,
        onMessage,
        prepareCaption,
        showMsg
    }: ResolverDeps
) {
    const ruleCfg = createRuleConfigView(() => cfg);

    const resolverMethods = {
        attrObserver: function (target: HTMLElement, isStyle?: boolean, oldValue?: string | null) {
            if (
                isStyle &&
                !shouldResetForStyleChange(
                    oldValue ?? null,
                    target.style.backgroundImage,
                    target.style.cssText
                )
            ) {
                return;
            }
            resolverMethods.resetNode(target);
        },

        listen_attr_changes: function (node: Element) {
            slices.hover.mutObserver?.observe(node, slices.hover.mutObserverConf);
        },

        resetAllNodes: function () {
            resetAllNodes(doc);
        },

        resetNode: function (node: HTMLElement | null | undefined, keepAlbum?: boolean) {
            resetNode(node, keepAlbum);
        },

        getImages: function (el: ResolverTarget): ExtractedImages | null {
            return extractElementImages(el, {
                win,
                getTopWinSize,
                normalizeURL: resolverMethods.normalizeURL,
                httpsRe: slices.hover.httpsRe
            });
        },

        _replace: function (
            rule: ResolverSieveRule,
            addr: string,
            http: string,
            param: string,
            to: unknown,
            trg: HTMLElement
        ) {
            let partIdx: number;
            if (typeof to === "function") slices.hover.node = trg;
            const rRaw = to ? addr.replace(rule[param] as RegExp | string, to as string) : addr;
            if (typeof to === "function") {
                if (rRaw === "") return 2;
                else if (rRaw === "null") return null;
                if (rRaw.indexOf("\n", 7) > -1) {
                    const prefixSuffix = addr
                        .replace(rule[param] as RegExp | string, "\r")
                        .split("\r");
                    const parts: unknown[] = rRaw.trim().split(/[\n\r]+/g);
                    let retArr: unknown[] = [];
                    for (partIdx = 0; partIdx < parts.length; ++partIdx) {
                        let part = parts[partIdx] as string;
                        if (partIdx > 0) part = prefixSuffix[0] + part;
                        if (partIdx !== parts.length - 1) part += prefixSuffix[1];
                        const replaced = resolverMethods._replace(rule, part, http, param, "", trg);
                        if (Array.isArray(replaced)) retArr = retArr.concat(replaced);
                        else retArr.push(replaced);
                    }
                    return retArr.length > 1 ? retArr : retArr[0];
                }
            }
            let result = decodeIfEnabled(rRaw, rule.dc, param);
            const toStr = typeof to === "string" ? to : "";
            if (toStr[0] === "#" && result[0] !== "#") result = "#" + result.replace("#", "");
            result = resolverMethods.httpPrepend(result, http);
            return expandHashTokens(result);
        },
        replace: function (
            rule: ResolverSieveRule,
            addr: string,
            http: string,
            param: string,
            trg: ResolverTarget
        ) {
            let ret: unknown;
            if (resolverMethods.toFunction(rule, "to") === false) return 1;
            const original = trg.target || targetMeta.getOriginalTarget(trg);
            if (original) trg = original as ResolverTarget;
            http = http.slice(0, http.length - addr.length);
            if (Array.isArray(rule.to)) {
                const arr: unknown[] = [];
                for (let index = 0; index < rule.to.length; ++index) {
                    const replaced = resolverMethods._replace(
                        rule,
                        addr,
                        http,
                        param,
                        rule.to[index],
                        trg
                    );
                    if (Array.isArray(replaced)) arr.push(...replaced);
                    else arr.push(replaced);
                }
                ret = arr;
            } else if (rule.to)
                ret = resolverMethods._replace(rule, addr, http, param, rule.to, trg);
            else ret = resolverMethods.httpPrepend(addr, http);
            return ret;
        },

        toFunction: function (rule: ResolverSieveRule, param: string, inline?: boolean) {
            if (
                typeof rule[param] !== "function" &&
                (inline ? /^:\s*\S/ : /^:\n\s*\S/).test(String(rule[param] ?? ""))
            ) {
                try {
                    rule[param] = Function(
                        "cfg",
                        (cfg.hz.debugRules ? "debugger;\n" : "") +
                            "var $ = Array.prototype.slice.call(arguments, 1); " +
                            (inline ? "return " : "") +
                            String(rule[param]).slice(1)
                    ).bind(ruleHost, ruleCfg);
                } catch (ex: unknown) {
                    const msg = ex instanceof Error ? ex.message : String(ex);
                    console.error(cfg.app?.name + ": " + param + " - " + msg);
                    if (cfg.hz.debugRules) showMsg("❌ " + msg);
                    return false;
                }
            }
        },

        httpPrepend: function (url: string, preDomain?: string) {
            return httpPrependHelper(url, slices.hover.pageProtocol, preDomain);
        },

        normalizeURL: function (url: string) {
            if (url[1] === "/" && url[0] === "/") url = slices.hover.pageProtocol + url;
            try {
                return new URL(url, doc.baseURI).href;
            } catch {
                return url;
            }
        },

        resolve: function (
            URL: string,
            rule: ResolverSieveRule,
            trg: ResolverTarget,
            nowait?: boolean
        ) {
            if (!trg || targetMeta.getCandidates(trg)) return false;
            const existingRemaining = targetMeta.getRemainingSources(trg);
            if (
                existingRemaining &&
                typeof (existingRemaining as { URL?: unknown }).URL !== "string"
            )
                return false;
            URL = URL.replace(HASH_RE, "");
            if (cache.hasAlbum(URL)) {
                targetMeta.setAlbumId(trg, URL);
                const album = cache.getAlbum(URL)!;
                const entry = album[album[0]];
                return Array.isArray(entry) ? entry[0] : entry;
            }
            let params: Record<string | number, unknown> & {
                rule: ResolverSieveRule;
                url?: string[];
                length?: number;
            };
            let paramIdx: number;
            if (rule.rule) {
                params = rule as typeof params;
                rule = params.rule;
            } else {
                const matchArr = rule.$ ?? [];
                params = { rule };
                paramIdx = 0;
                while (paramIdx < matchArr.length) params[paramIdx] = matchArr[paramIdx++];
                params.length = matchArr.length;
                delete rule.$;
                params.rule = rule;
            }
            const sieveArr = cfg.sieve as Record<string | number, { res?: unknown }>;
            const ruleId = rule.id as string | number;
            if (sieveArr[ruleId].res === 1) rule.req_res = true;
            else if (rule.skip_resolve)
                if (typeof sieveArr[ruleId].res === "function") {
                    params.url = [URL];
                    onMessage({
                        cmd: "resolved",
                        id: slices.hover.resolving.push(trg) - 1,
                        m: false,
                        return_url: false,
                        params: params
                    });
                    return null;
                } else delete rule.skip_resolve;
            if (
                !cfg.hz.waitHide &&
                ((slices.popup.hidePending && slices.popup.state > 2) ||
                    slices.popup.state === 2 ||
                    (slices.popup.hideTime && Date.now() - slices.popup.hideTime < 200))
            )
                nowait = true;
            if (!slices.hover.resolveDelay) timers.clear("resolver");
            targetMeta.setRemainingSources(trg, { URL: URL, params: params });
            timers.setTimeout(
                "resolver",
                function () {
                    sendCommandToListener({
                        cmd: "resolve",
                        url: URL,
                        params: { ...params, rule: { ...params.rule, id: Number(params.rule.id) } },
                        id: slices.hover.resolving.push(trg) - 1
                    });
                },
                slices.hover.resolveDelay || (nowait ? 50 : Math.max(50, cfg.hz.delay ?? 0))
            );
            return null;
        },

        find: function (trg: ResolverTarget, x?: number, y?: number, srcOnly?: boolean) {
            let index = 0,
                n: ResolverTarget | null = trg,
                resolvedHref = "",
                ret: unknown = false,
                URL: string = "",
                rule: ResolverSieveRule | string | undefined,
                imgs:
                    | {
                          imgSRC_o?: string | null;
                          imgSRC?: string;
                          imgBG_o?: string | null;
                          imgBG?: string;
                      }
                    | string
                    | null
                    | undefined,
                use_img: unknown,
                tmp_el: unknown,
                attrModNode: Element | null | undefined;
            const sieveList = cfg.sieve as Record<string | number, ResolverSieveRule>;
            do {
                if (n.nodeType !== undefined) {
                    if (n.nodeType !== 1 || n === doc.body) break;
                    else if (n.localName !== "a") {
                        if (index < 4) continue;
                        else n = trg;
                    }
                }
                if (!n.href && n.localName === "a") {
                    if (n.href === "") resolverMethods.listen_attr_changes(n);
                    break;
                }
                resolvedHref = n.href || "";
                if (n instanceof win.HTMLElement) {
                    if (typeof x === "number" && typeof y === "number") {
                        const els = getElementsFromPoint(x, y) as ResolverTarget[];
                        tmp_el = els;
                        for (index = 0; index < 5; ++index) {
                            const el = els[index];
                            if (
                                !el ||
                                el === doc.body ||
                                /^(iframe|object|embed)$/i.test(el.localName)
                            )
                                break;

                            const src =
                                el.href ||
                                el.currentSrc ||
                                el.src ||
                                el.attributes?.src?.value ||
                                (el.style.backgroundImage.startsWith("url(") &&
                                    el.style.backgroundImage.slice(4, -1).replace(/["']/g, ""));
                            if (!src) continue;
                            resolvedHref ||= src;

                            const elRect = el.getBoundingClientRect();
                            if (
                                x >= elRect.left &&
                                x < elRect.right &&
                                y >= elRect.top &&
                                y < elRect.bottom
                            ) {
                                const trgRect = trg.getBoundingClientRect();
                                if (
                                    trgRect.left - 10 <= elRect.left &&
                                    trgRect.right + 10 >= elRect.right &&
                                    trgRect.top - 10 <= elRect.top &&
                                    trgRect.bottom + 10 >= elRect.bottom
                                )
                                    imgs = resolverMethods.getImages(el);
                            }
                            const mediaTarget = (trg.target ||
                                targetMeta.getOriginalTarget(trg) ||
                                trg) as ResolverTarget;
                            if (mediaTarget.nodeType === 1) {
                                targetMeta.setMediaElement(mediaTarget, el);
                            }
                            break;
                        }
                    }
                    if (tmp_el) tmp_el = null;
                    attrModNode = n;
                } else {
                    const nsNode = n as unknown as {
                        getAttributeNS?: (ns: string, name: string) => string | null;
                        href?: string;
                    };
                    if (nsNode.getAttributeNS) {
                        const xlinkHref = nsNode.getAttributeNS(
                            "http://www.w3.org/1999/xlink",
                            "href"
                        );
                        tmp_el = xlinkHref;
                        if (!xlinkHref) continue;
                        n = { href: xlinkHref } as ResolverTarget;
                        resolvedHref = xlinkHref;
                    }
                    resolvedHref = resolverMethods.normalizeURL(resolvedHref);
                    const hrefTarget = n as { href?: string; nodeType?: number };
                    if (hrefTarget.nodeType === undefined) {
                        hrefTarget.href = resolvedHref;
                    }
                }
                const urlStr = resolvedHref.replace(slices.hover.httpsRe, "");
                URL = urlStr;
                if (
                    imgs &&
                    typeof imgs === "object" &&
                    (urlStr === imgs.imgSRC || urlStr === imgs.imgBG)
                )
                    break;
                for (index = 0; (rule = sieveList[index]); ++index) {
                    if (!(rule.link && rule.link.test(urlStr))) {
                        if (!rule.img) continue;
                        tmp_el = rule.img.test(urlStr);
                        if (tmp_el) use_img = true;
                        else continue;
                    }
                    if (rule.useimg && rule.img) {
                        if (!imgs) imgs = resolverMethods.getImages(trg);
                        if (imgs && typeof imgs === "object") {
                            if (imgs.imgSRC && rule.img.test(imgs.imgSRC)) {
                                use_img = [index, false];
                                break;
                            }
                            if (imgs.imgBG) {
                                use_img = rule.img.test(imgs.imgBG);
                                if (use_img) {
                                    use_img = [index, use_img];
                                    break;
                                }
                            }
                        }
                    }

                    if (cfg.hz.debugRules) {
                        console.log(`Rule ${index} matched:`, {
                            url: urlStr,
                            element: trg,
                            image:
                                imgs && typeof imgs === "object"
                                    ? imgs.imgSRC || imgs.imgBG
                                    : undefined
                        });
                    }

                    const imgsObj = imgs && typeof imgs === "object" ? imgs : null;
                    const urlToIgnore = urlStr || imgsObj?.imgSRC || imgsObj?.imgBG || "";
                    if (srcOnly) return urlToIgnore;
                    if (isUrlIgnored(urlToIgnore)) return false;

                    if (rule.res && (!tmp_el || (!rule.to && rule.url))) {
                        if (
                            win.location.href.replace(HASH_RE, "") ===
                            resolvedHref.replace(HASH_RE, "")
                        )
                            break;
                        if (resolverMethods.toFunction(rule, "url", true) === false) return 1;
                        if (typeof rule.url === "function") slices.hover.node = trg;
                        const activeRx = (tmp_el ? rule.img : rule.link)!;
                        ret = rule.url ? urlStr.replace(activeRx, rule.url as string) : urlStr;
                        ret = resolverMethods.resolve(
                            resolverMethods.httpPrepend(
                                (ret as string) || urlStr,
                                resolvedHref.slice(0, resolvedHref.length - urlStr.length)
                            ),
                            {
                                id: index,
                                $: [resolvedHref].concat((urlStr.match(activeRx) || []).slice(1)),
                                loop_param: tmp_el ? "img" : "link",
                                skip_resolve: ret === ""
                            },
                            (trg.target ||
                                targetMeta.getOriginalTarget(trg) ||
                                trg) as ResolverTarget
                        );
                    } else
                        ret = resolverMethods.replace(
                            rule,
                            urlStr,
                            resolvedHref,
                            tmp_el ? "img" : "link",
                            trg
                        );
                    if (ret === 1) return 1;
                    else if (ret === 2) ret = false;
                    if (
                        typeof ret === "string" &&
                        n !== trg &&
                        /* access the attribute directly because src property could be missed in custom media elements (custom web components for example)
                        trg.hasAttribute("src") &&
                        trg.src.replace(/^https?:\/\//, "") === ret.replace(/^#?(https?:)?\/\//, "") */
                        trg.attributes?.src?.value?.replace(/^https?:\/\//, "") ===
                            ret.replace(/^#?(https?:)?\/\//, "")
                    )
                        ret = false;
                    break;
                }
                break;
            } while (++index < 5 && (n = n.parentNode as ResolverTarget | null));
            if (!ret && ret !== null) {
                imgs = resolverMethods.getImages(trg) || imgs;
                if (imgs && typeof imgs === "object" && (imgs.imgSRC || imgs.imgBG)) {
                    let useImgArr: Array<boolean | number>;
                    if (typeof use_img === "object" && Array.isArray(use_img)) {
                        useImgArr = use_img as Array<boolean | number>;
                        index = useImgArr[0] as number;
                        useImgArr[0] = true;
                    } else {
                        index = 0;
                        useImgArr = [];
                    }
                    use_img = useImgArr;
                    for (; (rule = sieveList[index]); ++index) {
                        let mImg = "";
                        if (
                            useImgArr[0] ||
                            (rule.img &&
                                ((imgs.imgSRC &&
                                    rule.img.test(imgs.imgSRC) &&
                                    (mImg = imgs.imgSRC)) ||
                                    (imgs.imgBG &&
                                        (useImgArr[1] = rule.img.test(imgs.imgBG)) &&
                                        (mImg = imgs.imgBG))))
                        ) {
                            if (cfg.hz.debugRules) {
                                console.log(`Rule ${index} matched:`, {
                                    image: mImg,
                                    element: trg
                                });
                            }
                            let urlMatch: string;
                            let origUrl: string;
                            if (!useImgArr[1] && imgs.imgSRC) {
                                use_img = 1;
                                urlMatch = imgs.imgSRC;
                                origUrl = imgs.imgSRC_o ?? "";
                            } else {
                                use_img = 2;
                                urlMatch = imgs.imgBG ?? "";
                                origUrl = imgs.imgBG_o ?? "";
                            }
                            URL = urlMatch;
                            imgs = origUrl;
                            if (!rule.to && rule.res && rule.url) {
                                if (resolverMethods.toFunction(rule, "url", true) === false)
                                    return 1;
                                if (typeof rule.url === "function") slices.hover.node = trg;
                                ret = urlMatch.replace(rule.img!, rule.url as string);
                                ret = resolverMethods.resolve(
                                    resolverMethods.httpPrepend(
                                        ret as string,
                                        origUrl.slice(0, origUrl.length - urlMatch.length)
                                    ),
                                    {
                                        id: index,
                                        $: [origUrl].concat(
                                            (urlMatch.match(rule.img!) || []).slice(1)
                                        ),
                                        loop_param: "img",
                                        skip_resolve: ret === ""
                                    },
                                    (trg.target ||
                                        targetMeta.getOriginalTarget(trg) ||
                                        trg) as ResolverTarget
                                );
                            } else
                                ret = resolverMethods.replace(rule, urlMatch, origUrl, "img", trg);
                            if (ret === 1) return 1;
                            else if (ret === 2) return false;
                            if (trg.nodeType === 1) {
                                attrModNode = trg;
                                if (cfg.hz.history) targetMeta.setSkipHistory(trg, true);
                            }
                            break;
                        }
                    }
                }
            }

            const urlToIgnore = URL || (typeof ret === "string" ? ret : "");
            if (srcOnly) return urlToIgnore;
            if (isUrlIgnored(urlToIgnore)) return false;

            if (
                rule &&
                typeof rule === "object" &&
                rule.loop &&
                typeof ret === "string" &&
                rule.loop & (use_img ? 2 : 1)
            ) {
                const loopCount = trg.loopCount ?? targetMeta.getLoopCount(trg) ?? 0;
                if ((trg.nodeType !== 1 && ret === trg.href) || loopCount > 5) return false;
                const prevRet = ret;
                rule = prevRet;
                const nextOriginal = (trg.target ||
                    targetMeta.getOriginalTarget(trg) ||
                    trg) as HTMLElement;
                const nextTarget = {
                    href: prevRet,
                    target: nextOriginal,
                    loopCount: 1 + loopCount
                } as unknown as ResolverTarget;
                targetMeta.setOriginalTarget(nextTarget, nextOriginal);
                targetMeta.setLoopCount(nextTarget, 1 + loopCount);
                ret = resolverMethods.find(nextTarget);
                if (ret) ret = Array.isArray(ret) ? ret.concat(prevRet) : [ret, prevRet];
                else if (ret !== null) ret = prevRet;
            }
            if (tmp_el === true) targetMeta.setFallbackZoom(trg, resolvedHref || n?.href);
            if (ret && (typeof ret === "string" || Array.isArray(ret))) {
                const protoRx = /^https?:\/\//;
                const urls: [string | undefined, string | false | undefined] = [
                    resolvedHref ? resolvedHref.replace(protoRx, "") : undefined,
                    trg.nodeType === 1 &&
                        trg.src &&
                        trg.hasAttribute("src") &&
                        (trg.currentSrc || trg.src).replace(protoRx, "")
                ];
                const retArr = typeof ret === "string" ? [ret] : (ret as string[]);
                ret = retArr;
                const deduped = dedupeResolvedUrls(
                    retArr,
                    urls[0],
                    urls[1],
                    tmp_el,
                    targetMeta.getFallbackZoom(trg)
                );
                tmp_el = deduped.fallbackFlag;
                if (deduped.aborted) {
                    use_img = false;
                }
                if (deduped.clearFallbackZoom) {
                    targetMeta.setFallbackZoom(trg, undefined);
                }
                ret = deduped.result;
            }
            if (trg.nodeType !== 1) return ret;
            imgFallbackCheck: if (trg.localName === "img" && trg.hasAttribute("src")) {
                if (ret)
                    if (ret === (trg.currentSrc || trg.src) && (!n || !n.href || n !== trg))
                        use_img = ret = false;
                    else if (typeof use_img === "number") use_img = 3;
                if (SVG_RE.test(trg.currentSrc || trg.src || "")) break imgFallbackCheck;
                const bestSrc = findBestSrcsetCandidate(trg, resolverMethods.normalizeURL);
                let chosenSrc: string | null = null;
                if (bestSrc.src && isEnlargeable(trg, bestSrc)) chosenSrc = bestSrc.src;
                else if (isEnlargeable(trg)) chosenSrc = trg.currentSrc || trg.src || null;
                const overflow = findOverflowParent(trg, {
                    doc,
                    win,
                    hasChosenSrc: Boolean(chosenSrc),
                    isEnlargeable
                });
                const prevFallback = targetMeta.getFallbackZoom(trg);
                if (overflow.overflowParent) {
                    targetMeta.setOverflowParent(trg, overflow.overflowParent);
                } else if (overflow.useFallback) {
                    chosenSrc = trg.currentSrc || trg.src || null;
                    targetMeta.setFallbackZoom(
                        trg,
                        prevFallback ? [prevFallback, chosenSrc] : chosenSrc
                    );
                }
                if (!chosenSrc) break imgFallbackCheck;
                attrModNode = trg;
                if (typeof ret === "object") {
                    const currentFallback = targetMeta.getFallbackZoom(trg);
                    if (currentFallback !== chosenSrc)
                        targetMeta.setFallbackZoom(
                            trg,
                            currentFallback ? [currentFallback, chosenSrc] : chosenSrc
                        );
                } else if (ret) {
                    if (ret !== chosenSrc) ret = [ret, chosenSrc];
                } else {
                    ret = chosenSrc;
                    if (cfg.hz.history) targetMeta.setSkipHistory(trg, true);
                }
            }
            if (!ret && ret !== null) {
                if (attrModNode) resolverMethods.listen_attr_changes(attrModNode);
                return ret;
            }
            if (use_img && imgs) {
                if (use_img === 2) targetMeta.setThumbOk(trg, true);
                targetMeta.setThumb(trg, imgs);
            } else if (use_img === 3) targetMeta.setThumb(trg, true);
            extractCaption(trg, n, imgs, { isDisabled, prepareCaption });
            if (attrModNode) resolverMethods.listen_attr_changes(attrModNode);
            return ret;
        }
    };
    return resolverMethods;
}

function findBestSrcsetCandidate(
    trg: ResolverTarget,
    normalizeURL: (url: string) => string
): { naturalWidth: number; naturalHeight: number; src: string | null } {
    const srcsetEls: ArrayLike<Element> =
        trg.parentNode?.localName === "picture"
            ? trg.parentNode.querySelectorAll("[srcset]")
            : trg.hasAttribute("srcset")
              ? [trg]
              : [];
    const natW = trg.naturalWidth ?? 0;
    const best = {
        naturalWidth: natW,
        naturalHeight: trg.naturalHeight ?? 0,
        src: null as string | null
    };
    for (let i = 0; i < srcsetEls.length; ++i) {
        const candidates = parseSrcsetCandidates(srcsetEls[i].getAttribute("srcset") ?? "", natW);
        for (const candidate of candidates) {
            if (candidate.width > best.naturalWidth) {
                best.naturalWidth = candidate.width;
                best.src = normalizeURL(candidate.url);
            }
        }
    }
    if (best.src && natW > 0) best.naturalHeight *= best.naturalWidth / natW;
    return best;
}

function extractCaption(
    trg: ResolverTarget,
    linkNode: ResolverTarget | null,
    imgs: ExtractedImages | null | string | undefined,
    {
        isDisabled,
        prepareCaption
    }: { isDisabled(): boolean; prepareCaption(trg: HTMLElement, text: string): void }
): void {
    const rawLinkText =
        linkNode && linkNode.href && linkNode.localName === "a"
            ? (linkNode.textContent || "").trim()
            : null;
    const fallbackLinkText = linkNode && rawLinkText === linkNode.href ? null : rawLinkText;

    let cursor: ResolverTarget | null = trg;
    let depth = 0;
    do {
        const cursorCaption = targetMeta.getCaption(cursor);
        if (
            cursorCaption ||
            (cursor.title && (!trg.hasAttribute("src") || trg.src !== cursor.title))
        ) {
            targetMeta.setCaption(trg, cursorCaption || cursor.title);
        }
        if (depth === 0 && (isDisabled() || cfg.hz.actTrigger === "0")) trg.title = "";
        if (targetMeta.getCaption(trg)) break;
    } while (
        ++depth <= 5 &&
        (cursor = cursor.parentNode as ResolverTarget | null) &&
        cursor.nodeType === 1
    );

    if (!targetMeta.getCaption(trg)) {
        if (trg.alt && trg.alt !== trg.src && trg.alt !== imgs) targetMeta.setCaption(trg, trg.alt);
        else if (typeof fallbackLinkText === "string") targetMeta.setCaption(trg, fallbackLinkText);
    }
    const caption = targetMeta.getCaption(trg);
    if (!caption) return;
    if (caption === trg.href) targetMeta.setCaption(trg, undefined);
    else prepareCaption(trg, caption);
}
