"use strict";

import type { UboFilterRule } from "../types/config.ts";

export type { UboFilterRule };

const WILDCARD_TLD_SUFFIX_RE = /^(?:[a-z0-9-]+|(?:co|com|net|org|gov|edu|ac)\.[a-z]{2})$/;

function normalizeHost(value: string): string {
    return value.trim().toLowerCase().replace(/\.$/, "");
}

/**
 * Matches a page hostname against a compiled uBO host pattern:
 * exact host (including subdomains) or wildcard-TLD pattern (e.g. `site-b.*`).
 */
export function matchUboHost(hostname: string, pattern: string): boolean {
    const host = normalizeHost(hostname);
    const pat = normalizeHost(pattern);
    if (!host || !pat) return false;

    if (pat.endsWith(".*")) {
        const prefix = pat.slice(0, -2);
        if (!prefix) return false;
        const needle = prefix + ".";
        let searchFrom = 0;
        while (true) {
            const idx = host.indexOf(needle, searchFrom);
            if (idx === -1) return false;
            if (idx === 0 || host[idx - 1] === ".") {
                const suffix = host.slice(idx + needle.length);
                if (WILDCARD_TLD_SUFFIX_RE.test(suffix)) return true;
            }
            searchFrom = idx + 1;
        }
    }

    return host === pat || host.endsWith("." + pat);
}

/**
 * Returns the concatenated CSS for all rules matching `hostname`, or `""` when none match.
 */
export function getUboCssForHost(hostname: string, rules: readonly UboFilterRule[]): string {
    if (!hostname || !rules.length) return "";
    const css: string[] = [];
    for (const rule of rules) {
        if (rule.hosts.some((pattern) => matchUboHost(hostname, pattern))) {
            css.push(rule.css);
        }
    }
    return css.join("\n");
}
