"use strict";

import { DOM_IDS } from "../ui/dom-tokens.ts";
import type { IframeRewriteRule } from "../../types/config.ts";
import type { AlbumEntry } from "../../types/viewer.ts";

export type ExtensionTag =
    | { type: "videojs"; url: string }
    | { type: "iframe"; url: string }
    | { type: "sidebar"; html: string }
    | { type: "banner"; url: string; text: string }
    | { type: "" };

export interface ParsedExtensionCaption {
    tags: ExtensionTag[];
    caption: string;
    videojsUrl?: string;
    iframeUrl?: string;
    sidebar?: string;
    banner?: { url: string; text: string };
}

export const DEFAULT_EXT_SVG_PLACEHOLDER =
    'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"></svg>';

const IFRAME_PLACEHOLDER_HEIGHTS = [1440, 1080, 720, 360];

export function createExtSvgPlaceholder(viewportHeight?: number): string {
    const vh = typeof viewportHeight === "number" && viewportHeight > 0 ? viewportHeight : 0;
    const height = IFRAME_PLACEHOLDER_HEIGHTS.find((h) => h <= vh) ?? 360;
    const width = Math.round((height / 9) * 16);
    return `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"></svg>`;
}

const EXT_OPEN_RE = /<imagus-extension\b/gi;
const EXT_CLOSE_RE = /<\/imagus-extension\s*>/i;
const EXT_DETECT_RE = /<imagus-extension\b/i;

const ALLOWED_SIDEBAR_TAGS = new Set([
    "div",
    "p",
    "span",
    "b",
    "i",
    "em",
    "strong",
    "u",
    "s",
    "small",
    "big",
    "sub",
    "sup",
    "h1",
    "h2",
    "h3",
    "h4",
    "br",
    "hr",
    "ul",
    "ol",
    "li",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "progress",
    "a",
    "img",
    "style"
]);

const DROP_WITH_CONTENT_TAGS = new Set([
    "script",
    "noscript",
    "template",
    "object",
    "embed",
    "iframe",
    "svg",
    "math",
    "form",
    "input",
    "textarea",
    "select",
    "button",
    "head",
    "meta",
    "link",
    "base",
    "title"
]);

const SAFE_ID_RE = /^ds_[\w-]+$/;
const SAFE_CLASS_RE = /^[\w\s-]+$/;
const NUMERIC_RE = /^\d+(?:\.\d+)?$/;

const UNSAFE_CSS_VALUE_RE =
    /url\s*\(|expression\s*\(|behavior\s*:|-moz-binding|javascript\s*:|vbscript\s*:|@import|\\/i;
const UNSAFE_AT_RULE_RE =
    /^@(?:import|charset|namespace|font-face|keyframes|-webkit-keyframes|property|layer|page|scope)\b/i;

export function isExtensionUrl(value: unknown): boolean {
    return typeof value === "string" && value.trim().toLowerCase() === "imagus://extension";
}

export function hasExtensionTags(text: unknown): boolean {
    return typeof text === "string" && EXT_DETECT_RE.test(text);
}

/**
 * Normalizes and allows only http: / https: URLs.
 * Protocol-relative URLs (//host/...) are upgraded to https://host/...
 */
export function sanitizeSafeUrl(raw: string | undefined | null): string | null {
    if (typeof raw !== "string") return null;
    // Strip ASCII control characters and surrounding whitespace
    // eslint-disable-next-line no-control-regex
    let cleaned = raw.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
    if (!cleaned) return null;
    if (cleaned.startsWith("//")) {
        cleaned = "https:" + cleaned;
    }
    if (!/^https?:\/\//i.test(cleaned)) {
        return null;
    }
    try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return cleaned;
    } catch {
        return null;
    }
}

interface CompiledIframeRewriteRule {
    hostRe: RegExp;
    idRe: RegExp;
    startRe: RegExp | null;
    defaultStart: string;
    embedTemplate: string;
    redirectVideojs: boolean;
}

let cachedDefaultRewrites: CompiledIframeRewriteRule[] | null = null;

function compileIframeRewriteRules(
    rules: readonly IframeRewriteRule[]
): CompiledIframeRewriteRule[] {
    return rules.map((rule) => ({
        hostRe: new RegExp(rule.hostPattern, "i"),
        idRe: new RegExp(rule.idPattern),
        startRe: rule.startPattern ? new RegExp(rule.startPattern) : null,
        defaultStart: rule.defaultStart ?? "0",
        embedTemplate: rule.embedTemplate,
        redirectVideojs: Boolean(rule.redirectVideojs)
    }));
}

function getDefaultIframeRewrites(): CompiledIframeRewriteRule[] {
    if (!cachedDefaultRewrites) {
        const raw =
            typeof __IMAGUS_IFRAME_REWRITES__ !== "undefined" &&
            Array.isArray(__IMAGUS_IFRAME_REWRITES__)
                ? __IMAGUS_IFRAME_REWRITES__
                : [];
        cachedDefaultRewrites = compileIframeRewriteRules(raw);
    }
    return cachedDefaultRewrites;
}

function resolveIframeRewrites(rules?: readonly IframeRewriteRule[]): CompiledIframeRewriteRule[] {
    return rules ? compileIframeRewriteRules(rules) : getDefaultIframeRewrites();
}

function applyIframeRewrite(
    safeUrl: string,
    rules: CompiledIframeRewriteRule[],
    videojsOnly = false
): string | null {
    for (const rule of rules) {
        if (videojsOnly && !rule.redirectVideojs) continue;
        if (!rule.hostRe.test(safeUrl)) continue;
        const idMatch = rule.idRe.exec(safeUrl);
        if (!idMatch?.[1]) continue;
        const start = (rule.startRe && rule.startRe.exec(safeUrl)?.[1]) || rule.defaultStart;
        return rule.embedTemplate
            .replaceAll("{id}", () => idMatch[1])
            .replaceAll("{start}", () => encodeURIComponent(start));
    }
    return null;
}

/**
 * Normalizes an iframe URL using configured build-time rewrite rules
 * (e.g. watch/short links converted into embed URLs).
 */
export function normalizeIframeUrl(
    rawUrl: string | undefined | null,
    rules?: readonly IframeRewriteRule[]
): string | null {
    const safe = sanitizeSafeUrl(rawUrl);
    if (!safe) return null;
    return applyIframeRewrite(safe, resolveIframeRewrites(rules)) ?? safe;
}

/**
 * Parses attributes from an `<imagus-extension ...>` opening tag directly so
 * raw unescaped `&` in sieve-generated `url="..."` values are never mangled
 * into HTML5 named character references.
 */
function parseOpeningAttrs(attrStr: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    let i = 0;
    const len = attrStr.length;

    while (i < len) {
        while (i < len && /\s/.test(attrStr[i])) i++;
        if (i >= len) break;

        const nameStart = i;
        while (i < len && /[a-zA-Z0-9_-]/.test(attrStr[i])) i++;
        const name = attrStr.slice(nameStart, i).toLowerCase();
        if (!name) {
            i++;
            continue;
        }

        while (i < len && /\s/.test(attrStr[i])) i++;
        if (attrStr[i] !== "=") {
            attrs[name] = "";
            continue;
        }
        i++;
        while (i < len && /\s/.test(attrStr[i])) i++;

        let value = "";
        if (attrStr[i] === '"' || attrStr[i] === "'") {
            const quote = attrStr[i++];
            const valStart = i;
            while (i < len) {
                if (attrStr[i] === quote) {
                    const rest = attrStr.slice(i + 1);
                    // Handle rare unescaped quotes inside attribute values by closing
                    // only at end-of-tag or before whitespace + another known attr.
                    if (
                        rest.length === 0 ||
                        /^\s*$/.test(rest) ||
                        /^\s+(?:type|url|text|custom-style)\s*=/i.test(rest)
                    ) {
                        break;
                    }
                }
                i++;
            }
            value = attrStr.slice(valStart, i);
            if (attrStr[i] === quote) i++;
        } else {
            const valStart = i;
            while (i < len && !/\s/.test(attrStr[i])) i++;
            value = attrStr.slice(valStart, i);
        }
        attrs[name] = value;
    }

    return attrs;
}

/**
 * Finds the index of the `>` closing an `<imagus-extension ...>` opening tag,
 * ignoring `>` inside quoted attribute values (e.g. IMDb banner's `text="...<br>..."`).
 */
function findOpeningTagEnd(input: string, fromIndex: number): number {
    let quote: string | null = null;
    for (let i = fromIndex; i < input.length; i++) {
        const ch = input[i];
        if (quote) {
            if (ch === quote) {
                const rest = input.slice(i + 1);
                if (
                    rest.length === 0 ||
                    /^\s*(?:>|(?:type|url|text|custom-style)\s*=)/i.test(rest)
                ) {
                    quote = null;
                }
            }
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === ">") {
            return i;
        }
    }
    return -1;
}

/**
 * Extracts all `<imagus-extension ...>...</imagus-extension>` tags from a caption string
 * without using innerHTML/DOMParser on the outer tag markup.
 */
export function parseExtensionTags(
    rawCaption: string,
    rewriteRules?: readonly IframeRewriteRule[]
): ParsedExtensionCaption | null {
    if (typeof rawCaption !== "string" || !EXT_DETECT_RE.test(rawCaption)) {
        return null;
    }

    const compiledRewrites = resolveIframeRewrites(rewriteRules);

    const tags: ExtensionTag[] = [];
    let videojsUrl: string | undefined;
    let iframeUrl: string | undefined;
    let sidebar: string | undefined;
    let banner: { url: string; text: string } | undefined;

    let caption = "";
    let cursor = 0;

    while (cursor < rawCaption.length) {
        EXT_OPEN_RE.lastIndex = cursor;
        const openMatch = EXT_OPEN_RE.exec(rawCaption);
        if (!openMatch) {
            caption += rawCaption.slice(cursor);
            break;
        }

        const attrStart = openMatch.index + openMatch[0].length;
        const openEnd = findOpeningTagEnd(rawCaption, attrStart);
        if (openEnd === -1) {
            caption += rawCaption.slice(cursor);
            break;
        }

        const closeRel = EXT_CLOSE_RE.exec(rawCaption.slice(openEnd + 1));
        if (!closeRel) {
            caption += rawCaption.slice(cursor);
            break;
        }

        caption += rawCaption.slice(cursor, openMatch.index);

        const attrStr = rawCaption.slice(attrStart, openEnd);
        const body = rawCaption.slice(openEnd + 1, openEnd + 1 + closeRel.index);
        cursor = openEnd + 1 + closeRel.index + closeRel[0].length;

        const attrs = parseOpeningAttrs(attrStr);
        const type = (attrs.type ?? "").trim().toLowerCase();

        switch (type) {
            case "videojs": {
                const rawUrl = (attrs.url ?? "").trim();
                const safeUrl = sanitizeSafeUrl(rawUrl);
                if (safeUrl) {
                    videojsUrl = safeUrl;
                    tags.push({ type: "videojs", url: safeUrl });
                } else {
                    tags.push({ type: "videojs", url: "" });
                }
                break;
            }
            case "iframe": {
                const safeUrl = normalizeIframeUrl(attrs.url, rewriteRules);
                if (safeUrl) {
                    iframeUrl = safeUrl;
                    tags.push({ type: "iframe", url: safeUrl });
                }
                break;
            }
            case "sidebar": {
                sidebar = body;
                tags.push({ type: "sidebar", html: body });
                break;
            }
            case "banner": {
                const safeUrl = sanitizeSafeUrl(attrs.url);
                const text = attrs.text ?? "";
                if (safeUrl) {
                    banner = { url: safeUrl, text };
                    tags.push({ type: "banner", url: safeUrl, text });
                }
                break;
            }
            case "": {
                tags.push({ type: "" });
                break;
            }
            default:
                break;
        }
    }

    if (!tags.length) return null;

    // Redirect matching videojs URLs to embed iframes when configured in rewrite rules.
    if (videojsUrl) {
        const rewritten = applyIframeRewrite(videojsUrl, compiledRewrites, true);
        if (rewritten) {
            iframeUrl = rewritten;
            videojsUrl = undefined;
        }
    }

    return {
        tags,
        caption,
        ...(videojsUrl ? { videojsUrl } : {}),
        ...(iframeUrl ? { iframeUrl } : {}),
        ...(sidebar !== undefined ? { sidebar } : {}),
        ...(banner ? { banner } : {})
    };
}

/**
 * Resolves a single `[url, caption?, thumb?]` entry that may contain `<imagus-extension>` tags.
 * Returns a non-mutating copy of the entry suitable for `mediaLoader.set()` / `prepareCaption()`.
 */
export function resolveExtensionEntry(
    item: unknown,
    viewportHeight?: number,
    rewriteRules?: readonly IframeRewriteRule[]
): {
    entry: AlbumEntry;
    ext: ParsedExtensionCaption | null;
} | null {
    if (!Array.isArray(item) || typeof item[1] !== "string") return null;
    const ext = parseExtensionTags(item[1], rewriteRules);
    if (!ext) return null;

    let src: string | string[] = item[0] as string | string[];
    const thumb = item[2] as string | undefined;

    if (ext.videojsUrl) {
        src = ext.videojsUrl;
    } else if (ext.iframeUrl && !src) {
        src = createExtSvgPlaceholder(viewportHeight);
    } else if (ext.tags.some((t) => t.type === "videojs" && !t.url) && !src) {
        src = DEFAULT_EXT_SVG_PLACEHOLDER;
    }

    const entry: AlbumEntry = thumb !== undefined ? [src, ext.caption, thumb] : [src, ext.caption];
    return { entry, ext };
}

/**
 * Splits IMDb-style banner text on literal `<br>` tags so callers can render it
 * safely with text nodes and `<br>` elements without `innerHTML`.
 */
export function splitBannerTextLines(text: string): string[] {
    return String(text ?? "").split(/<br\s*\/?>/i);
}

function isSafeCssDeclaration(prop: string, val: string): boolean {
    if (!prop || !val) return false;
    if (!/^-?[a-z][a-z0-9-]*$/.test(prop)) return false;
    if (UNSAFE_CSS_VALUE_RE.test(val)) return false;
    if (prop === "position" && /fixed|sticky/i.test(val)) return false;
    if (prop === "z-index") return false;
    return true;
}

/**
 * Filters an inline `style` attribute to drop dangerous CSS functions/escapes
 * and layout-escape rules (e.g. `position: fixed`).
 */
export function sanitizeInlineStyle(rawStyle: string): string {
    const kept: string[] = [];
    for (const part of rawStyle.split(";")) {
        const colonIdx = part.indexOf(":");
        if (colonIdx === -1) continue;
        const prop = part.slice(0, colonIdx).trim().toLowerCase();
        const val = part.slice(colonIdx + 1).trim();
        if (!isSafeCssDeclaration(prop, val)) continue;
        kept.push(`${prop}: ${val}`);
    }
    return kept.join("; ");
}

function scopeTopLevelSelector(selectorList: string): string {
    return selectorList
        .split(",")
        .map((sel) => {
            const trimmed = sel.trim();
            if (!trimmed) return "";
            if (trimmed.includes(`#${DOM_IDS.extension}`)) return trimmed;
            return `#${DOM_IDS.extension} ${trimmed}`;
        })
        .filter(Boolean)
        .join(", ");
}

/**
 * Sanitizes and scopes `<style>` blocks embedded inside `sidebar` HTML:
 * - Strips comments and unsafe at-rules (`@import`, `@font-face`, `@keyframes`, `@property`, `@layer`, `@page`, `@scope`, etc.)
 * - Drops declarations containing `url(...)`, `expression(...)`, `behavior:`, `-moz-binding`, `javascript:`, `\`, `position: fixed|sticky`, or `z-index`
 * - Prefixes top-level selectors (and selectors inside allowed at-rules like `@media`/`@supports`) without `#imagus-extension` so bare rules stay scoped
 * - Preserves nested CSS blocks such as `SteamStore_sidebar`'s `#imagus-extension.imagus-sidebar { h1 { ... } }`
 * - Respects quoted strings so `;` or `{` inside values like `content: "a{b"` do not split blocks
 */
export function sanitizeSidebarCss(rawCss: string): string {
    const stripped = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");

    function processBlock(input: string, scopeSelectors: boolean): string {
        let out = "";
        let i = 0;
        const len = input.length;

        while (i < len) {
            while (i < len && /\s/.test(input[i])) i++;
            if (i >= len) break;

            // Find next `;` or `{` at current depth, ignoring quoted strings.
            let j = i;
            let quote: string | null = null;
            let escaped = false;
            while (j < len) {
                const ch = input[j];
                if (quote) {
                    if (escaped) escaped = false;
                    else if (ch === "\\") escaped = true;
                    else if (ch === quote) quote = null;
                } else if (ch === '"' || ch === "'") {
                    quote = ch;
                } else if (ch === ";" || ch === "{") {
                    break;
                }
                j++;
            }

            if (j < len && input[j] === "{") {
                const header = input.slice(i, j).trim();
                // Match balanced braces, ignoring quoted strings.
                let depth = 1;
                let k = j + 1;
                let innerQuote: string | null = null;
                let innerEscaped = false;
                while (k < len && depth > 0) {
                    const ch = input[k];
                    if (innerQuote) {
                        if (innerEscaped) innerEscaped = false;
                        else if (ch === "\\") innerEscaped = true;
                        else if (ch === innerQuote) innerQuote = null;
                    } else if (ch === '"' || ch === "'") {
                        innerQuote = ch;
                    } else if (ch === "{") {
                        depth++;
                    } else if (ch === "}") {
                        depth--;
                    }
                    k++;
                }
                const innerRaw = depth === 0 ? input.slice(j + 1, k - 1) : input.slice(j + 1);
                i = k;

                if (!header || UNSAFE_AT_RULE_RE.test(header)) continue;
                const isAtRule = header.startsWith("@");
                const inner = processBlock(innerRaw, isAtRule);
                if (!inner) continue;

                const finalHeader =
                    scopeSelectors && !isAtRule ? scopeTopLevelSelector(header) : header;
                if (!finalHeader) continue;
                out += `${finalHeader} { ${inner} }\n`;
            } else {
                const decl = input.slice(i, j).trim();
                i = j + 1;
                if (!decl || UNSAFE_AT_RULE_RE.test(decl)) continue;
                const colonIdx = decl.indexOf(":");
                if (colonIdx === -1) continue;
                const prop = decl.slice(0, colonIdx).trim().toLowerCase();
                const val = decl.slice(colonIdx + 1).trim();
                if (!isSafeCssDeclaration(prop, val)) continue;
                out += `${prop}: ${val}; `;
            }
        }
        return out.trim();
    }

    return processBlock(stripped, true);
}

/**
 * Sanitizes parsed `sidebar` DOM nodes in-place (detached document) using a strict
 * tag/attribute allowlist and CSS scoping.
 */
export function sanitizeSidebarDom(
    html: string,
    targetDoc: Document,
    domParser: DOMParser = new DOMParser()
): { fragment: DocumentFragment; styles: string[] } {
    const parsed = domParser.parseFromString(html, "text/html");
    const styles: string[] = [];

    function cleanChildren(source: ParentNode, dest: Node): void {
        const children = Array.from(source.childNodes);
        for (const child of children) {
            if (child.nodeType === 3 /* TEXT_NODE */) {
                dest.appendChild(targetDoc.createTextNode(child.textContent ?? ""));
                continue;
            }
            if (child.nodeType !== 1 /* ELEMENT_NODE */) continue;

            const el = child as Element;
            const tag = el.localName.toLowerCase();

            if (DROP_WITH_CONTENT_TAGS.has(tag)) {
                continue;
            }

            if (tag === "style") {
                const safeCss = sanitizeSidebarCss(el.textContent ?? "");
                if (safeCss) styles.push(safeCss);
                continue;
            }

            if (!ALLOWED_SIDEBAR_TAGS.has(tag)) {
                // Unwrap unknown benign container tags while keeping sanitized text/children.
                cleanChildren(el, dest);
                continue;
            }

            const outEl = targetDoc.createElement(tag);
            const cls = el.getAttribute("class");
            if (cls && SAFE_CLASS_RE.test(cls)) {
                outEl.setAttribute("class", cls.trim());
            }

            const id = el.getAttribute("id");
            if (id && SAFE_ID_RE.test(id)) {
                outEl.setAttribute("id", id);
            }

            const style = el.getAttribute("style");
            if (style) {
                const safeStyle = sanitizeInlineStyle(style);
                if (safeStyle) outEl.setAttribute("style", safeStyle);
            }

            if (tag === "a") {
                const safeHref = sanitizeSafeUrl(el.getAttribute("href"));
                if (safeHref) {
                    outEl.setAttribute("href", safeHref);
                    outEl.setAttribute("target", "_blank");
                    outEl.setAttribute("rel", "noopener noreferrer");
                }
            } else if (tag === "img") {
                const safeSrc = sanitizeSafeUrl(el.getAttribute("src"));
                if (!safeSrc) continue;
                outEl.setAttribute("src", safeSrc);
                outEl.setAttribute("loading", "lazy");
                const alt = el.getAttribute("alt");
                if (alt) outEl.setAttribute("alt", alt);
                const w = el.getAttribute("width");
                if (w && NUMERIC_RE.test(w)) outEl.setAttribute("width", w);
                const h = el.getAttribute("height");
                if (h && NUMERIC_RE.test(h)) outEl.setAttribute("height", h);
            } else if (tag === "progress") {
                const max = el.getAttribute("max");
                const val = el.getAttribute("value");
                if (max && NUMERIC_RE.test(max)) outEl.setAttribute("max", max);
                if (val && NUMERIC_RE.test(val)) outEl.setAttribute("value", val);
            }

            cleanChildren(el, outEl);
            dest.appendChild(outEl);
        }
    }

    const fragment = targetDoc.createDocumentFragment();
    const headStyles = parsed.head?.querySelectorAll?.("style") ?? [];
    for (const el of headStyles) {
        const safeCss = sanitizeSidebarCss(el.textContent ?? "");
        if (safeCss) styles.push(safeCss);
    }
    cleanChildren(parsed.body, fragment);
    return { fragment, styles };
}
