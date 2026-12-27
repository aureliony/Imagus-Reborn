import assert from "node:assert/strict";
import test from "node:test";
import {
    decodeIfEnabled,
    dedupeResolvedUrls,
    expandHashTokens,
    httpPrepend,
    parseSrcsetCandidates
} from "../../src/content/resolver/resolver-url.ts";

test("httpPrepend handles relative paths, protocol-relative URLs, and # prefix", () => {
    assert.equal(
        httpPrepend("/img/a.jpg", "https:", "https://example.com"),
        "https://example.com/img/a.jpg"
    );
    assert.equal(httpPrepend("//cdn.example.com/a.jpg", "https:"), "https://cdn.example.com/a.jpg");
    assert.equal(
        httpPrepend("#//cdn.example.com/a.jpg", "https:"),
        "#https://cdn.example.com/a.jpg"
    );
    assert.equal(
        httpPrepend("data:image/png;base64,abc", "https:", "https://example.com"),
        "data:image/png;base64,abc"
    );
});

test("expandHashTokens expands space and %20 delimited token blocks and preserves leading #", () => {
    assert.equal(expandHashTokens("https://example.com/a.jpg"), "https://example.com/a.jpg");
    assert.deepEqual(expandHashTokens("https://example.com/#jpg png#.bin"), [
        "https://example.com/jpg.bin",
        "https://example.com/png.bin"
    ]);
    assert.deepEqual(expandHashTokens("#https://example.com/img.#jpg%20webp#"), [
        "#https://example.com/img.jpg",
        "#https://example.com/img.webp"
    ]);
    assert.equal(expandHashTokens("https://example.com/#only#"), "https://example.com/only");
});

test("decodeIfEnabled respects dc bitmask for link vs img params", () => {
    const encoded = encodeURIComponent(encodeURIComponent("https://example.com/a b.jpg"));
    assert.equal(decodeIfEnabled(encoded, 1, "link"), "https://example.com/a b.jpg");
    assert.equal(decodeIfEnabled(encoded, 1, "img"), encoded);
    assert.equal(decodeIfEnabled(encoded, 2, "link"), encoded);
    assert.equal(decodeIfEnabled(encoded, 2, "img"), "https://example.com/a b.jpg");
    assert.equal(decodeIfEnabled(encoded, 3, "img"), "https://example.com/a b.jpg");
    assert.equal(decodeIfEnabled(encoded, undefined, "link"), encoded);
});

test("parseSrcsetCandidates parses w and x descriptors and keeps URLs with commas", () => {
    const srcset =
        "https://cdn.example.com/w=100,q=80/a.jpg 2x, https://cdn.example.com/b.jpg 1200w, invalid";
    const candidates = parseSrcsetCandidates(srcset, 400);
    assert.deepEqual(candidates, [
        { url: "https://cdn.example.com/b.jpg", width: 1200 },
        { url: "https://cdn.example.com/w=100,q=80/a.jpg", width: 800 }
    ]);
});

test("dedupeResolvedUrls strips single leading #, aborts on matching #imgSrc, and handles fallbackZoom", () => {
    assert.deepEqual(
        dedupeResolvedUrls(
            ["#https://example.com/hi.jpg"],
            "example.com/page",
            "example.com/thumb.jpg",
            false,
            undefined
        ),
        {
            result: "https://example.com/hi.jpg",
            fallbackFlag: false,
            aborted: false,
            clearFallbackZoom: false
        }
    );
    assert.deepEqual(
        dedupeResolvedUrls(
            ["#https://example.com/thumb.jpg"],
            "example.com/page",
            "example.com/thumb.jpg",
            false,
            undefined
        ),
        { result: false, fallbackFlag: false, aborted: true, clearFallbackZoom: false }
    );
    assert.deepEqual(
        dedupeResolvedUrls(
            ["https://example.com/a.jpg", "https://example.com/b.jpg", "https://example.com/c.jpg"],
            "example.com/a.jpg",
            "example.com/thumb.jpg",
            true,
            "https://example.com/fb.jpg"
        ),
        {
            result: ["https://example.com/a.jpg", "https://example.com/b.jpg"],
            fallbackFlag: 1,
            aborted: false,
            clearFallbackZoom: false
        }
    );
    assert.deepEqual(
        dedupeResolvedUrls([], undefined, undefined, false, "https://example.com/fb.jpg"),
        {
            result: "https://example.com/fb.jpg",
            fallbackFlag: false,
            aborted: false,
            clearFallbackZoom: true
        }
    );
});
