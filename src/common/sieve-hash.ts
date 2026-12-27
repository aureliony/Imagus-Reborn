"use strict";

/**
 * Deterministic 64-bit (dual 32-bit FNV-1a) hex digest for keying precompiled
 * sieve sidecar entries by exact `res` source text.
 */
export function hashSieveSource(source: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < source.length; i++) {
        const ch = source.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= ch + (i & 0xff);
        h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}
