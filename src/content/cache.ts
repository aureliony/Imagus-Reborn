"use strict";

import type { AlbumList, MediaCache, MediaSizeTuple } from "../types/viewer.ts";

function isSizeTuple(value: unknown): value is MediaSizeTuple {
    return (
        Array.isArray(value) &&
        value.length === 2 &&
        typeof value[0] === "number" &&
        typeof value[1] === "number"
    );
}

/**
 * Separates album lists, SVG natural dimensions, and loaded-image flags that
 * previously shared a single untyped `stack` object.
 *
 * `asLegacyStack()` preserves the `this.stack[key]` surface expected by
 * function-compiled rules in `sieve.json`.
 */
export function createMediaCache(): MediaCache {
    const albums = new Map<string, AlbumList>();
    const svgSizes = new Map<string, MediaSizeTuple>();
    const loaded = new Map<string, boolean | 1>();
    const other = new Map<string, unknown>();

    function getLegacy(key: string): unknown {
        if (albums.has(key)) return albums.get(key);
        if (svgSizes.has(key)) return svgSizes.get(key);
        if (loaded.has(key)) return loaded.get(key);
        return other.get(key);
    }

    function setLegacy(key: string, value: unknown): boolean {
        albums.delete(key);
        svgSizes.delete(key);
        loaded.delete(key);
        other.delete(key);
        if (isSizeTuple(value)) {
            svgSizes.set(key, value);
        } else if (Array.isArray(value)) {
            albums.set(key, value as AlbumList);
        } else if (typeof value === "boolean" || value === 1) {
            loaded.set(key, value);
        } else {
            other.set(key, value);
        }
        return true;
    }

    function deleteLegacy(key: string) {
        return (
            albums.delete(key) || svgSizes.delete(key) || loaded.delete(key) || other.delete(key)
        );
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
            return albums.has(prop) || svgSizes.has(prop) || loaded.has(prop) || other.has(prop);
        },
        deleteProperty(_target, prop) {
            if (typeof prop === "symbol") return false;
            return deleteLegacy(prop);
        },
        ownKeys() {
            return [
                ...new Set([
                    ...albums.keys(),
                    ...svgSizes.keys(),
                    ...loaded.keys(),
                    ...other.keys()
                ])
            ];
        },
        getOwnPropertyDescriptor(_target, prop) {
            if (typeof prop === "symbol") return undefined;
            if (!(albums.has(prop) || svgSizes.has(prop) || loaded.has(prop) || other.has(prop))) {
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
        svgSizes,
        loaded,
        getAlbum: (id?: string) => (id ? albums.get(id) : undefined),
        setAlbum: (id: string, list: AlbumList) => albums.set(id, list),
        hasAlbum: (id?: string) => Boolean(id && albums.has(id)),
        getSvgSize: (src?: string) => (src ? svgSizes.get(src) : undefined),
        setSvgSize: (src: string, size: [number, number]) => svgSizes.set(src, size),
        hasLoaded: (src?: string) => Boolean(src && loaded.has(src)),
        isFullyLoaded: (src?: string) => Boolean(src && loaded.get(src) === 1),
        markSeen: (src: string) => loaded.set(src, true),
        markLoaded: (src: string) => loaded.set(src, 1),
        clear() {
            albums.clear();
            svgSizes.clear();
            loaded.clear();
            other.clear();
        },
        asLegacyStack: () => legacyStack
    };
}
