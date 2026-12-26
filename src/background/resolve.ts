"use strict";

import type { ServiceRuntimeState, ServiceSieveRule } from "./storage.ts";

export interface ResolveParams {
    rule: {
        id: number;
        req_res?: unknown;
        skip_resolve?: boolean;
        loop_param?: string;
    };
    url?: string[];
    length: number;
    _?: string;
    base?: string;
    [key: string | number]: unknown;
}

export interface ResolvedPayload {
    cmd: "resolved";
    id: unknown;
    m: unknown;
    noloop?: boolean;
    params: ResolveParams;
}

export function withBaseURI(base: string, relative: string, secure?: boolean): string {
    if (relative[0] === "/" && relative[1] === "/") {
        return secure ? base.slice(0, base.indexOf(":") + 1) + relative : relative;
    } else if (/^[\w-]{2,20}:/i.test(relative)) {
        return relative;
    } else {
        if (/^[\w-]{2,20}:\/\/[^/]+$/i.test(base)) {
            base += "/";
        }
        const regex = relative[0] === "/" ? /(\/\/[^/]+)\/.*/ : /(\/)[^/]*(?:[?#].*)?$/;
        return base.replace(regex, "$1") + relative;
    }
}

export function interpolateResPatterns(
    rawPatterns: unknown,
    params: Record<string | number, unknown> & { length: number }
): Array<RegExp | string> {
    const patternList = (Array.isArray(rawPatterns) ? rawPatterns : [rawPatterns]) as Array<
        RegExp | string
    >;
    return patternList.map((pattern: RegExp | string) => {
        const source = typeof pattern === "string" ? pattern : pattern.source;
        if (!source.includes("$")) return pattern;
        const groupCount = params.length;
        const groupIndices = Array.from({ length: groupCount }, (_, index) => index).join("|");
        const groupRx = RegExp("([^\\\\]?)\\$(" + groupIndices + ")", "gi");
        const replaced = groupRx.test(source)
            ? source.replace(groupRx, (match: string, pre: string, idx: string) => {
                  const idxNum = Number(idx);
                  const val = params[idxNum];
                  return idxNum < params.length && pre !== "\\"
                      ? pre +
                            (typeof val === "string"
                                ? val.replace(/[/\\^$.+*?|(){}[\]-]/g, "\\$&")
                                : "")
                      : match;
              })
            : source;
        return typeof pattern === "string" ? replaced : RegExp(replaced, "i");
    });
}

export function extractResolvedMatch(
    body: string,
    patterns: Array<RegExp | string>,
    base: string,
    rule: ServiceSieveRule,
    loopParam?: string
): { matched: boolean; value: unknown } {
    const match = (patterns[0] as RegExp).exec(body);
    if (!match) {
        return { matched: false, value: null };
    }
    let matchedUrl = match[1] ?? match[0];
    if (
        rule.dc &&
        (("link" === loopParam && rule.dc !== 2) || ("img" === loopParam && rule.dc > 1))
    ) {
        try {
            matchedUrl = decodeURIComponent(decodeURIComponent(matchedUrl));
        } catch {
            // Keep original value if percent-encoding is malformed.
        }
    }
    const resolvedUrl = withBaseURI(base, matchedUrl.replace(/&amp;/g, "&"));
    let capMatch: string[] | null = null;
    if (match[2]) {
        capMatch = match.slice(1);
    } else if (patterns[1]) {
        capMatch = (patterns[1] as RegExp).exec(body);
    }
    if (capMatch) {
        return {
            matched: true,
            value: [
                resolvedUrl,
                capMatch.filter((val: unknown, idx: number) => idx && val).join(" - ")
            ]
        };
    }
    return { matched: true, value: resolvedUrl };
}

export function handleResolve(
    msg: { id?: unknown; url?: string; params?: unknown },
    postMessage: ((response?: unknown) => void) | undefined,
    state: ServiceRuntimeState
): boolean | undefined {
    const params = msg.params as ResolveParams;
    const data: ResolvedPayload = {
        cmd: "resolved",
        id: msg.id,
        m: null,
        params
    };
    const rule = state.cachedPrefs.sieve?.[data.params.rule.id];
    if (!rule) {
        postMessage?.(data);
        return undefined;
    }

    if (data.params.rule.req_res) {
        data.params.rule.req_res = state.cachedSieveRes[data.params.rule.id];
    }
    if (data.params.rule.skip_resolve) {
        data.params.url = [""];
        postMessage?.(data);
        return undefined;
    }

    const urlParts = /([^\s]+)(?: +:(.+)?)?/.exec(msg.url ?? "");
    if (!urlParts) {
        postMessage?.(data);
        return undefined;
    }
    const resolvedUrl = urlParts[1];
    msg.url = resolvedUrl;
    const postData = urlParts[2] || null;

    if (rule.res === 1) {
        data.m = true;
        data.params._ = "";
        data.params.url = [resolvedUrl, postData ?? ""];
    }

    fetch(resolvedUrl, {
        method: postData ? "POST" : "GET",
        body: postData,
        headers: postData ? { "Content-Type": "application/x-www-form-urlencoded" } : {}
    })
        .then((fetchResp) => {
            const contentType = fetchResp.headers.get("Content-Type");
            if (/^(image|video|audio)\//i.test(contentType || "")) {
                data.m = resolvedUrl;
                data.noloop = true;
                console.warn(
                    chrome.runtime.getManifest().name +
                        ": rule " +
                        data.params.rule.id +
                        " matched against an image file"
                );
                postMessage?.(data);
                return null;
            }
            return fetchResp.text();
        })
        .then((body) => {
            if (body === null) return;
            let base = body.slice(0, 4096);
            const baseHrefMatch = /<base\s+href\s*=\s*("[^"]+"|'[^']+')/.exec(base);
            base = baseHrefMatch
                ? withBaseURI(
                      resolvedUrl,
                      baseHrefMatch[1].slice(1, -1).replace(/&amp;/g, "&"),
                      true
                  )
                : resolvedUrl;

            if (rule.res === 1) {
                data.params._ = body;
                data.params.base = base.replace(/(\/)[^/]*(?:[?#].*)*$/, "$1");
                postMessage?.(data);
                return;
            }

            const patterns = interpolateResPatterns(
                state.cachedSieveRes[data.params.rule.id],
                data.params
            );
            const outcome = extractResolvedMatch(
                body,
                patterns,
                base,
                rule,
                data.params.rule.loop_param
            );
            if (outcome.matched) {
                data.m = outcome.value;
            } else {
                console.info(
                    chrome.runtime.getManifest().name + ": no match for " + data.params.rule.id
                );
            }
            postMessage?.(data);
        })
        .catch((err) => {
            console.warn(
                chrome.runtime.getManifest().name + ": resolve failed for " + resolvedUrl,
                err
            );
            postMessage?.(data);
        });
    return true;
}
