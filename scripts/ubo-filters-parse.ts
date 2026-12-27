"use strict";

import {
    CosmeticRuleSeparator,
    CosmeticRuleType,
    CssTokenStream,
    RuleCategory,
    RuleConverter,
    RuleParser,
    defaultParserOptions
} from "@adguard/agtree";
import type { UboFilterRule } from "../src/types/config.ts";

const EXACT_HOST_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const WILDCARD_TLD_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.\*$/;
const NUMERIC_RE = /^\d+$/;
const COMBINATOR_OR_COMMA_RE = /^[>+~,]$/;

const PARSER_OPTIONS = {
    ...defaultParserOptions,
    isLocIncluded: false,
    tolerant: false,
    parseUboSpecificRules: true,
    parseHostRules: false
};

interface RawToken {
    start: number;
    end: number;
    slice: string;
}

function tokenizeCss(source: string): RawToken[] {
    const stream = new CssTokenStream(source);
    const tokens: RawToken[] = [];
    while (true) {
        const token = stream.get();
        if (!token) break;
        tokens.push({
            start: token.start,
            end: token.end,
            slice: source.slice(token.start, token.end)
        });
        stream.advance();
    }
    return tokens;
}

function isQuotedString(slice: string): boolean {
    return (
        slice.length >= 2 &&
        ((slice.startsWith('"') && slice.endsWith('"')) ||
            (slice.startsWith("'") && slice.endsWith("'")))
    );
}

function validateCssFragment(source: string, label: string, lineNo: number): RawToken[] {
    let tokens: RawToken[];
    try {
        tokens = tokenizeCss(source);
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`uBO filter line ${lineNo}: invalid ${label} (${msg})`);
    }
    let parenDepth = 0;
    let bracketDepth = 0;
    for (const token of tokens) {
        const s = token.slice;
        if (s === "{" || s === "}") {
            throw new Error(`uBO filter line ${lineNo}: unexpected "${s}" in ${label}`);
        }
        if (s === "(" || (s.length > 1 && s.endsWith("(") && !isQuotedString(s))) {
            parenDepth++;
        } else if (s === ")") {
            parenDepth--;
            if (parenDepth < 0) {
                throw new Error(`uBO filter line ${lineNo}: unbalanced ")" in ${label}`);
            }
        } else if (s === "[") {
            bracketDepth++;
        } else if (s === "]") {
            bracketDepth--;
            if (bracketDepth < 0) {
                throw new Error(`uBO filter line ${lineNo}: unbalanced "]" in ${label}`);
            }
        } else if (s.length > 0 && (s[0] === '"' || s[0] === "'") && !isQuotedString(s)) {
            throw new Error(`uBO filter line ${lineNo}: unclosed string in ${label}`);
        }
    }
    if (parenDepth !== 0) {
        throw new Error(`uBO filter line ${lineNo}: unbalanced "(" in ${label}`);
    }
    if (bracketDepth !== 0) {
        throw new Error(`uBO filter line ${lineNo}: unbalanced "[" in ${label}`);
    }
    return tokens;
}

function isNativeCssSelector(selector: string): boolean {
    const parsed = RuleParser.parse(`example.com##${selector}`, PARSER_OPTIONS);
    if (parsed.category !== RuleCategory.Cosmetic || parsed.exception) return false;
    if (parsed.type !== CosmeticRuleType.ElementHidingRule) return false;
    const converted = RuleConverter.convertToAdg(parsed);
    if (converted.result.length !== 1) return false;
    const adg = converted.result[0];
    return (
        adg.category === RuleCategory.Cosmetic &&
        adg.type === CosmeticRuleType.ElementHidingRule &&
        adg.separator.value === CosmeticRuleSeparator.ElementHiding
    );
}

function hasTopLevelCombinatorOrComma(tokens: readonly RawToken[]): boolean {
    let parenDepth = 0;
    let bracketDepth = 0;
    for (const token of tokens) {
        const s = token.slice;
        if (s === "(" || (s.length > 1 && s.endsWith("(") && !isQuotedString(s))) {
            parenDepth++;
        } else if (s === ")") {
            parenDepth--;
        } else if (s === "[") {
            bracketDepth++;
        } else if (s === "]") {
            bracketDepth--;
        } else if (parenDepth === 0 && bracketDepth === 0) {
            if (!s.trim() || COMBINATOR_OR_COMMA_RE.test(s)) {
                return true;
            }
        }
    }
    return false;
}

function hasTopLevelComma(tokens: readonly RawToken[]): boolean {
    let parenDepth = 0;
    let bracketDepth = 0;
    for (const token of tokens) {
        const s = token.slice;
        if (s === "(" || (s.length > 1 && s.endsWith("(") && !isQuotedString(s))) {
            parenDepth++;
        } else if (s === ")") {
            parenDepth--;
        } else if (s === "[") {
            bracketDepth++;
        } else if (s === "]") {
            bracketDepth--;
        } else if (parenDepth === 0 && bracketDepth === 0 && s === ",") {
            return true;
        }
    }
    return false;
}

/**
 * Matches the single supported procedural pattern `<subject>:has(:upward(<ancestor>))`
 * and compiles it to `${ancestor} ${subject}` when both parts are native CSS and
 * `<subject>` is a single compound selector.
 */
function compileHasUpward(
    rawSelector: string,
    tokens: readonly RawToken[],
    lineNo: number
): string {
    // Must end with `:<has>(:<upward>(<ancestor>))`
    if (tokens.length < 7) {
        throw new Error(`uBO filter line ${lineNo}: unsupported extended CSS selector`);
    }
    const last = tokens[tokens.length - 1];
    const secondLast = tokens[tokens.length - 2];
    if (last.slice !== ")" || secondLast.slice !== ")") {
        throw new Error(`uBO filter line ${lineNo}: unsupported extended CSS selector`);
    }

    // Walk backward from the outer `)` to find its matching `has(` token.
    let depth = 0;
    let hasFuncIdx = -1;
    for (let i = tokens.length - 1; i >= 0; i--) {
        const s = tokens[i].slice;
        if (s === ")") depth++;
        else if (s === "(" || (s.length > 1 && s.endsWith("(") && !isQuotedString(s))) {
            depth--;
            if (depth === 0) {
                hasFuncIdx = i;
                break;
            }
        }
    }

    if (
        hasFuncIdx < 2 ||
        tokens[hasFuncIdx - 1].slice !== ":" ||
        tokens[hasFuncIdx].slice.toLowerCase() !== "has(" ||
        tokens[hasFuncIdx + 1].slice !== ":" ||
        tokens[hasFuncIdx + 2].slice.toLowerCase() !== "upward("
    ) {
        throw new Error(`uBO filter line ${lineNo}: unsupported extended CSS selector`);
    }

    // Walk forward from `upward(` to verify its matching `)` is the penultimate token
    // (rejects forms like `:has(:upward(.p):not(.q))`).
    let upwardDepth = 0;
    let upwardCloseIdx = -1;
    for (let i = hasFuncIdx + 2; i < tokens.length - 1; i++) {
        const s = tokens[i].slice;
        if (s === "(" || (s.length > 1 && s.endsWith("(") && !isQuotedString(s))) {
            upwardDepth++;
        } else if (s === ")") {
            upwardDepth--;
            if (upwardDepth === 0) {
                upwardCloseIdx = i;
                break;
            }
        }
    }
    if (upwardCloseIdx !== tokens.length - 2) {
        throw new Error(`uBO filter line ${lineNo}: unsupported extended CSS selector`);
    }

    const subjectTokens = tokens.slice(0, hasFuncIdx - 1);
    const subject = rawSelector.slice(0, tokens[hasFuncIdx - 1].start).trim();
    const ancestorStart = tokens[hasFuncIdx + 2].end;
    const ancestorEnd = secondLast.start;
    const ancestor = rawSelector.slice(ancestorStart, ancestorEnd).trim();
    const ancestorTokens = tokens.slice(hasFuncIdx + 3, tokens.length - 2);

    if (!subject) {
        throw new Error(`uBO filter line ${lineNo}: empty subject in :has(:upward(...))`);
    }
    if (hasTopLevelCombinatorOrComma(subjectTokens)) {
        throw new Error(
            `uBO filter line ${lineNo}: combinators/commas in :has(:upward(...)) subject are unsupported`
        );
    }
    if (!ancestor || NUMERIC_RE.test(ancestor)) {
        throw new Error(`uBO filter line ${lineNo}: :upward() requires a CSS selector ancestor`);
    }
    if (hasTopLevelComma(ancestorTokens)) {
        throw new Error(`uBO filter line ${lineNo}: comma list in :upward() is unsupported`);
    }
    if (!isNativeCssSelector(subject) || !isNativeCssSelector(ancestor)) {
        throw new Error(
            `uBO filter line ${lineNo}: unsupported procedural selector inside :has(:upward(...))`
        );
    }

    return `${ancestor} ${subject} { display: none !important; }`;
}

function parseHosts(
    domains: Array<{ value: string; exception: boolean }>,
    lineNo: number
): string[] {
    if (!domains.length) {
        throw new Error(`uBO filter line ${lineNo}: generic (domainless) filters are unsupported`);
    }
    const hosts: string[] = [];
    for (const domain of domains) {
        if (domain.exception) {
            throw new Error(
                `uBO filter line ${lineNo}: negated domain "~${domain.value}" is unsupported`
            );
        }
        const host = domain.value.trim().toLowerCase();
        if (!EXACT_HOST_RE.test(host) && !WILDCARD_TLD_RE.test(host)) {
            throw new Error(
                `uBO filter line ${lineNo}: invalid or unsupported host "${domain.value}"`
            );
        }
        hosts.push(host);
    }
    return hosts;
}

/**
 * Parses a uBO cosmetic filter list using `@adguard/agtree` and compiles supported
 * rules into native CSS. Fails loudly on unrecognized or unsupported syntax.
 */
export function parseUboFilters(source: string): UboFilterRule[] {
    const lines = source.split(/\r?\n/);
    const rules: UboFilterRule[] = [];
    let seenFilter = false;

    for (let i = 0; i < lines.length; i++) {
        const lineNo = i + 1;
        const trimmed = lines[i].trim();
        if (!trimmed || trimmed.startsWith("!")) continue;
        if (!seenFilter && !trimmed.includes("#")) continue;

        let parsed;
        try {
            parsed = RuleParser.parse(trimmed, PARSER_OPTIONS);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(`uBO filter line ${lineNo}: ${msg}`);
        }

        if (parsed.category !== RuleCategory.Cosmetic) {
            throw new Error(
                `uBO filter line ${lineNo}: expected cosmetic filter, got ${parsed.category} (${parsed.type})`
            );
        }
        if (parsed.exception) {
            throw new Error(`uBO filter line ${lineNo}: exception filters are unsupported`);
        }
        if (
            parsed.type !== CosmeticRuleType.ElementHidingRule &&
            parsed.type !== CosmeticRuleType.CssInjectionRule
        ) {
            throw new Error(
                `uBO filter line ${lineNo}: unsupported cosmetic rule type "${parsed.type}"`
            );
        }

        const hosts = parseHosts(parsed.domains.children, lineNo);
        seenFilter = true;

        const converted = RuleConverter.convertToAdg(parsed);
        if (converted.result.length !== 1) {
            throw new Error(`uBO filter line ${lineNo}: filter expanded to unexpected rule count`);
        }
        const adg = converted.result[0];
        if (adg.category !== RuleCategory.Cosmetic || adg.exception) {
            throw new Error(`uBO filter line ${lineNo}: unexpected converted rule`);
        }

        let css: string;
        if (parsed.type === CosmeticRuleType.CssInjectionRule) {
            if (
                adg.type !== CosmeticRuleType.CssInjectionRule ||
                adg.body.remove ||
                adg.separator.value !== CosmeticRuleSeparator.AdgCssInjection
            ) {
                throw new Error(`uBO filter line ${lineNo}: unsupported CSS injection action`);
            }
            const selector = parsed.body.selectorList.value.trim();
            const declarations = parsed.body.declarationList?.value.trim() ?? "";
            if (!selector) {
                throw new Error(`uBO filter line ${lineNo}: empty selector in CSS injection rule`);
            }
            if (!declarations) {
                throw new Error(`uBO filter line ${lineNo}: empty declarations in :style() rule`);
            }
            validateCssFragment(selector, "selector", lineNo);
            validateCssFragment(declarations, "style declarations", lineNo);
            css = `${selector} { ${declarations} }`;
        } else {
            if (adg.type !== CosmeticRuleType.ElementHidingRule) {
                throw new Error(`uBO filter line ${lineNo}: unexpected converted rule type`);
            }
            const selector = parsed.body.selectorList.value.trim();
            if (!selector) {
                throw new Error(`uBO filter line ${lineNo}: empty selector`);
            }
            const tokens = validateCssFragment(selector, "selector", lineNo);
            if (adg.separator.value === CosmeticRuleSeparator.ElementHiding) {
                css = `${selector} { display: none !important; }`;
            } else if (adg.separator.value === CosmeticRuleSeparator.ExtendedElementHiding) {
                css = compileHasUpward(selector, tokens, lineNo);
            } else {
                throw new Error(
                    `uBO filter line ${lineNo}: unsupported separator "${adg.separator.value}"`
                );
            }
        }

        rules.push({ hosts, css });
    }

    if (rules.length === 0) {
        throw new Error("uBO filter list contained 0 valid cosmetic filter rules");
    }

    return rules;
}
