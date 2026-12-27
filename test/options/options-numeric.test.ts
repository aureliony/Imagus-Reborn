import assert from "node:assert/strict";
import test from "node:test";
import { parseNumericField } from "../../src/options/numeric.ts";

test("select.number fields with undefined min/max keep their numeric value", () => {
    assert.equal(
        parseNumericField({
            value: "2",
            defaultValue: undefined,
            min: undefined,
            max: undefined
        } as never),
        2
    );
    assert.equal(
        parseNumericField({
            value: "0",
            defaultValue: undefined,
            min: undefined,
            max: undefined
        } as never),
        0
    );
});

test("partial min/max bounds only clamp the defined side", () => {
    assert.equal(parseNumericField({ value: "15", defaultValue: "0", min: "0", max: "" }), 15);
    assert.equal(parseNumericField({ value: "-5", defaultValue: "0", min: "0", max: "" }), 0);
    assert.equal(parseNumericField({ value: "150", defaultValue: "0", min: "", max: "100" }), 100);
    assert.equal(parseNumericField({ value: "50", defaultValue: "0", min: "", max: "100" }), 50);
});

test("both min and max bounds clamp out-of-range values", () => {
    assert.equal(parseNumericField({ value: "5", defaultValue: "50", min: "10", max: "100" }), 10);
    assert.equal(parseNumericField({ value: "50", defaultValue: "50", min: "10", max: "100" }), 50);
    assert.equal(
        parseNumericField({ value: "200", defaultValue: "50", min: "10", max: "100" }),
        100
    );
});

test("empty or invalid values fall back to defaultValue or 0", () => {
    assert.equal(parseNumericField({ value: "", defaultValue: "50", min: "10", max: "100" }), 50);
    assert.equal(parseNumericField({ value: "abc", defaultValue: "", min: "", max: "" }), 0);
    assert.equal(parseNumericField({ value: "abc", defaultValue: "5", min: "10", max: "100" }), 10);
    assert.equal(
        parseNumericField({
            value: "",
            defaultValue: undefined,
            min: undefined,
            max: undefined
        } as never),
        0
    );
});

test("decimal values are preserved", () => {
    assert.equal(
        parseNumericField({ value: "0.75", defaultValue: "0.5", min: "0", max: "1" }),
        0.75
    );
});
