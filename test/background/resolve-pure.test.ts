import assert from "node:assert/strict";
import test from "node:test";
import {
    extractResolvedMatch,
    interpolateResPatterns,
    withBaseURI
} from "../../src/background/resolve.ts";
import { compileSieveRules, mergeSieveRules } from "../../src/common/sieve-store.ts";

test("withBaseURI resolves absolute, relative, protocol-relative, and origin-only bases", () => {
    assert.equal(withBaseURI("https://example.com", "pic.jpg"), "https://example.com/pic.jpg");
    assert.equal(withBaseURI("https://example.com/a/b", "/pic.jpg"), "https://example.com/pic.jpg");
    assert.equal(
        withBaseURI("https://example.com/a/b", "//cdn.test/x.jpg", true),
        "https://cdn.test/x.jpg"
    );
    assert.equal(
        withBaseURI("https://example.com/a/b", "//cdn.test/x.jpg", false),
        "//cdn.test/x.jpg"
    );
    assert.equal(
        withBaseURI("https://example.com/a/b", "https://other.test/x.jpg"),
        "https://other.test/x.jpg"
    );
});

test("interpolateResPatterns escapes captured values and preserves literal $ anchor", () => {
    const patterns = interpolateResPatterns([/^https:\/\/host\.test\/$1\/[a-z]+$/i], {
        0: "full",
        1: "a+b(1)",
        length: 2
    });
    assert.equal(
        (patterns[0] as RegExp).source,
        "^https:\\/\\/host\\.test\\/a\\+b\\(1\\)\\/[a-z]+$"
    );
});

test("interpolateResPatterns handles $10+ indices and escaped backslash before $N", () => {
    const params: Record<number, string> & { length: number } = { length: 12 };
    for (let i = 0; i < 12; i++) params[i] = `v${i}`;
    params[10] = "ten+val";
    params[1] = "one";

    const [multi] = interpolateResPatterns([/path\/$10\/$1\/end/i], params);
    assert.equal((multi as RegExp).source, "path\\/ten\\+val\\/one\\/end");

    const [escaped] = interpolateResPatterns([/literal\\\$1\/real\\\\$1\/missing$99/i], params);
    assert.equal((escaped as RegExp).source, "literal\\\\\\$1\\/real\\\\\\\\one\\/missing$99");
});

test("extractResolvedMatch handles multi-capture captions and malformed percent-encoding", () => {
    const multi = extractResolvedMatch(
        '<a href="/big.jpg">Caption</a>',
        [/href="([^"]+)">([^<]+)</i],
        "https://example.com/page",
        {},
        "link"
    );
    assert.deepEqual(multi, { matched: true, value: ["https://example.com/big.jpg", "Caption"] });

    const malformed = extractResolvedMatch(
        'href="/%E0%A4%A.jpg"',
        [/href="([^"]+)"/i],
        "https://example.com/page",
        { dc: 1 },
        "link"
    );
    assert.deepEqual(malformed, { matched: true, value: "https://example.com/%E0%A4%A.jpg" });

    assert.deepEqual(
        extractResolvedMatch("nope", [/href="([^"]+)"/i], "https://example.com/", {}),
        {
            matched: false,
            value: null
        }
    );
});

test("mergeSieveRules keeps custom _ rules and preserves off state unless updateState is set", () => {
    const cur = {
        _custom: { link: "a" },
        r1: { link: "old", off: true },
        removed: { link: "gone" }
    };
    const next = { r1: { link: "new" }, r2: { link: "two" } };
    assert.deepEqual(mergeSieveRules(cur, next, false), {
        _custom: { link: "a", off: undefined },
        r1: { link: "new", off: true },
        r2: { link: "two" }
    });
    assert.deepEqual(
        mergeSieveRules(
            {
                _custom: { link: "a" },
                r1: { link: "old", off: true },
                removed: { link: "gone" }
            },
            { r1: { link: "new" } },
            true
        ),
        {
            _custom: { link: "a" },
            r1: { link: "new" }
        }
    );
});

test("compileSieveRules reports disabled rules separately and strips notes", () => {
    const compiled = compileSieveRules({
        offRule: { link: "a", off: true },
        active: { link: "b", res: 'href="([^"]+)"', to: "$1\n$2", note: "strip me" }
    });
    assert.deepEqual(compiled.disabledRules, ["offRule"]);
    assert.equal(compiled.errors.length, 0);
    assert.equal(compiled.cachedSieve.length, 1);
    assert.equal(compiled.cachedSieve[0].note, undefined);
    assert.deepEqual(compiled.cachedSieve[0].to, ["$1", "$2"]);
    assert.equal(compiled.cachedSieveRes.length, 1);
});
