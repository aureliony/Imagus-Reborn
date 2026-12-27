"use strict";

import type { ParsedExtensionCaption } from "../extension/extension-tags.ts";
import type { AppConfig } from "../../types/config.ts";
import type { DomRefs, HoverState, MediaCache, MediaPlaybackState } from "../../types/viewer.ts";

interface LegacyTargetElement extends HTMLElement {
    IMGS_c?: boolean | string | string[];
    IMGS_c_resolved?: unknown;
    IMGS_album?: string;
    IMGS_caption?: string;
    IMGS_filename?: string;
    IMGS_ext_data?: unknown;
    IMGS_fallback_zoom?: unknown;
    IMGS_TRG?: HTMLElement;
}

const LEGACY_KEYS = {
    albumId: "IMGS_album",
    candidates: "IMGS_c",
    remaining: "IMGS_c_resolved",
    caption: "IMGS_caption",
    filename: "IMGS_filename",
    extData: "IMGS_ext_data",
    fallbackZoom: "IMGS_fallback_zoom",
    originalTarget: "IMGS_TRG"
} as const;

export type LegacyField = keyof typeof LEGACY_KEYS;

export interface TargetState {
    isPopup?: boolean;
    hoverBound?: boolean;
    albumIndex?: number;
    isHd?: boolean;
    hdToggleSources?: unknown;
    isSvg?: boolean;
    thumb?: unknown;
    thumbOk?: unknown;
    sourceUrl?: string;
    sourceUrls?: string[];
    mediaElement?: Element | boolean | { src?: string };
    savedTitle?: string;
    extensionMeta?: ParsedExtensionCaption;
    skipHistory?: boolean;
    loopCount?: number;
    overflowParent?: HTMLElement;
}

type MaybeElement = HTMLElement | Element | EventTarget | null | undefined;

const targetStates = new WeakMap<object, TargetState>();

function asLegacy(el: MaybeElement): LegacyTargetElement | null | undefined {
    return el as LegacyTargetElement | null | undefined;
}

export function getTargetState(el: MaybeElement): TargetState | undefined {
    return el && typeof el === "object" ? targetStates.get(el) : undefined;
}

export function ensureTargetState(el: MaybeElement): TargetState {
    const existing = getTargetState(el);
    if (existing) return existing;
    const state: TargetState = {};
    if (el && typeof el === "object") targetStates.set(el, state);
    return state;
}

export function getLegacy<K extends LegacyField>(
    el: MaybeElement,
    field: K
): LegacyTargetElement[(typeof LEGACY_KEYS)[K]] | undefined {
    return asLegacy(el)?.[LEGACY_KEYS[field]];
}

export function setLegacy<K extends Exclude<LegacyField, "extData">>(
    el: MaybeElement,
    field: K,
    value: LegacyTargetElement[(typeof LEGACY_KEYS)[K]] | undefined
): void {
    const legacy = asLegacy(el);
    if (!legacy) return;
    const key = LEGACY_KEYS[field];
    if (value === undefined) delete legacy[key];
    else legacy[key] = value;
}

export function clearResolvedState(el: MaybeElement, keepAlbum?: boolean): void {
    const state = getTargetState(el);
    if (state) {
        delete state.thumb;
        delete state.thumbOk;
        delete state.isSvg;
        delete state.isHd;
        delete state.hdToggleSources;
        delete state.extensionMeta;
    }
    const legacy = asLegacy(el);
    if (!legacy) return;
    delete legacy.IMGS_c;
    delete legacy.IMGS_c_resolved;
    delete legacy.IMGS_fallback_zoom;
    if (!keepAlbum) delete legacy.IMGS_album;
}

/**
 * Legacy `cfg` view injected lexically into compiled sieve rules (required
 * because `cfg` lives inside the IIFE bundle, not on `globalThis`) so rules
 * only see `cfg.hz.{hiRes,capWH,capText}` and `cfg.sieve` (`off`, `img`).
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
    let cachedRaw: AppConfig["sieve"] | undefined;
    let cachedSieve: ReadonlyArray<{ off?: number | boolean; img?: RegExp | string }> = [];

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
            if (raw === cachedRaw) return cachedSieve;
            cachedRaw = raw;
            const list = Array.isArray(raw) ? raw : raw ? Object.values(raw) : [];
            cachedSieve = list.map((rule) => ({
                off: rule.off as number | boolean | undefined,
                img: rule.img
            }));
            return cachedSieve;
        }
    };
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
        find: (...args: unknown[]) => actions.find(...args),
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
