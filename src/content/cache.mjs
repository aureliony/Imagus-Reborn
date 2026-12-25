"use strict";

function isSizeTuple(value) {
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
export function createMediaCache() {
    const albums = new Map();
    const svgSizes = new Map();
    const loaded = new Map();
    const other = new Map();

    function getLegacy(key) {
        if (albums.has(key)) return albums.get(key);
        if (svgSizes.has(key)) return svgSizes.get(key);
        if (loaded.has(key)) return loaded.get(key);
        return other.get(key);
    }

    function setLegacy(key, value) {
        albums.delete(key);
        svgSizes.delete(key);
        loaded.delete(key);
        other.delete(key);
        if (isSizeTuple(value)) {
            svgSizes.set(key, value);
        } else if (Array.isArray(value)) {
            albums.set(key, value);
        } else if (typeof value === "boolean" || value === 1) {
            loaded.set(key, value);
        } else {
            other.set(key, value);
        }
        return true;
    }

    function deleteLegacy(key) {
        return (
            albums.delete(key) || svgSizes.delete(key) || loaded.delete(key) || other.delete(key)
        );
    }

    const legacyStack = new Proxy(Object.create(null), {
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
                ...new Set([...albums.keys(), ...svgSizes.keys(), ...loaded.keys(), ...other.keys()])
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
        getAlbum: (id) => (id ? albums.get(id) : undefined),
        setAlbum: (id, list) => albums.set(id, list),
        hasAlbum: (id) => Boolean(id && albums.has(id)),
        getSvgSize: (src) => (src ? svgSizes.get(src) : undefined),
        setSvgSize: (src, size) => svgSizes.set(src, size),
        hasLoaded: (src) => Boolean(src && loaded.has(src)),
        isFullyLoaded: (src) => Boolean(src && loaded.get(src) === 1),
        markSeen: (src) => loaded.set(src, true),
        markLoaded: (src) => loaded.set(src, 1),
        clear() {
            albums.clear();
            svgSizes.clear();
            loaded.clear();
            other.clear();
        },
        asLegacyStack: () => legacyStack
    };
}
