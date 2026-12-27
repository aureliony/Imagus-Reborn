import assert from "node:assert/strict";
import test from "node:test";
import { shouldResetForStyleChange } from "../../src/content/runtime/utils.ts";

test("shouldResetForStyleChange handles null oldValue without throwing", () => {
    assert.equal(shouldResetForStyleChange(null, 'url("https://example.com/a.jpg")', ""), true);
    assert.equal(shouldResetForStyleChange(null, "", ""), false);
    assert.equal(shouldResetForStyleChange(null, "", "opacity: 0.5;"), true);
});

test("shouldResetForStyleChange skips reset when backgroundImage is unchanged and no opacity", () => {
    const oldStyle = "background-image: url(https://example.com/a.jpg); color: red;";
    assert.equal(
        shouldResetForStyleChange(oldStyle, 'url("https://example.com/a.jpg")', oldStyle),
        false
    );
    assert.equal(
        shouldResetForStyleChange(oldStyle, 'url("https://example.com/b.jpg")', oldStyle),
        true
    );
    assert.equal(
        shouldResetForStyleChange(
            oldStyle,
            'url("https://example.com/a.jpg")',
            `${oldStyle} opacity: 1;`
        ),
        true
    );
});
