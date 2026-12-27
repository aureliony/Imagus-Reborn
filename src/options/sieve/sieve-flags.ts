"use strict";

import type { RawSieveRule } from "../../types/config.ts";

export const RULE_FLAG_BITS: Record<string, number> = { link: 1, img: 2 };

export function hasRuleFlag(
    rule: RawSieveRule | null | undefined,
    target: string,
    flag: string
): boolean {
    const bit = RULE_FLAG_BITS[target] || 0;
    const val = rule?.[flag];
    return !!(typeof val === "number" && val & bit && rule?.[target]);
}

export function setRuleFlagBit(
    rule: RawSieveRule | null | undefined,
    target: string,
    flag: string,
    checked: boolean
): void {
    const bit = RULE_FLAG_BITS[target] || 0;
    if (bit && rule?.[target] && checked) {
        const prev = typeof rule[flag] === "number" ? rule[flag] : 0;
        rule[flag] = prev | bit;
    }
}
