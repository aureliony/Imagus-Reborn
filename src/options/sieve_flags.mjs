"use strict";

export const RULE_FLAG_BITS = { link: 1, img: 2 };

export function hasRuleFlag(rule, target, flag) {
    const bit = RULE_FLAG_BITS[target] || 0;
    return !!(rule?.[flag] && (rule[flag] & bit) && rule[target]);
}

export function setRuleFlagBit(rule, target, flag, checked) {
    const bit = RULE_FLAG_BITS[target] || 0;
    if (bit && rule?.[target] && checked) {
        rule[flag] = (rule[flag] || 0) | bit;
    }
}
