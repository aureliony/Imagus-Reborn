"use strict";

/**
 * Thin compatibility facade exposed as `this` to compiled rules in
 * `sieve.json` (verified against both local 675-rule and upstream 850-rule
 * `update.txt` sieves).
 *
 * Keeps arbitrary per-rule scratch fields and monkey-patch overrides isolated
 * from internal viewer modules.
 *
 * Note: `gallery` is intentionally NOT exposed here because an upstream rule
 * uses `this.gallery` as an array scratch field, not the method.
 */
export function createRuleHost(viewer) {
    const scratch = new Map();
    const overrides = new Map();

    const api = {
        get node() {
            return viewer.node;
        },
        set node(v) {
            viewer.node = v;
        },
        get TRG() {
            return viewer.TRG;
        },
        set TRG(v) {
            viewer.TRG = v;
        },
        get CNT() {
            return viewer.CNT;
        },
        get DIV() {
            return viewer.DIV;
        },
        get IMG() {
            return viewer.IMG;
        },
        get VID() {
            return viewer.VID;
        },
        get EXTENSION() {
            return viewer.EXTENSION;
        },
        set EXTENSION(v) {
            viewer.EXTENSION = v;
        },
        stack: viewer.cache.asLegacyStack(),
        find: (...args) => viewer.find(...args),
        album: (...args) => viewer.album(...args),
        show: (...args) => viewer.show(...args),
        set: (...args) => viewer.set(...args),
        createCAP: (...args) => viewer.createCAP(...args),
        prepareCaption: (...args) => viewer.prepareCaption(...args),
        updateCaption: (...args) => viewer.updateCaption(...args),
        onMessage: (...args) => viewer.onMessage(...args),
        _preload: (...args) => viewer._preload(...args)
    };

    const host = new Proxy(api, {
        get(target, prop) {
            if (typeof prop === "symbol") return undefined;
            if (overrides.has(prop)) return overrides.get(prop);
            if (prop in target) return target[prop];
            return scratch.get(prop);
        },
        set(target, prop, value) {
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
        viewer.EXTENSION = undefined;
        for (const key of [...overrides.keys()]) {
            if (key.endsWith("_original")) {
                overrides.delete(key.slice(0, -9));
                overrides.delete(key);
            }
        }
    }

    return {
        host,
        resetExtension,
        clearScratch: () => scratch.clear()
    };
}
