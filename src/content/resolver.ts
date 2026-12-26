"use strict";

import { Port, cfg } from "../common/app.ts";
import { rgxHash, rgxIsSVG, shouldResetForStyleChange } from "./utils.ts";

import type { MediaCache, TimerRegistry, ViewerState } from "../types/viewer.ts";

type ResolverSieveRule = Record<string, unknown> & {
    id?: string | number;
    res?: unknown;
    dc?: number;
    to?: unknown;
    url?: unknown;
    link?: RegExp;
    img?: RegExp;
    loop?: number;
    skip_resolve?: boolean;
    req_res?: boolean;
    $?: unknown[];
    rule?: ResolverSieveRule;
    useimg?: boolean;
    note?: string;
    [key: string]: unknown;
};

type ResolverTarget = HTMLElement & {
    href?: string;
    src?: string;
    currentSrc?: string;
    data?: string;
    alt?: string;
    title?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    IMGS_c?: boolean | string | string[];
    IMGS_c_resolved?: unknown;
    IMGS_album?: string;
    IMGS_album_idx?: number;
    IMGS_TRG?: ResolverTarget;
    IMGS_MEDIA?: ResolverTarget;
    IMGS_caption?: string;
    IMGS_thumb?: unknown;
    IMGS_thumb_ok?: unknown;
    IMGS_SVG?: unknown;
    IMGS_HD?: unknown;
    IMGS_HD_stack?: unknown;
    IMGS_fallback_zoom?: unknown;
    IMGS_ext_data?: unknown;
    IMGS_nohistory?: boolean;
    IMGS_loop_count?: number;
    IMGS_overflowParent?: HTMLElement;
    attributes?: NamedNodeMap & { src?: Attr };
    childElementCount?: number;
    firstElementChild?: ResolverTarget | null;
    lastElementChild?: ResolverTarget | null;
    previousElementSibling?: ResolverTarget | null;
    nextElementSibling?: ResolverTarget | null;
    parentNode?:
        | (ParentNode & {
              localName?: string;
              childElementCount?: number;
              style?: CSSStyleDeclaration;
              offsetParent?: Element | null;
              offsetLeft?: number;
              offsetTop?: number;
              clientWidth?: number;
              clientHeight?: number;
              previousElementSibling?: ResolverTarget | null;
          })
        | null;
};

interface AttrMutationEvent {
    attrChange: number;
    attrName: string;
    prevValue: string;
    target: HTMLElement;
    stopPropagation(): void;
}

type ResolverViewer = Pick<
    ViewerState,
    | "TRG"
    | "fireHide"
    | "hideTime"
    | "mutObserver"
    | "mutObserverConf"
    | "node"
    | "nodeToReset"
    | "pageProtocol"
    | "resolve_delay"
    | "resolving"
    | "rgxHTTPs"
    | "state"
> & {
    HLP: HTMLAnchorElement | null;
    find(trg: unknown, x?: number, y?: number, srcOnly?: boolean): unknown;
    getBgUrl(str: string): string | undefined;
    getImages(
        el: ResolverTarget,
        flag?: boolean
    ): {
        imgSRC_o?: string | null;
        imgSRC?: string;
        imgBG_o?: string | null;
        imgBG?: string;
    } | null;
    httpPrepend(url: string, preDomain?: string): string;
    isEnlargeable(img: unknown, src?: unknown, isContainer?: boolean): boolean;
    listen_attr_changes(node: Element): void;
    normalizeURL(url: string): string;
    onMessage(msg: unknown): unknown;
    prepareCaption(trg: HTMLElement, caption: unknown): void;
    _replace(
        rule: ResolverSieveRule,
        addr: string,
        http: string,
        param: string,
        to: unknown,
        trg: HTMLElement
    ): unknown;
    replace(
        rule: ResolverSieveRule,
        addr: string,
        http: string,
        param: string,
        trg: HTMLElement & { IMGS_TRG?: HTMLElement }
    ): unknown;
    resetNode(node: HTMLElement | null | undefined, keepAlbum?: boolean): void;
    resolve(url: string, rule: ResolverSieveRule, trg: ResolverTarget, nowait?: boolean): unknown;
    showMsg(msg: string): void;
    toFunction(rule: ResolverSieveRule, param: string, inline?: boolean): boolean | undefined;
};

interface ResolverDeps {
    cache: MediaCache;
    timers: TimerRegistry;
    ruleHost?: object;
    isDisabled(): boolean;
    isUrlIgnored(url: string, ...args: unknown[]): boolean;
    getElementsFromPoint(x: number, y: number): Element[];
    getTopWinSize(): [number, number];
}

export function createResolverMethods(
    viewer: ResolverViewer,
    win: Window & typeof globalThis,
    doc: Document,
    {
        cache,
        timers,
        ruleHost = viewer,
        isDisabled,
        isUrlIgnored,
        getElementsFromPoint,
        getTopWinSize
    }: ResolverDeps
) {
    return {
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
            viewer.resetNode(target);
        },

        onAttrChange: function (event: AttrMutationEvent) {
            if (event.attrChange !== 1) return;
            const target = event.target;
            switch (event.attrName) {
                case "style": {
                    const bgImg = target.style.backgroundImage;
                    if (
                        (!bgImg || event.prevValue.indexOf(bgImg.slice(5, -2)) !== -1) &&
                        event.prevValue.indexOf("opacity") === -1 &&
                        target.style.cssText.indexOf("opacity") === -1
                    )
                        return;
                }
                // eslint-disable-next-line no-fallthrough
                case "href":
                case "src":
                case "title":
                case "alt":
                    if (target === viewer.TRG) viewer.nodeToReset = target;
                    else viewer.resetNode(target);
            }
            event.stopPropagation();
        },

        listen_attr_changes: function (node: Element) {
            viewer.mutObserver?.observe(node, viewer.mutObserverConf);
        },

        resetAllNodes: function () {
            const nodes = doc.querySelectorAll<HTMLElement>(
                'a, img[src], :not(img)[style*="background-image"], a, b, i, u, strong, em, span, div, button'
            );
            nodes.forEach(function (el) {
                if (el.IMGS_c !== undefined || el.IMGS_c_resolved !== undefined) {
                    viewer.resetNode(el);
                }
            });
        },

        resetNode: function (node: HTMLElement | null | undefined, keepAlbum?: boolean) {
            if (!node) return;
            delete node.IMGS_c;
            delete node.IMGS_c_resolved;
            delete node.IMGS_thumb;
            delete node.IMGS_thumb_ok;
            delete node.IMGS_SVG;
            delete node.IMGS_HD;
            delete node.IMGS_HD_stack;
            delete node.IMGS_fallback_zoom;
            delete (node as HTMLElement & { IMGS_ext?: unknown }).IMGS_ext;
            if (!keepAlbum) delete node.IMGS_album;
            if (node.localName !== "a") return;
            const childNodes = node.querySelectorAll<HTMLElement>(
                'img[src], :not(img)[style*="background-image"], b, i, u, strong, em, span, div, button'
            );
            if (childNodes.length)
                childNodes.forEach(function (el) {
                    if (el.IMGS_c) viewer.resetNode(el);
                });
        },

        getImages: function (el: ResolverTarget) {
            let child: ResolverTarget | null | undefined;
            let parentOrSib: ResolverTarget["parentNode"] | ResolverTarget | null | undefined;
            const isHTMLElement = Boolean(el && el instanceof win.HTMLElement);
            if (isHTMLElement)
                if ((el.childElementCount ?? 0) > 0 && (el.childElementCount ?? 0) < 3) {
                    child = el.firstElementChild;
                    if (
                        child &&
                        (child.childElementCount ?? 0) > 0 &&
                        (child.childElementCount ?? 0) < 4
                    )
                        if (child.firstElementChild?.localName === "img")
                            child = child.firstElementChild;
                        else if (child.lastElementChild?.localName === "img")
                            child = child.lastElementChild;
                    if (
                        child?.src &&
                        !/\S/.test(el.textContent ?? "") &&
                        el.offsetWidth - child.offsetWidth < 25 &&
                        el.offsetHeight - child.offsetHeight < 25
                    )
                        el = child;
                } else if (
                    !el.childElementCount &&
                    (el.parentNode?.childElementCount ?? Infinity) <= 5 &&
                    (el.localName === "img"
                        ? (el.src ?? "").lastIndexOf("data:", 0) === 0 ||
                          (el.naturalWidth ?? 0) < 3 ||
                          (el.naturalHeight ?? 0) < 3 ||
                          el.style.opacity === "0"
                        : !/\S/.test(el.textContent ?? "")) &&
                    !viewer.getBgUrl(el.style.backgroundImage)
                ) {
                    parentOrSib = el.previousElementSibling;
                    [
                        parentOrSib && parentOrSib.previousElementSibling,
                        parentOrSib,
                        el.nextElementSibling
                    ].some(function (sib) {
                        if (
                            sib &&
                            sib.localName === "img" &&
                            sib.offsetParent === el.offsetParent &&
                            Math.abs((sib.offsetLeft ?? 0) - el.offsetLeft) <= 10 &&
                            Math.abs((sib.offsetTop ?? 0) - el.offsetTop) <= 10 &&
                            Math.abs((sib.clientWidth ?? 0) - el.clientWidth) <= 30 &&
                            Math.abs((sib.clientHeight ?? 0) - el.clientHeight) <= 30
                        ) {
                            el = sib as ResolverTarget;
                            return true;
                        }
                    });
                }
            const [topWinW, topWinH] = getTopWinSize();
            if (el.clientWidth > topWinW * 0.8 && el.clientHeight > topWinH * 0.8) return null;
            const imgs: {
                imgSRC_o?: string | null;
                imgSRC?: string;
                imgBG_o?: string | null;
                imgBG?: string;
            } = { imgSRC_o: el.currentSrc || el.src || el.data || null };
            if (!imgs.imgSRC_o && el.localName === "image") {
                imgs.imgSRC_o = el.getAttributeNS("http://www.w3.org/1999/xlink", "href");
                if (imgs.imgSRC_o) imgs.imgSRC_o = viewer.normalizeURL(imgs.imgSRC_o);
                else delete imgs.imgSRC_o;
            }
            if (imgs.imgSRC_o) {
                if (!isHTMLElement) imgs.imgSRC_o = viewer.normalizeURL(imgs.imgSRC_o);
                else if (
                    ((el.naturalWidth ?? 0) > 0 && (el.naturalWidth ?? 0) < 3) ||
                    ((el.naturalHeight ?? 0) > 0 && (el.naturalHeight ?? 0) < 3)
                )
                    imgs.imgSRC_o = null;
                if (imgs.imgSRC_o) imgs.imgSRC = imgs.imgSRC_o.replace(viewer.rgxHTTPs, "");
            }
            if (!isHTMLElement) return imgs.imgSRC ? imgs : null;
            imgs.imgBG_o = viewer.getBgUrl(el.style.backgroundImage);
            if (!imgs.imgBG_o && el.parentNode) {
                parentOrSib = el.parentNode;
                const bgUrl = viewer.getBgUrl(parentOrSib.style?.backgroundImage ?? "");
                if (
                    parentOrSib.offsetParent === el.offsetParent &&
                    bgUrl &&
                    Math.abs((parentOrSib.offsetLeft ?? 0) - el.offsetLeft) <= 10 &&
                    Math.abs((parentOrSib.offsetTop ?? 0) - el.offsetTop) <= 10 &&
                    Math.abs((parentOrSib.clientWidth ?? 0) - el.clientWidth) <= 30 &&
                    Math.abs((parentOrSib.clientHeight ?? 0) - el.clientHeight) <= 30
                ) {
                    imgs.imgBG_o = bgUrl;
                }
            }
            if (!imgs.imgBG_o) return imgs.imgSRC ? imgs : null;
            const bgMatches = (imgs.imgBG_o ?? "").match(
                /\burl\(([^'")][^)]*|"[^"\\]+(?:\\.[^"\\]*)*|'[^'\\]+(?:\\.[^'\\]*)*)(?=['"]?\))/g
            );
            if (!bgMatches || bgMatches.length !== 1) return imgs.imgSRC ? imgs : null;
            const bgMatch = bgMatches[0];
            const normalizedBg = viewer.normalizeURL(bgMatch.slice(/'|"/.test(bgMatch[4]) ? 5 : 4));
            imgs.imgBG_o = normalizedBg;
            imgs.imgBG = normalizedBg.replace(viewer.rgxHTTPs, "");
            return imgs;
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
            if (typeof to === "function") viewer.node = trg;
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
                        const replaced = viewer._replace(rule, part, http, param, "", trg);
                        if (Array.isArray(replaced)) retArr = retArr.concat(replaced);
                        else retArr.push(replaced);
                    }
                    return retArr.length > 1 ? retArr : retArr[0];
                }
            }
            let result = rRaw;
            if (
                rule.dc &&
                ((param === "link" && rule.dc !== 2) || (param === "img" && rule.dc > 1))
            )
                result = decodeURIComponent(decodeURIComponent(result));
            const toStr = typeof to === "string" ? to : "";
            if (toStr[0] === "#" && result[0] !== "#") result = "#" + result.replace("#", "");
            result = viewer.httpPrepend(result, http);
            const firstHash = result.indexOf("#", 1);
            const secondHash = firstHash > 1 ? result.indexOf("#", firstHash + 1) : -1;
            let tokens: string[] | null = null;
            if (firstHash > 1 && secondHash > 1) {
                const tokenBlock = result.slice(firstHash, secondHash + 1);
                result = result.split(tokenBlock).join("#");
                tokens = tokenBlock.slice(1, -1).split(/ |%20/);
            }
            if (tokens) {
                if (result[0] === "#") {
                    result = result.slice(1);
                    addr = "#";
                } else addr = "";
                const expanded = tokens.map((tok) => addr + result.replace("#", tok));
                return expanded.length > 1 ? expanded : expanded[0];
            }
            return result;
        },
        replace: function (
            rule: ResolverSieveRule,
            addr: string,
            http: string,
            param: string,
            trg: HTMLElement & { IMGS_TRG?: HTMLElement }
        ) {
            let ret: unknown;
            if (viewer.toFunction(rule, "to") === false) return 1;
            if (trg.IMGS_TRG) trg = trg.IMGS_TRG;
            http = http.slice(0, http.length - addr.length);
            if (Array.isArray(rule.to)) {
                const arr: unknown[] = [];
                for (let index = 0; index < rule.to.length; ++index) {
                    const replaced = viewer._replace(rule, addr, http, param, rule.to[index], trg);
                    if (Array.isArray(replaced)) arr.push(...replaced);
                    else arr.push(replaced);
                }
                ret = arr;
            } else if (rule.to) ret = viewer._replace(rule, addr, http, param, rule.to, trg);
            else ret = viewer.httpPrepend(addr, http);
            return ret;
        },

        toFunction: function (rule: ResolverSieveRule, param: string, inline?: boolean) {
            if (
                typeof rule[param] !== "function" &&
                (inline ? /^:\s*\S/ : /^:\n\s*\S/).test(String(rule[param] ?? ""))
            ) {
                try {
                    rule[param] = Function(
                        (cfg.hz.debugRules ? "debugger;\n" : "") +
                            "var $ = arguments; " +
                            (inline ? "return " : "") +
                            String(rule[param]).slice(1)
                    ).bind(ruleHost);
                } catch (ex: unknown) {
                    const msg = ex instanceof Error ? ex.message : String(ex);
                    console.error(cfg.app?.name + ": " + param + " - " + msg);
                    if (cfg.hz.debugRules) viewer.showMsg("❌ " + msg);
                    return false;
                }
            }
        },

        httpPrepend: function (url: string, preDomain?: string) {
            if (preDomain)
                url = url.replace(/^(?!#?(?:https?:|\/\/|data:)|$)(#?)/, "$1" + preDomain);
            if (url[1] === "/")
                if (url[0] === "/") url = viewer.pageProtocol + url;
                else if (url[0] === "#" && url[2] === "/")
                    url = "#" + viewer.pageProtocol + url.slice(1);
            return url;
        },

        normalizeURL: function (url: string) {
            if (url[1] === "/" && url[0] === "/") url = viewer.pageProtocol + url;
            viewer.HLP!.href = url;
            return viewer.HLP!.href;
        },

        getBgUrl: function (str: string) {
            return /.*(url\(['"]?([^)]*?)['"]?\))/.exec(str)?.[1];
        },

        resolve: function (
            URL: string,
            rule: ResolverSieveRule,
            trg: ResolverTarget,
            nowait?: boolean
        ) {
            if (!trg || trg.IMGS_c) return false;
            if (
                trg.IMGS_c_resolved &&
                typeof (trg.IMGS_c_resolved as { URL?: unknown }).URL !== "string"
            )
                return false;
            URL = URL.replace(rgxHash, "");
            if (cache.hasAlbum(URL)) {
                trg.IMGS_album = URL;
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
                    viewer.onMessage({
                        cmd: "resolved",
                        id: viewer.resolving.push(trg) - 1,
                        m: false,
                        return_url: false,
                        params: params
                    });
                    return null;
                } else delete rule.skip_resolve;
            if (
                !cfg.hz.waitHide &&
                ((viewer.fireHide && viewer.state > 2) ||
                    viewer.state === 2 ||
                    (viewer.hideTime && Date.now() - viewer.hideTime < 200))
            )
                nowait = true;
            if (!viewer.resolve_delay) timers.clear("resolver");
            trg.IMGS_c_resolved = { URL: URL, params: params };
            timers.setTimeout(
                "resolver",
                function () {
                    Port.send({
                        cmd: "resolve",
                        url: URL,
                        params: params,
                        id: viewer.resolving.push(trg) - 1
                    });
                },
                viewer.resolve_delay || (nowait ? 50 : Math.max(50, cfg.hz.delay ?? 0))
            );
            return null;
        },

        find: function (trg: ResolverTarget, x?: number, y?: number, srcOnly?: boolean) {
            let index = 0,
                n: ResolverTarget | null = trg,
                ret: unknown = false,
                URL: string | [string | undefined, string | false | undefined] = "",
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
                    if (n.href === "") viewer.listen_attr_changes(n);
                    break;
                }
                n.href ||= "";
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
                            n.href ||= src;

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
                                    imgs = viewer.getImages(el, true);
                            }
                            if (viewer.TRG) (viewer.TRG as ResolverTarget).IMGS_MEDIA = el;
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
                    }
                    n.href = viewer.normalizeURL(n.href ?? "");
                }
                const urlStr = (n.href ?? "").replace(viewer.rgxHTTPs, "");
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
                        if (!imgs) imgs = viewer.getImages(trg);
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
                            win.location.href.replace(rgxHash, "") ===
                            (n.href ?? "").replace(rgxHash, "")
                        )
                            break;
                        if (viewer.toFunction(rule, "url", true) === false) return 1;
                        if (typeof rule.url === "function") viewer.node = trg;
                        const activeRx = (tmp_el ? rule.img : rule.link)!;
                        ret = rule.url ? urlStr.replace(activeRx, rule.url as string) : urlStr;
                        ret = viewer.resolve(
                            viewer.httpPrepend(
                                (ret as string) || urlStr,
                                (n.href ?? "").slice(0, (n.href ?? "").length - urlStr.length)
                            ),
                            {
                                id: index,
                                $: [n.href ?? ""].concat((urlStr.match(activeRx) || []).slice(1)),
                                loop_param: tmp_el ? "img" : "link",
                                skip_resolve: ret === ""
                            },
                            trg.IMGS_TRG || trg
                        );
                    } else
                        ret = viewer.replace(
                            rule,
                            urlStr,
                            n.href ?? "",
                            tmp_el ? "img" : "link",
                            trg
                        );
                    if (ret === 1) return 1;
                    else if (ret === 2) ret = false;
                    if (
                        typeof ret === "string" &&
                        n !== trg &&
                        /* access the attribute directly because src property could be missed in custom media elements (new reddit for example)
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
                imgs = viewer.getImages(trg) || imgs;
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
                                if (viewer.toFunction(rule, "url", true) === false) return 1;
                                if (typeof rule.url === "function") viewer.node = trg;
                                ret = urlMatch.replace(rule.img!, rule.url as string);
                                ret = viewer.resolve(
                                    viewer.httpPrepend(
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
                                    trg.IMGS_TRG || trg
                                );
                            } else ret = viewer.replace(rule, urlMatch, origUrl, "img", trg);
                            if (ret === 1) return 1;
                            else if (ret === 2) return false;
                            if (trg.nodeType === 1) {
                                attrModNode = trg;
                                if (cfg.hz.history) trg.IMGS_nohistory = true;
                            }
                            break;
                        }
                    }
                }
            }

            const urlToIgnore =
                (typeof URL === "string" ? URL : "") || (typeof ret === "string" ? ret : "");
            if (srcOnly) return urlToIgnore;
            if (isUrlIgnored(urlToIgnore)) return false;

            if (
                rule &&
                typeof rule === "object" &&
                rule.loop &&
                typeof ret === "string" &&
                rule.loop & (use_img ? 2 : 1)
            ) {
                if ((trg.nodeType !== 1 && ret === trg.href) || (trg.IMGS_loop_count ?? 0) > 5)
                    return false;
                const prevRet = ret;
                rule = prevRet;
                ret = viewer.find({
                    href: prevRet,
                    IMGS_TRG: trg.IMGS_TRG || trg,
                    IMGS_loop_count: 1 + (trg.IMGS_loop_count || 0)
                });
                if (ret) ret = Array.isArray(ret) ? ret.concat(prevRet) : [ret, prevRet];
                else if (ret !== null) ret = prevRet;
            }
            if (tmp_el === true) trg.IMGS_fallback_zoom = n?.href;
            if (ret && (typeof ret === "string" || Array.isArray(ret))) {
                const protoRx = /^https?:\/\//;
                const urls: [string | undefined, string | false | undefined] = [
                    n && n.href ? n.href.replace(protoRx, "") : undefined,
                    trg.nodeType === 1 &&
                        trg.src &&
                        trg.hasAttribute("src") &&
                        (trg.currentSrc || trg.src).replace(protoRx, "")
                ];
                URL = urls;
                const retArr = typeof ret === "string" ? [ret] : (ret as string[]);
                ret = retArr;
                for (index = 0; index < retArr.length; ++index) {
                    const url = retArr[index].replace(/^#?(https?:)?\/\//, "");
                    if (urls[1] === url) {
                        if (retArr[index][0] === "#") {
                            use_img = ret = false;
                            break;
                        }
                    } else if (urls[0] === url) continue;
                    if (tmp_el === true) tmp_el = 1;
                    else if (tmp_el === 1) retArr.splice(index--, 1);
                }
                if (Array.isArray(ret)) {
                    if (!ret.length)
                        if (trg.IMGS_fallback_zoom) {
                            ret = trg.IMGS_fallback_zoom;
                            delete trg.IMGS_fallback_zoom;
                        } else ret = false;
                    else if (ret.length === 1) ret = ret[0][0] === "#" ? ret[0].slice(1) : ret[0];
                }
            }
            if (trg.nodeType !== 1) return ret;
            imgFallbackCheck: if (trg.localName === "img" && trg.hasAttribute("src")) {
                if (ret)
                    if (ret === (trg.currentSrc || trg.src) && (!n || !n.href || n !== trg))
                        use_img = ret = false;
                    else if (typeof use_img === "number") use_img = 3;
                if (rgxIsSVG.test(trg.currentSrc || trg.src || "")) break imgFallbackCheck;
                if (trg.parentNode?.localName === "picture")
                    tmp_el = trg.parentNode.querySelectorAll("[srcset]");
                else if (trg.hasAttribute("srcset")) tmp_el = [trg];
                else tmp_el = [];
                rule = {
                    naturalWidth: trg.naturalWidth,
                    naturalHeight: trg.naturalHeight,
                    src: null
                };
                const srcsetEls = tmp_el as NodeListOf<Element> | Element[];
                const bestSrc = rule as {
                    naturalWidth: number;
                    naturalHeight: number;
                    src: string | null;
                };
                for (index = 0; index < srcsetEls.length; ++index) {
                    const srcsetList = (srcsetEls[index].getAttribute("srcset") ?? "")
                        .trim()
                        // split with ", ", to avoid issues with URIs containing commas
                        // .split(/\s*,\s*/);
                        .split(/,\s+/);
                    let srcIdx = srcsetList.length;
                    while (srcIdx--) {
                        const srcItem = srcsetList[srcIdx].trim().split(/\s+/);
                        if (srcItem.length !== 2) continue;
                        const descriptor = srcItem[1].slice(-1);
                        let widthVal: number;
                        if (descriptor === "x")
                            widthVal = (trg.naturalWidth ?? 0) * Number(srcItem[1].slice(0, -1));
                        else if (descriptor === "w") widthVal = parseInt(srcItem[1], 10);
                        else continue;
                        if (widthVal > bestSrc.naturalWidth) {
                            bestSrc.naturalWidth = widthVal;
                            viewer.HLP!.href = srcItem[0];
                            bestSrc.src = viewer.HLP!.href;
                        }
                    }
                }
                if (bestSrc.src && (trg.naturalWidth ?? 0) > 0)
                    bestSrc.naturalHeight *= bestSrc.naturalWidth / (trg.naturalWidth ?? 1);
                let chosenSrc: string | null = null;
                if (bestSrc.src && viewer.isEnlargeable(trg, bestSrc)) chosenSrc = bestSrc.src;
                else if (viewer.isEnlargeable(trg)) chosenSrc = trg.currentSrc || trg.src || null;
                let oParent: ResolverTarget | null = trg;
                index = 0;
                do {
                    if (oParent === doc.body || oParent.nodeType !== 1) break;
                    const cs = win.getComputedStyle(oParent);
                    if (cs.position === "fixed") break;
                    if (index === 0) continue;
                    if (cs.overflowY === "visible" && cs.overflowX === "visible") continue;
                    switch (cs.display) {
                        case "block":
                        case "inline-block":
                        case "flex":
                        case "inline-flex":
                        case "list-item":
                        case "table-caption":
                            break;
                        default:
                            continue;
                    }
                    if (chosenSrc) {
                        trg.IMGS_overflowParent = oParent;
                        break;
                    }
                    if (oParent.offsetWidth <= 32 || oParent.offsetHeight <= 32) continue;
                    if (!viewer.isEnlargeable(oParent, trg, true)) continue;
                    chosenSrc = trg.currentSrc || trg.src || null;
                    (trg as { IMGS_fallback_zoom?: unknown }).IMGS_fallback_zoom =
                        trg.IMGS_fallback_zoom ? [trg.IMGS_fallback_zoom, chosenSrc] : chosenSrc;
                    break;
                } while (++index < 5 && (oParent = oParent.parentNode as ResolverTarget | null));
                if (!chosenSrc) break imgFallbackCheck;
                attrModNode = trg;
                if (typeof ret === "object") {
                    if (trg.IMGS_fallback_zoom !== chosenSrc)
                        (trg as { IMGS_fallback_zoom?: unknown }).IMGS_fallback_zoom =
                            trg.IMGS_fallback_zoom
                                ? [trg.IMGS_fallback_zoom, chosenSrc]
                                : chosenSrc;
                } else if (ret) {
                    if (ret !== chosenSrc) ret = [ret, chosenSrc];
                } else {
                    ret = chosenSrc;
                    if (cfg.hz.history) trg.IMGS_nohistory = true;
                }
            }
            if (!ret && ret !== null) {
                if (attrModNode) viewer.listen_attr_changes(attrModNode);
                return ret;
            }
            if (use_img && imgs) {
                if (use_img === 2) trg.IMGS_thumb_ok = true;
                (trg as { IMGS_thumb?: unknown }).IMGS_thumb = imgs;
            } else if (use_img === 3) trg.IMGS_thumb = true;
            const linkText =
                n && n.href && n.localName === "a" ? (n.textContent || "").trim() : null;
            tmp_el = n && linkText === n.href ? null : linkText;
            index = 0;
            n = trg;
            do {
                if (
                    n.IMGS_caption ||
                    (n.title && (!trg.hasAttribute("src") || trg.src !== n.title))
                )
                    trg.IMGS_caption = n.IMGS_caption || n.title;
                if (index === 0 && (isDisabled() || cfg.hz.actTrigger === "0")) trg.title = "";
                if (trg.IMGS_caption) break;
            } while (
                ++index <= 5 &&
                (n = n.parentNode as ResolverTarget | null) &&
                n.nodeType === 1
            );
            if (!trg.IMGS_caption)
                if (trg.alt && trg.alt !== trg.src && trg.alt !== imgs) trg.IMGS_caption = trg.alt;
                else if (typeof tmp_el === "string" /* && cfg.hz.capLinkText */)
                    trg.IMGS_caption = tmp_el;
            if (trg.IMGS_caption)
                if (
                    /* (!cfg.hz.capLinkText && trg.IMGS_caption === tmp_el) || */ trg.IMGS_caption ===
                    trg.href
                )
                    delete trg.IMGS_caption;
                else viewer.prepareCaption(trg, trg.IMGS_caption);
            if (attrModNode) viewer.listen_attr_changes(attrModNode);
            return ret;
        }
    };
}
