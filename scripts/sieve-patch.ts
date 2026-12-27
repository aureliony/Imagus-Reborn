"use strict";

export interface SieveReplaceOp {
    field: string;
    find: string;
    replace: string;
    all?: boolean;
}

export interface SieveRulePatch {
    set?: Record<string, unknown>;
    replace?: SieveReplaceOp[];
}

export type SievePatchMap = Record<string, SieveRulePatch>;

function countOccurrences(haystack: string, needle: string): number {
    if (!needle) return 0;
    let count = 0;
    let pos = 0;
    while ((pos = haystack.indexOf(needle, pos)) !== -1) {
        count++;
        pos += needle.length;
    }
    return count;
}

/**
 * Applies a declarative `patches.json` map onto a parsed RuBoard sieve object.
 * Fails loudly when a target rule is missing, a target field is not a string,
 * or a `find` snippet does not match exactly once (unless `all: true`).
 */
export function applySievePatches(
    sieve: Record<string, Record<string, unknown>>,
    patches: SievePatchMap
): Record<string, Record<string, unknown>> {
    const result: Record<string, Record<string, unknown>> = { ...sieve };

    for (const [ruleName, patch] of Object.entries(patches)) {
        const existing = result[ruleName];
        if (!existing || typeof existing !== "object") {
            throw new Error(`Sieve patch target rule not found: ${ruleName}`);
        }

        const rule: Record<string, unknown> = { ...existing };

        if (patch.replace) {
            for (const op of patch.replace) {
                const current = rule[op.field];
                if (typeof current !== "string") {
                    throw new Error(
                        `Sieve patch "${ruleName}.${op.field}" expected string field, got ${typeof current}`
                    );
                }
                if (!op.find) {
                    throw new Error(`Sieve patch "${ruleName}.${op.field}" has empty find string`);
                }
                const matches = countOccurrences(current, op.find);
                if (matches === 0) {
                    throw new Error(`Sieve patch "${ruleName}.${op.field}" did not match`);
                }
                if (!op.all && matches > 1) {
                    throw new Error(
                        `Sieve patch "${ruleName}.${op.field}" matched ${matches} times (expected 1; set all: true to replace all)`
                    );
                }
                rule[op.field] = op.all
                    ? current.split(op.find).join(op.replace)
                    : current.replace(op.find, () => op.replace);
            }
        }

        if (patch.set) {
            for (const [field, value] of Object.entries(patch.set)) {
                rule[field] = value;
            }
        }

        result[ruleName] = rule;
    }

    return result;
}
