"use strict";

/**
 * Pure URL, token-expansion, srcset, and deduplication helpers used by resolver.ts.
 * Zero DOM/window/chrome dependencies so they can be unit tested directly.
 */

export function httpPrepend(url: string, protocol: string, preDomain?: string): string {
    if (preDomain) {
        url = url.replace(/^(?!#?(?:https?:|\/\/|data:)|$)(#?)/, "$1" + preDomain);
    }
    if (url[1] === "/") {
        if (url[0] === "/") {
            url = protocol + url;
        } else if (url[0] === "#" && url[2] === "/") {
            url = "#" + protocol + url.slice(1);
        }
    }
    return url;
}

export function decodeIfEnabled(value: string, dc: number | undefined, param: string): string {
    if (dc && ((param === "link" && dc !== 2) || (param === "img" && dc > 1))) {
        return decodeURIComponent(decodeURIComponent(value));
    }
    return value;
}

export function expandHashTokens(inputUrl: string): string | string[] {
    let url = inputUrl;
    const firstHash = url.indexOf("#", 1);
    const secondHash = firstHash > 1 ? url.indexOf("#", firstHash + 1) : -1;
    if (firstHash <= 1 || secondHash <= 1) {
        return url;
    }
    const tokenBlock = url.slice(firstHash, secondHash + 1);
    url = url.split(tokenBlock).join("#");
    const tokens = tokenBlock.slice(1, -1).split(/ |%20/);
    let prefix = "";
    if (url[0] === "#") {
        url = url.slice(1);
        prefix = "#";
    }
    const expanded = tokens.map((token) => prefix + url.replace("#", token));
    return expanded.length > 1 ? expanded : expanded[0];
}

export interface SrcsetCandidate {
    url: string;
    width: number;
}

export function parseSrcsetCandidates(srcset: string, baseNaturalWidth: number): SrcsetCandidate[] {
    const candidates: SrcsetCandidate[] = [];
    // Split with ", " to avoid breaking URIs containing commas.
    const srcsetList = srcset.trim().split(/,\s+/);
    let srcIdx = srcsetList.length;
    while (srcIdx--) {
        const srcItem = srcsetList[srcIdx].trim().split(/\s+/);
        if (srcItem.length !== 2) continue;
        const descriptor = srcItem[1].slice(-1);
        let widthVal: number;
        if (descriptor === "x") {
            widthVal = baseNaturalWidth * Number(srcItem[1].slice(0, -1));
        } else if (descriptor === "w") {
            widthVal = parseInt(srcItem[1], 10);
        } else {
            continue;
        }
        candidates.push({ url: srcItem[0], width: widthVal });
    }
    return candidates;
}

export function dedupeResolvedUrls(
    rawUrls: string[],
    pageHref: string | undefined,
    imgSrc: string | false | undefined,
    initialFallbackFlag: unknown,
    fallbackZoom: unknown
): {
    result: string | string[] | false;
    fallbackFlag: unknown;
    aborted: boolean;
    clearFallbackZoom: boolean;
} {
    const urls = rawUrls;
    let fallbackFlag = initialFallbackFlag;
    let aborted = false;

    for (let index = 0; index < urls.length; ++index) {
        const normalized = urls[index].replace(/^#?(https?:)?\/\//, "");
        if (imgSrc === normalized) {
            if (urls[index][0] === "#") {
                aborted = true;
                break;
            }
        } else if (pageHref === normalized) {
            continue;
        }
        if (fallbackFlag === true) {
            fallbackFlag = 1;
        } else if (fallbackFlag === 1) {
            urls.splice(index--, 1);
        }
    }

    if (aborted) {
        return { result: false, fallbackFlag, aborted: true, clearFallbackZoom: false };
    }
    if (!urls.length) {
        if (fallbackZoom) {
            return {
                result: fallbackZoom as string | string[] | false,
                fallbackFlag,
                aborted: false,
                clearFallbackZoom: true
            };
        }
        return { result: false, fallbackFlag, aborted: false, clearFallbackZoom: false };
    }
    if (urls.length === 1) {
        const single = urls[0][0] === "#" ? urls[0].slice(1) : urls[0];
        return { result: single, fallbackFlag, aborted: false, clearFallbackZoom: false };
    }
    return { result: urls, fallbackFlag, aborted: false, clearFallbackZoom: false };
}
