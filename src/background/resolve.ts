import { dataUriToBuffer } from "data-uri-to-buffer";
import ipaddr from "ipaddr.js";
import { getDomain } from "tldts";
import type { RawSieveRule, ResolveParams } from "../types/config.ts";
import type { ResolvedContentMessage } from "../types/messages.ts";
import { hashSieveSource } from "../common/sieve-hash.ts";
import type { ServiceRuntimeState } from "../common/storage.ts";

export const RESOLVE_TIMEOUT_MS = 15_000;
export const MAX_RESOLVE_BYTES = 16 * 1024 * 1024;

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
        const replaced = source.replace(
            /(\\*)(\$(\d+))/g,
            (match: string, slashes: string, _token: string, idx: string) => {
                if (slashes.length % 2 === 1) return match;
                const idxNum = Number(idx);
                if (idxNum >= params.length) return match;
                const val = params[idxNum];
                return (
                    slashes +
                    (typeof val === "string" ? val.replace(/[/\\^$.+*?|(){}[\]-]/g, "\\$&") : "")
                );
            }
        );
        return typeof pattern === "string" ? replaced : RegExp(replaced, "i");
    });
}

export function extractResolvedMatch(
    body: string,
    patterns: Array<RegExp | string>,
    base: string,
    rule: RawSieveRule,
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

export function isBlockedResolveUrl(rawUrl: string): boolean {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return true;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
    if (!host) return true;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
        return true;
    }
    const bareHost = host.replace(/^\[|\]$/g, "");
    if (ipaddr.isValid(bareHost)) {
        const addr = ipaddr.process(bareHost);
        return addr.range() !== "unicast";
    }
    return false;
}

export function isSameSiteUrl(targetUrl: string, senderTabUrl?: string): boolean {
    if (!senderTabUrl) return false;
    try {
        const target = new URL(targetUrl);
        const sender = new URL(senderTabUrl);
        if (
            (target.protocol !== "http:" && target.protocol !== "https:") ||
            (sender.protocol !== "http:" && sender.protocol !== "https:")
        ) {
            return false;
        }
        if (target.protocol !== sender.protocol) return false;
        const targetSite = getDomain(target.hostname);
        const senderSite = getDomain(sender.hostname);
        if (targetSite && senderSite) {
            return targetSite === senderSite;
        }
        return target.origin === sender.origin;
    } catch {
        return false;
    }
}

export function decodeDataUri(rawUrl: string): string {
    const commaIdx = rawUrl.indexOf(",");
    if (commaIdx === -1) return "";
    const meta = rawUrl.slice(5, commaIdx);
    const metaParts = meta.split(";");
    const isBase64 = metaParts.some((part) => part.trim().toLowerCase() === "base64");
    const rawPayload = rawUrl.slice(commaIdx + 1);

    if (isBase64) {
        try {
            const explicitCharset = metaParts
                .find((part) => /^charset=/i.test(part.trim()))
                ?.trim()
                .slice(8);
            const normalized = `data:${metaParts.map((p) => (p.trim().toLowerCase() === "base64" ? "base64" : p)).join(";")},${rawPayload}`;
            const parsed = dataUriToBuffer(normalized);
            let decoder: TextDecoder;
            try {
                decoder = new TextDecoder(explicitCharset || "utf-8");
            } catch {
                decoder = new TextDecoder("utf-8");
            }
            return decoder.decode(parsed.buffer);
        } catch {
            return rawPayload;
        }
    }

    try {
        return decodeURIComponent(rawPayload);
    } catch {
        // Keep raw payload if percent-encoding is malformed.
        return rawPayload;
    }
}

async function readResponseTextLimited(resp: Response, maxBytes: number): Promise<string> {
    const rawLength = resp.headers.get("Content-Length");
    const contentLength = rawLength === null || rawLength === "" ? NaN : Number(rawLength);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        await resp.body?.cancel?.();
        throw new Error(`Resolve response exceeded ${maxBytes} bytes`);
    }
    if (!resp.body || typeof resp.body.getReader !== "function") {
        const text = await resp.text();
        if (text.length > maxBytes) {
            throw new Error(`Resolve response exceeded ${maxBytes} bytes`);
        }
        return text;
    }
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel();
                throw new Error(`Resolve response exceeded ${maxBytes} bytes`);
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder().decode(merged);
}

export function handleResolve(
    msg: { id: number; url?: string; params?: unknown },
    postMessage: ((response?: unknown) => void) | undefined,
    state: ServiceRuntimeState,
    senderTabUrl?: string
): boolean | undefined {
    const params = msg.params as ResolveParams;
    const data: ResolvedContentMessage = {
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

    function applyRuleToBody(body: string, base: string, logNoMatch: boolean): void {
        const patterns = interpolateResPatterns(state.cachedSieveRes[data.params.rule.id], {
            ...data.params,
            length: data.params.length ?? 0
        });
        const outcome = extractResolvedMatch(
            body,
            patterns,
            base,
            rule!,
            data.params.rule.loop_param
        );
        if (outcome.matched) {
            data.m = outcome.value;
        } else if (logNoMatch) {
            console.info(
                chrome.runtime.getManifest().name + ": no match for " + data.params.rule.id
            );
        }
        postMessage?.(data);
    }

    function finalize(): boolean | undefined {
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

        if (/^data:/i.test(resolvedUrl)) {
            const body = decodeDataUri(resolvedUrl);
            const base = resolvedUrl.replace(/(\/)[^/]*(?:[?#].*)*$/, "$1");
            if (rule!.res === 1) {
                data.m = true;
                data.params._ = body;
                data.params.base = base;
                data.params.url = [resolvedUrl, postData ?? ""];
            } else if (state.cachedSieveRes[data.params.rule.id]) {
                applyRuleToBody(body, base, false);
                return undefined;
            }
            postMessage?.(data);
            return undefined;
        }

        if (isBlockedResolveUrl(resolvedUrl)) {
            console.warn(
                chrome.runtime.getManifest().name + ": blocked resolve URL " + resolvedUrl
            );
            postMessage?.(data);
            return undefined;
        }

        if (rule!.res === 1) {
            data.m = true;
            data.params._ = "";
            data.params.url = [resolvedUrl, postData ?? ""];
        }

        const useCred = !postData && Boolean(rule!.cred);
        const credentials: RequestCredentials =
            isSameSiteUrl(resolvedUrl, senderTabUrl) || useCred ? "include" : "omit";
        const signal =
            typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
                ? AbortSignal.timeout(RESOLVE_TIMEOUT_MS)
                : undefined;
        const headers: Record<string, string> = postData
            ? { "Content-Type": "application/x-www-form-urlencoded" }
            : useCred
              ? { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }
              : {};

        fetch(resolvedUrl, {
            method: postData ? "POST" : "GET",
            body: postData,
            credentials,
            referrerPolicy: "no-referrer",
            signal,
            headers
        })
            .then((fetchResp) => {
                if (fetchResp.url && isBlockedResolveUrl(fetchResp.url)) {
                    console.warn(
                        chrome.runtime.getManifest().name +
                            ": blocked redirected resolve URL " +
                            fetchResp.url
                    );
                    data.m = null;
                    postMessage?.(data);
                    return null;
                }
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
                return readResponseTextLimited(fetchResp, MAX_RESOLVE_BYTES);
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

                if (rule!.res === 1) {
                    data.params._ = body;
                    data.params.base = base.replace(/(\/)[^/]*(?:[?#].*)*$/, "$1");
                    postMessage?.(data);
                    return;
                }

                applyRuleToBody(body, base, true);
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

    if (data.params.rule.req_res) {
        const rawRes = state.cachedSieveRes[data.params.rule.id];
        if (typeof rawRes === "string" && state.cachedPrefs.hz?.asyncRules) {
            void hashSieveSource(rawRes)
                .then((hash) => {
                    const precompiled = state.sieveAsync[hash];
                    if (precompiled) {
                        data.params.rule.req_res = precompiled;
                        data.params.rule.req_res_async = true;
                    } else {
                        data.params.rule.req_res = rawRes;
                        delete data.params.rule.req_res_async;
                    }
                })
                .catch(() => {
                    data.params.rule.req_res = rawRes;
                    delete data.params.rule.req_res_async;
                })
                .then(() => {
                    finalize();
                });
            return true;
        }
        data.params.rule.req_res = rawRes;
        delete data.params.rule.req_res_async;
    }
    return finalize();
}
