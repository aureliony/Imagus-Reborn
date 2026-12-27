"use strict";

import type { AlbumList, MediaCache } from "../../types/viewer.ts";

/**
 * Separates album lists and loaded-image flags that previously shared a
 * single untyped `stack` object.
 *
 * `asLegacyStack()` preserves the `this.stack[key]` surface expected by
 * function-compiled rules in `sieve.json`.
 */
export function createMediaCache(): MediaCache {
    const entries = new Map<string, unknown>();

    const legacyStack: Record<string, unknown> = new Proxy(Object.create(null), {
        get(_target, prop) {
            return typeof prop === "symbol" ? undefined : entries.get(prop);
        },
        set(_target, prop, value) {
            if (typeof prop === "symbol") return false;
            entries.set(prop, value);
            return true;
        },
        has(_target, prop) {
            return typeof prop !== "symbol" && entries.has(prop);
        },
        deleteProperty(_target, prop) {
            return typeof prop !== "symbol" && entries.delete(prop);
        },
        ownKeys() {
            return [...entries.keys()];
        },
        getOwnPropertyDescriptor(_target, prop) {
            if (typeof prop === "symbol" || !entries.has(prop)) return undefined;
            return {
                configurable: true,
                enumerable: true,
                writable: true,
                value: entries.get(prop)
            };
        }
    });

    return {
        getAlbum(id?: string) {
            if (!id) return undefined;
            const value = entries.get(id);
            return Array.isArray(value) ? (value as AlbumList) : undefined;
        },
        setAlbum: (id: string, list: AlbumList) => {
            entries.set(id, list);
        },
        hasAlbum: (id?: string) => Boolean(id && Array.isArray(entries.get(id))),
        hasLoaded(src?: string) {
            if (!src) return false;
            const value = entries.get(src);
            return typeof value === "boolean" || value === 1;
        },
        isFullyLoaded: (src?: string) => Boolean(src && entries.get(src) === 1),
        markSeen: (src: string) => {
            entries.set(src, true);
        },
        markLoaded: (src: string) => {
            entries.set(src, 1);
        },
        clear() {
            entries.clear();
        },
        asLegacyStack: () => legacyStack
    };
}
