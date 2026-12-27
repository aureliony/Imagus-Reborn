"use strict";

import type { RawSieveRule } from "../../types/config.ts";

const rgxWhitespace = /\s+/g;

export function normalizeRuleName(raw: string): string {
    return raw.trim().replace(rgxWhitespace, " ");
}

export function escapeRegexPattern(text: string): string {
    return text.replace(/[[\]{}()*+?.\\^$|]/g, "\\$&");
}

export function findDuplicateRuleNames(names: string[]): string[] {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const name of names) {
        if (seen.has(name)) {
            const escaped = escapeRegexPattern(name);
            if (!dupes.includes(escaped)) dupes.push(escaped);
        }
        seen.add(name);
    }
    return dupes;
}

export function validateRegexPattern(
    pattern: string
): { valid: true } | { valid: false; error: string } {
    try {
        new RegExp(pattern);
        return { valid: true };
    } catch (err: unknown) {
        return { valid: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export function serializeRuleExport(
    allRules: Record<string, RawSieveRule>,
    selectedNames: string[]
): { json: string; fileStem: string } | null {
    const payload: Record<string, RawSieveRule> = {};
    if (selectedNames.length) {
        for (const ruleName of selectedNames) {
            payload[ruleName] = allRules[ruleName];
        }
    } else {
        Object.assign(payload, allRules);
    }
    const json = JSON.stringify(payload, null, 2);
    if (json === "{}") return null;
    const fileStem = !selectedNames.length
        ? "sieve"
        : selectedNames.length === 1
          ? selectedNames[0]
          : "rules";
    return { json, fileStem };
}

export function parseRuleSearchQuery(rawQuery: string): {
    regex: RegExp;
    invert: boolean;
    body: string;
    checkNote: boolean;
    checkAll: boolean;
} {
    const invert = rawQuery.startsWith("!");
    const body = invert ? rawQuery.slice(1) : rawQuery;
    return {
        regex: RegExp(body.trim() || ".", "i"),
        invert,
        body,
        checkNote: body.endsWith(" "),
        checkAll: body.endsWith("  ")
    };
}

export function matchesRuleSearch(
    name: string,
    rule: RawSieveRule,
    query: { regex: RegExp; invert: boolean; checkNote: boolean; checkAll: boolean }
): boolean {
    const matched = query.checkAll
        ? query.regex.test(
              [name, rule.to, rule.url, rule.img, rule.link, rule.res, rule.note]
                  .filter(Boolean)
                  .join(" ")
                  .replace(/\n/g, " ")
          )
        : query.checkNote
          ? query.regex.test(`${name} ${rule.note}`.replace(/\n/g, " "))
          : query.regex.test(name);
    return query.invert ? !matched : matched;
}
