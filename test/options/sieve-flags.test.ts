import assert from "node:assert/strict";
import test from "node:test";
import {
    RULE_FLAG_BITS,
    hasRuleFlag,
    setRuleFlagBit
} from "../../src/options/sieve/sieve-flags.ts";

test("RULE_FLAG_BITS encodes link as bit 1 and img as bit 2", () => {
    assert.deepEqual(RULE_FLAG_BITS, { link: 1, img: 2 });
});

test("setRuleFlagBit and hasRuleFlag round-trip link/img dc and loop flags", () => {
    const rule: { link: string; img: string; dc?: number; loop?: number } = {
        link: "^https://example\\.com/",
        img: "^https://cdn\\.example\\.com/"
    };
    setRuleFlagBit(rule, "link", "dc", true);
    setRuleFlagBit(rule, "link", "loop", true);
    setRuleFlagBit(rule, "img", "loop", true);

    assert.equal(rule.dc, 1);
    assert.equal(rule.loop, 3);
    assert.equal(hasRuleFlag(rule, "link", "dc"), true);
    assert.equal(hasRuleFlag(rule, "img", "dc"), false);
    assert.equal(hasRuleFlag(rule, "link", "loop"), true);
    assert.equal(hasRuleFlag(rule, "img", "loop"), true);
});

test("flags require matching target pattern and ignore unchecked/unknown values", () => {
    const rule: { link: string; dc?: number } = { link: "^https://example\\.com/" };
    setRuleFlagBit(rule, "img", "dc", true);
    setRuleFlagBit(rule, "link", "dc", false);
    setRuleFlagBit(rule, "other", "dc", true);

    assert.equal(rule.dc, undefined);
    assert.equal(hasRuleFlag({ dc: 3, link: "a" }, "img", "dc"), false);
    assert.equal(hasRuleFlag(null, "link", "dc"), false);
});
