"use strict";

import type { AlbumList, MediaCache } from "../types/viewer.ts";

/**
 * Separates album lists and loaded-image flags that previously shared a
 * single untyped `stack` object.
 *
 * `asLegacyStack()` preserves the `this.stack[key]` surface expected by
 * function-compiled rules in `sieve.json`.
 */
export function createMediaCache(): MediaCache {
    const albums = new Map<string, AlbumList>();
    const loaded = new Map<string, boolean | 1>();
    const other = new Map<string, unknown>();

    function getLegacy(key: string): unknown {
        if (albums.has(key)) return albums.get(key);
        if (loaded.has(key)) return loaded.get(key);
        return other.get(key);
    }

    function setLegacy(key: string, value: unknown): boolean {
        albums.delete(key);
        loaded.delete(key);
        other.delete(key);
        if (Array.isArray(value)) {
            albums.set(key, value as AlbumList);
        } else if (typeof value === "boolean" || value === 1) {
            loaded.set(key, value);
        } else {
            other.set(key, value);
        }
        return true;
    }

    function deleteLegacy(key: string) {
        return albums.delete(key) || loaded.delete(key) || other.delete(key);
    }

    const legacyStack: Record<string, unknown> = new Proxy(Object.create(null), {
        get(_target, prop) {
            if (typeof prop === "symbol") return undefined;
            return getLegacy(prop);
        },
        set(_target, prop, value) {
            if (typeof prop === "symbol") return false;
            return setLegacy(prop, value);
        },
        has(_target, prop) {
            if (typeof prop === "symbol") return false;
            return albums.has(prop) || loaded.has(prop) || other.has(prop);
        },
        deleteProperty(_target, prop) {
            if (typeof prop === "symbol") return false;
            return deleteLegacy(prop);
        },
        ownKeys() {
            return [...new Set([...albums.keys(), ...loaded.keys(), ...other.keys()])];
        },
        getOwnPropertyDescriptor(_target, prop) {
            if (typeof prop === "symbol") return undefined;
            if (!(albums.has(prop) || loaded.has(prop) || other.has(prop))) {
                return undefined;
            }
            return {
                configurable: true,
                enumerable: true,
                writable: true,
                value: getLegacy(prop)
            };
        }
    });

    return {
        albums,
        loaded,
        getAlbum: (id?: string) => (id ? albums.get(id) : undefined),
        setAlbum: (id: string, list: AlbumList) => albums.set(id, list),
        hasAlbum: (id?: string) => Boolean(id && albums.has(id)),
        hasLoaded: (src?: string) => Boolean(src && loaded.has(src)),
        isFullyLoaded: (src?: string) => Boolean(src && loaded.get(src) === 1),
        markSeen: (src: string) => loaded.set(src, true),
        markLoaded: (src: string) => loaded.set(src, 1),
        clear() {
            albums.clear();
            loaded.clear();
            other.clear();
        },
        asLegacyStack: () => legacyStack
    };
}
