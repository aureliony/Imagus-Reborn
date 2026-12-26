"use strict";

export type ResolverSieveRule = Record<string, unknown> & {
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

export type ResolverTarget = HTMLElement & {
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

export interface ExtractedImages {
    imgSRC_o?: string | null;
    imgSRC?: string;
    imgBG_o?: string | null;
    imgBG?: string;
}

export function getBgUrl(str: string): string | undefined {
    return /.*(url\(['"]?([^)]*?)['"]?\))/.exec(str)?.[1];
}

export function resetNode(node: HTMLElement | null | undefined, keepAlbum?: boolean): void {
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
    if (childNodes.length) {
        childNodes.forEach(function (el) {
            if (el.IMGS_c) resetNode(el);
        });
    }
}

export function resetAllNodes(doc: Document): void {
    const nodes = doc.querySelectorAll<HTMLElement>(
        'a, img[src], :not(img)[style*="background-image"], a, b, i, u, strong, em, span, div, button'
    );
    nodes.forEach(function (el) {
        if (el.IMGS_c !== undefined || el.IMGS_c_resolved !== undefined) {
            resetNode(el);
        }
    });
}

export function extractElementImages(
    initialEl: ResolverTarget,
    {
        win,
        getTopWinSize,
        normalizeURL,
        rgxHTTPs
    }: {
        win: Window & typeof globalThis;
        getTopWinSize: () => [number, number];
        normalizeURL: (url: string) => string;
        rgxHTTPs: RegExp;
    }
): ExtractedImages | null {
    let el = initialEl;
    let child: ResolverTarget | null | undefined;
    let parentOrSib: ResolverTarget["parentNode"] | ResolverTarget | null | undefined;
    const isHTMLElement = Boolean(el && el instanceof win.HTMLElement);
    if (isHTMLElement) {
        if ((el.childElementCount ?? 0) > 0 && (el.childElementCount ?? 0) < 3) {
            child = el.firstElementChild;
            if (child && (child.childElementCount ?? 0) > 0 && (child.childElementCount ?? 0) < 4) {
                if (child.firstElementChild?.localName === "img") {
                    child = child.firstElementChild;
                } else if (child.lastElementChild?.localName === "img") {
                    child = child.lastElementChild;
                }
            }
            if (
                child?.src &&
                !/\S/.test(el.textContent ?? "") &&
                el.offsetWidth - child.offsetWidth < 25 &&
                el.offsetHeight - child.offsetHeight < 25
            ) {
                el = child;
            }
        } else if (
            !el.childElementCount &&
            (el.parentNode?.childElementCount ?? Infinity) <= 5 &&
            (el.localName === "img"
                ? (el.src ?? "").lastIndexOf("data:", 0) === 0 ||
                  (el.naturalWidth ?? 0) < 3 ||
                  (el.naturalHeight ?? 0) < 3 ||
                  el.style.opacity === "0"
                : !/\S/.test(el.textContent ?? "")) &&
            !getBgUrl(el.style.backgroundImage)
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
    }
    const [topWinW, topWinH] = getTopWinSize();
    if (el.clientWidth > topWinW * 0.8 && el.clientHeight > topWinH * 0.8) return null;
    const imgs: ExtractedImages = { imgSRC_o: el.currentSrc || el.src || el.data || null };
    if (!imgs.imgSRC_o && el.localName === "image") {
        imgs.imgSRC_o = el.getAttributeNS("http://www.w3.org/1999/xlink", "href");
        if (imgs.imgSRC_o) imgs.imgSRC_o = normalizeURL(imgs.imgSRC_o);
        else delete imgs.imgSRC_o;
    }
    if (imgs.imgSRC_o) {
        if (!isHTMLElement) imgs.imgSRC_o = normalizeURL(imgs.imgSRC_o);
        else if (
            ((el.naturalWidth ?? 0) > 0 && (el.naturalWidth ?? 0) < 3) ||
            ((el.naturalHeight ?? 0) > 0 && (el.naturalHeight ?? 0) < 3)
        ) {
            imgs.imgSRC_o = null;
        }
        if (imgs.imgSRC_o) imgs.imgSRC = imgs.imgSRC_o.replace(rgxHTTPs, "");
    }
    if (!isHTMLElement) return imgs.imgSRC ? imgs : null;
    imgs.imgBG_o = getBgUrl(el.style.backgroundImage);
    if (!imgs.imgBG_o && el.parentNode) {
        parentOrSib = el.parentNode;
        const bgUrl = getBgUrl(parentOrSib.style?.backgroundImage ?? "");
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
    const normalizedBg = normalizeURL(bgMatch.slice(/'|"/.test(bgMatch[4]) ? 5 : 4));
    imgs.imgBG_o = normalizedBg;
    imgs.imgBG = normalizedBg.replace(rgxHTTPs, "");
    return imgs;
}

export function findOverflowParent(
    trg: ResolverTarget,
    {
        doc,
        win,
        hasChosenSrc,
        isEnlargeable
    }: {
        doc: Document;
        win: Window & typeof globalThis;
        hasChosenSrc: boolean;
        isEnlargeable: (img: unknown, src?: unknown, isContainer?: boolean) => boolean;
    }
): { overflowParent?: ResolverTarget; useFallback: boolean } {
    let oParent: ResolverTarget | null = trg;
    let index = 0;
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
        if (hasChosenSrc) {
            return { overflowParent: oParent, useFallback: false };
        }
        if (oParent.offsetWidth <= 32 || oParent.offsetHeight <= 32) continue;
        if (!isEnlargeable(oParent, trg, true)) continue;
        return { useFallback: true };
    } while (++index < 5 && (oParent = oParent.parentNode as ResolverTarget | null));
    return { useFallback: false };
}
