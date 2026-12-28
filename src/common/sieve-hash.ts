"use strict";

const encoder = new TextEncoder();

/**
 * Computes a SHA-256 hex digest for keying precompiled sieve sidecar entries
 * by exact `res` source text using Web Crypto (works in Node.js and browsers).
 */
export async function hashSieveSource(source: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(source));
    return new Uint8Array(digest).toHex();
}
