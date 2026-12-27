"use strict";

import type { DomRefs, HoverState, MediaCache, MediaPlaybackState } from "../../types/viewer.ts";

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
        dom: Pick<DomRefs, "CNT" | "DIV" | "IMG" | "VID">;
        hover: Pick<HoverState, "TRG" | "node">;
        media: Pick<MediaPlaybackState, "EXTENSION">;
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
            return slices.hover.TRG;
        },
        set TRG(v: HTMLElement | null) {
            slices.hover.TRG = v;
        },
        get CNT() {
            return slices.dom.CNT;
        },
        get DIV() {
            return slices.dom.DIV;
        },
        get IMG() {
            return slices.dom.IMG;
        },
        get VID() {
            return slices.dom.VID;
        },
        get EXTENSION() {
            return slices.media.EXTENSION;
        },
        set EXTENSION(v: MediaPlaybackState["EXTENSION"]) {
            slices.media.EXTENSION = v;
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
        slices.media.EXTENSION = undefined;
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
