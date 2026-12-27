"use strict";

import type { ParsedExtensionCaption } from "../extension/extension-tags.ts";
import type { AppConfig } from "../../types/config.ts";
import type { DomRefs, HoverState, MediaCache, MediaPlaybackState } from "../../types/viewer.ts";

/**
 * Legacy `IMGS_*` DOM expando surface required by upstream `sieve.json` rules
 * (non-`[EXT]` rules read/write `IMGS_album`, `IMGS_c`, `IMGS_c_resolved`,
 * `IMGS_caption`, `IMGS_ext_data`, `IMGS_fallback_zoom`, `IMGS_filename`, and
 * pass `IMGS_TRG` into `this.find(...)`, including asynchronously after `res`
 * returns). Keeping the real DOM element as the backing store avoids fragile
 * sync bridges and DOM `Proxy` identity bugs while confining all `IMGS_*`
 * property names to this module.
 */
interface LegacyTargetElement extends HTMLElement {
    IMGS_?: boolean;
    IMGS_c?: boolean | string | string[];
    IMGS_c_resolved?: unknown;
    IMGS_album?: string;
    IMGS_album_idx?: number;
    IMGS_HD?: boolean;
    IMGS_HD_stack?: unknown;
    IMGS_SVG?: boolean;
    IMGS_caption?: string;
    IMGS_thumb?: unknown;
    IMGS_thumb_ok?: unknown;
    IMGS_filename?: string;
    IMGS_src?: string;
    IMGS_src_arr?: string[];
    IMGS_MEDIA?: Element | boolean | { src?: string };
    IMGS_title?: string;
    IMGS_ext?: ParsedExtensionCaption;
    IMGS_ext_data?: unknown;
    IMGS_fallback_zoom?: unknown;
    IMGS_nohistory?: boolean;
    IMGS_loop_count?: number;
    IMGS_overflowParent?: HTMLElement;
    IMGS_m_over?: boolean;
    IMGS_TRG?: HTMLElement;
}

type MaybeElement = HTMLElement | Element | EventTarget | null | undefined;

function asLegacy(el: MaybeElement): LegacyTargetElement | null | undefined {
    return el as LegacyTargetElement | null | undefined;
}

function setOrDelete<K extends keyof LegacyTargetElement>(
    el: MaybeElement,
    key: K,
    value: LegacyTargetElement[K] | undefined
): void {
    const legacy = asLegacy(el);
    if (!legacy) return;
    if (value === undefined) delete legacy[key];
    else legacy[key] = value;
}

export const targetMeta = {
    isPopupNode: (el: MaybeElement): boolean => Boolean(asLegacy(el)?.IMGS_),
    markPopupNode: (el: MaybeElement): void => setOrDelete(el, "IMGS_", true),

    getCandidates: (el: MaybeElement) => asLegacy(el)?.IMGS_c,
    setCandidates: (el: MaybeElement, value: boolean | string | string[] | undefined) =>
        setOrDelete(el, "IMGS_c", value),

    getRemainingSources: (el: MaybeElement) => asLegacy(el)?.IMGS_c_resolved,
    setRemainingSources: (el: MaybeElement, value: unknown) =>
        setOrDelete(el, "IMGS_c_resolved", value),

    getAlbumId: (el: MaybeElement) => asLegacy(el)?.IMGS_album,
    setAlbumId: (el: MaybeElement, value: string | undefined) =>
        setOrDelete(el, "IMGS_album", value),

    getAlbumIndex: (el: MaybeElement) => asLegacy(el)?.IMGS_album_idx,
    setAlbumIndex: (el: MaybeElement, value: number | undefined) =>
        setOrDelete(el, "IMGS_album_idx", value),

    isHd: (el: MaybeElement) => asLegacy(el)?.IMGS_HD,
    setHd: (el: MaybeElement, value: boolean | undefined) => setOrDelete(el, "IMGS_HD", value),

    getHdToggleSources: (el: MaybeElement) => asLegacy(el)?.IMGS_HD_stack,
    setHdToggleSources: (el: MaybeElement, value: unknown) =>
        setOrDelete(el, "IMGS_HD_stack", value),

    isSvg: (el: MaybeElement) => asLegacy(el)?.IMGS_SVG,
    setSvg: (el: MaybeElement, value: boolean | undefined) => setOrDelete(el, "IMGS_SVG", value),

    getCaption: (el: MaybeElement) => asLegacy(el)?.IMGS_caption,
    setCaption: (el: MaybeElement, value: string | undefined) =>
        setOrDelete(el, "IMGS_caption", value),

    getThumb: (el: MaybeElement) => asLegacy(el)?.IMGS_thumb,
    setThumb: (el: MaybeElement, value: unknown) => setOrDelete(el, "IMGS_thumb", value),

    isThumbOk: (el: MaybeElement) => asLegacy(el)?.IMGS_thumb_ok,
    setThumbOk: (el: MaybeElement, value: unknown) => setOrDelete(el, "IMGS_thumb_ok", value),

    getFilename: (el: MaybeElement) => asLegacy(el)?.IMGS_filename,
    setFilename: (el: MaybeElement, value: string | undefined) =>
        setOrDelete(el, "IMGS_filename", value),

    getSourceUrl: (el: MaybeElement) => asLegacy(el)?.IMGS_src,
    setSourceUrl: (el: MaybeElement, value: string | undefined) =>
        setOrDelete(el, "IMGS_src", value),

    getSourceUrls: (el: MaybeElement) => asLegacy(el)?.IMGS_src_arr,
    setSourceUrls: (el: MaybeElement, value: string[] | undefined) =>
        setOrDelete(el, "IMGS_src_arr", value),

    getMediaElement: (el: MaybeElement) => asLegacy(el)?.IMGS_MEDIA,
    setMediaElement: (el: MaybeElement, value: Element | boolean | { src?: string } | undefined) =>
        setOrDelete(el, "IMGS_MEDIA", value),

    getSavedTitle: (el: MaybeElement) => asLegacy(el)?.IMGS_title,
    setSavedTitle: (el: MaybeElement, value: string | undefined) =>
        setOrDelete(el, "IMGS_title", value),

    getExtensionMeta: (el: MaybeElement) => asLegacy(el)?.IMGS_ext,
    setExtensionMeta: (el: MaybeElement, value: ParsedExtensionCaption | undefined) =>
        setOrDelete(el, "IMGS_ext", value),

    getExtensionData: (el: MaybeElement) => asLegacy(el)?.IMGS_ext_data,
    setExtensionData: (el: MaybeElement, value: unknown) => setOrDelete(el, "IMGS_ext_data", value),

    getFallbackZoom: (el: MaybeElement) => asLegacy(el)?.IMGS_fallback_zoom,
    setFallbackZoom: (el: MaybeElement, value: unknown) =>
        setOrDelete(el, "IMGS_fallback_zoom", value),

    shouldSkipHistory: (el: MaybeElement) => asLegacy(el)?.IMGS_nohistory,
    setSkipHistory: (el: MaybeElement, value: boolean | undefined) =>
        setOrDelete(el, "IMGS_nohistory", value),

    getLoopCount: (el: MaybeElement) => asLegacy(el)?.IMGS_loop_count,
    setLoopCount: (el: MaybeElement, value: number | undefined) =>
        setOrDelete(el, "IMGS_loop_count", value),

    getOverflowParent: (el: MaybeElement) => asLegacy(el)?.IMGS_overflowParent,
    setOverflowParent: (el: MaybeElement, value: HTMLElement | undefined) =>
        setOrDelete(el, "IMGS_overflowParent", value),

    isHoverBound: (el: MaybeElement) => asLegacy(el)?.IMGS_m_over,
    setHoverBound: (el: MaybeElement, value: boolean | undefined) =>
        setOrDelete(el, "IMGS_m_over", value),

    getOriginalTarget: (el: MaybeElement) => asLegacy(el)?.IMGS_TRG,
    setOriginalTarget: (el: MaybeElement, value: HTMLElement | undefined) =>
        setOrDelete(el, "IMGS_TRG", value),

    clearResolvedState(el: MaybeElement, keepAlbum?: boolean): void {
        const legacy = asLegacy(el);
        if (!legacy) return;
        delete legacy.IMGS_c;
        delete legacy.IMGS_c_resolved;
        delete legacy.IMGS_thumb;
        delete legacy.IMGS_thumb_ok;
        delete legacy.IMGS_SVG;
        delete legacy.IMGS_HD;
        delete legacy.IMGS_HD_stack;
        delete legacy.IMGS_fallback_zoom;
        delete legacy.IMGS_ext;
        if (!keepAlbum) delete legacy.IMGS_album;
    }
};

/**
 * Legacy `cfg` view injected lexically into compiled sieve rules so rules
 * reading `cfg.hz.{hiRes,capWH,capText}` or `cfg.sieve` (`off`, `img`) stay
 * decoupled from internal config layout.
 */
export interface LegacyRuleConfig {
    readonly hz: {
        readonly hiRes?: boolean;
        readonly capWH?: boolean;
        readonly capText?: boolean;
    };
    readonly sieve: ReadonlyArray<{ off?: number | boolean; img?: RegExp | string }>;
}

export function createRuleConfigView(getConfig: () => AppConfig | undefined): LegacyRuleConfig {
    return {
        hz: {
            get hiRes() {
                return getConfig()?.hz?.hiRes;
            },
            get capWH() {
                return getConfig()?.hz?.capWH;
            },
            get capText() {
                return getConfig()?.hz?.capText;
            }
        },
        get sieve() {
            const raw = getConfig()?.sieve;
            const list = Array.isArray(raw) ? raw : raw ? Object.values(raw) : [];
            return list.map((rule) => ({
                off: rule.off as number | boolean | undefined,
                img: rule.img
            }));
        }
    };
}

export function normalizeLegacyFindTarget(target: unknown): unknown {
    if (!target || typeof target !== "object" || !("IMGS_TRG" in target)) {
        return target;
    }
    const legacy = target as {
        IMGS_TRG?: HTMLElement;
        IMGS_loop_count?: number;
        [key: string]: unknown;
    };
    const normalized: Record<string, unknown> = { ...legacy };
    // Preserve `IMGS_TRG` on the synthetic target because `.url` rules (e.g. VK,
    // YouTube) read `this.node.IMGS_TRG` when invoked from `resolver.find`.
    if (legacy.IMGS_TRG !== undefined) normalized.target = legacy.IMGS_TRG;
    if (legacy.IMGS_loop_count !== undefined) normalized.loopCount = legacy.IMGS_loop_count;
    return normalized;
}

/**
 * Thin compatibility facade exposed as `this` to compiled rules in
 * `sieve.json` (verified against both local 675-rule and upstream 850-rule
 * `Imagus-Sieve-RuBoard` sieves).
 *
 * Keeps arbitrary per-rule scratch fields and monkey-patch overrides isolated
 * from internal viewer modules.
 *
 * Note: `gallery` is intentionally NOT exposed here because an upstream rule
 * uses `this.gallery` as an array scratch field, not the method.
 */
export function createRuleHost(
    slices: {
        dom: Pick<DomRefs, "media" | "popup" | "image" | "video">;
        hover: Pick<HoverState, "target" | "node">;
        media: Pick<MediaPlaybackState, "extension">;
        cache: MediaCache;
    },
    actions: {
        find(...args: unknown[]): unknown;
        album(...args: unknown[]): unknown;
        show(...args: unknown[]): unknown;
        set(...args: unknown[]): unknown;
        createCAP(...args: unknown[]): unknown;
        prepareCaption(...args: unknown[]): unknown;
        updateCaption(...args: unknown[]): unknown;
        onMessage(...args: unknown[]): unknown;
        _preload(...args: unknown[]): unknown;
    }
) {
    const scratch = new Map<string, unknown>();
    const overrides = new Map<string, unknown>();

    const api: Record<string, unknown> = {
        get node() {
            return slices.hover.node;
        },
        set node(v: HTMLElement | null) {
            slices.hover.node = v;
        },
        get TRG() {
            return slices.hover.target;
        },
        set TRG(v: HTMLElement | null) {
            slices.hover.target = v;
        },
        get CNT() {
            return slices.dom.media;
        },
        get DIV() {
            return slices.dom.popup;
        },
        get IMG() {
            return slices.dom.image;
        },
        get VID() {
            return slices.dom.video;
        },
        get EXTENSION() {
            return slices.media.extension;
        },
        set EXTENSION(v: MediaPlaybackState["extension"]) {
            slices.media.extension = v;
        },
        stack: slices.cache.asLegacyStack(),
        find: (target?: unknown, ...rest: unknown[]) =>
            actions.find(normalizeLegacyFindTarget(target), ...rest),
        album: (...args: unknown[]) => actions.album(...args),
        show: (...args: unknown[]) => actions.show(...args),
        set: (...args: unknown[]) => actions.set(...args),
        createCAP: (...args: unknown[]) => actions.createCAP(...args),
        prepareCaption: (...args: unknown[]) => actions.prepareCaption(...args),
        updateCaption: (...args: unknown[]) => actions.updateCaption(...args),
        onMessage: (...args: unknown[]) => actions.onMessage(...args),
        _preload: (...args: unknown[]) => actions._preload(...args)
    };

    const host = new Proxy(api, {
        get(target: Record<string, unknown>, prop: string | symbol) {
            if (typeof prop === "symbol") return undefined;
            if (overrides.has(prop)) return overrides.get(prop);
            if (prop in target) return target[prop];
            return scratch.get(prop);
        },
        set(target: Record<string, unknown>, prop: string | symbol, value: unknown) {
            if (typeof prop === "symbol") return false;
            if (prop in target) {
                const desc = Object.getOwnPropertyDescriptor(target, prop);
                if (desc?.set) {
                    desc.set.call(target, value);
                    return true;
                }
                // Allow sieve rules (e.g. REDDIT_media) to monkey-patch host.find
                if (typeof target[prop] === "function" && typeof value === "function") {
                    overrides.set(prop, value);
                    return true;
                }
                return true;
            }
            if (prop.endsWith("_original") && typeof value === "function") {
                overrides.set(prop, value);
                return true;
            }
            scratch.set(prop, value);
            return true;
        },
        has(target, prop) {
            if (typeof prop === "symbol") return false;
            return overrides.has(prop) || prop in target || scratch.has(prop);
        },
        deleteProperty(_target, prop) {
            if (typeof prop === "symbol") return false;
            return overrides.delete(prop) || scratch.delete(prop);
        }
    });

    function resetExtension() {
        slices.media.extension = undefined;
        overrides.clear();
    }

    return {
        host,
        resetExtension,
        clearScratch: () => scratch.clear()
    };
}

export interface RulePortShim {
    send(message: unknown): void;
    listen(callback?: ((message: unknown) => void) | null): void;
}

/**
 * Scoped global `Port` shim for legacy sieve rules (e.g. lazy-loading albums)
 * that call `Port.send({ cmd: "resolve", ... })` and `Port.listen(cb)`.
 * Exposes no raw `chrome.runtime.Port` and drops every command except `resolve`.
 */
export function createRulePortShim(
    sendResolve: (message: Record<string, unknown>, onReply: (reply: unknown) => void) => void,
    fallbackListener: (message: unknown) => void
) {
    let customListener: ((message: unknown) => void) | null = null;

    const port: RulePortShim = {
        send(message: unknown) {
            if (
                !message ||
                typeof message !== "object" ||
                (message as { cmd?: unknown }).cmd !== "resolve"
            ) {
                return;
            }
            sendResolve(message as Record<string, unknown>, (reply) => {
                if (customListener) {
                    customListener(reply);
                } else {
                    fallbackListener(reply);
                }
            });
        },
        listen(callback?: ((message: unknown) => void) | null) {
            customListener = typeof callback === "function" ? callback : null;
        }
    };

    return {
        port,
        reset() {
            customListener = null;
        }
    };
}

/**
 * Exposes `platform.firefox` as `true` only when running on Firefox AND
 * `content.XMLHttpRequest` is actually present, so rules that guard
 * `new content.XMLHttpRequest()` fall back safely to standard `XMLHttpRequest`.
 */
export function createRulePlatformGlobal(
    currentPlatform: "firefox" | "chrome",
    scope: { content?: { XMLHttpRequest?: unknown } } = globalThis as {
        content?: { XMLHttpRequest?: unknown };
    }
): { firefox: boolean } {
    return {
        firefox:
            currentPlatform === "firefox" && typeof scope.content?.XMLHttpRequest === "function"
    };
}
