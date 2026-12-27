import assert from "node:assert/strict";
import test from "node:test";
import {
    findDuplicateRuleNames,
    matchesRuleSearch,
    normalizeRuleName,
    parseRuleSearchQuery,
    serializeRuleExport,
    validateRegexPattern
} from "../../src/options/sieve/sieve-validation.ts";

test("normalizeRuleName collapses internal whitespace and trims edges", () => {
    assert.equal(normalizeRuleName("  foo\t  bar\nbaz  "), "foo bar baz");
});

test("findDuplicateRuleNames returns unique regex-escaped duplicate names", () => {
    assert.deepEqual(findDuplicateRuleNames(["a[1]", "b", "a[1]", "a[1]", "b"]), ["a\\[1\\]", "b"]);
    assert.deepEqual(findDuplicateRuleNames(["one", "two"]), []);
});

test("validateRegexPattern accepts valid patterns and reports syntax errors", () => {
    assert.deepEqual(validateRegexPattern("^https://example\\.com/\\d+$"), { valid: true });
    const bad = validateRegexPattern("[unclosed");
    assert.equal(bad.valid, false);
    assert.match(bad.error, /Invalid regular expression|Unterminated/);
});

test("serializeRuleExport formats selected subsets, full exports, and rejects empty output", () => {
    const rules = {
        first: { link: "a" },
        second: { link: "b" }
    };
    assert.equal(serializeRuleExport({}, []), null);
    assert.deepEqual(serializeRuleExport(rules, ["first"]), {
        json: JSON.stringify({ first: { link: "a" } }, null, 2),
        fileStem: "first"
    });
    assert.deepEqual(serializeRuleExport(rules, ["first", "second"]), {
        json: JSON.stringify(rules, null, 2),
        fileStem: "rules"
    });
    assert.deepEqual(serializeRuleExport(rules, []), {
        json: JSON.stringify(rules, null, 2),
        fileStem: "sieve"
    });
});

test("parseRuleSearchQuery and matchesRuleSearch support invert, note, and full-rule modes", () => {
    const rule = { link: "example\\.com", note: "cool note" };
    assert.equal(matchesRuleSearch("Demo", rule, parseRuleSearchQuery("demo")), true);
    assert.equal(matchesRuleSearch("Demo", rule, parseRuleSearchQuery("!demo")), false);
    assert.equal(matchesRuleSearch("Demo", rule, parseRuleSearchQuery("cool")), false);
    assert.equal(matchesRuleSearch("Demo", rule, parseRuleSearchQuery("cool ")), true);
    assert.equal(matchesRuleSearch("Demo", rule, parseRuleSearchQuery("example ")), false);
    assert.equal(matchesRuleSearch("Demo", rule, parseRuleSearchQuery("example  ")), true);
});
