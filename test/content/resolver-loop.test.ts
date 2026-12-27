import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

test("resolver.find() does not throw when recursing with synthetic { href } target", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };

    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({
        hz: { debugRules: false, history: false },
        sieve: [{ link: /^example\.com\/step1/i, to: "https://example.com/final.jpg" }]
    } as never);

    const { createResolverMethods } = await import("../../src/content/resolver/resolver.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");
    const slices = {
        dom: { helperLink: { href: "" } },
        hover: {
            httpsRe: /^https?:\/\/(?:www\.)?/,
            pageProtocol: "https:",
            resolving: []
        },
        popup: { state: 0, hidePending: false, hideTime: 0 }
    };
    const win = {
        HTMLElement: class {},
        location: { href: "https://other.example/" },
        getComputedStyle: () => ({})
    };
    const doc = { body: {} };
    const { find } = createResolverMethods(slices as never, win as never, doc as never, {
        cache: createMediaCache(),
        timers: createTimerRegistry(),
        isDisabled: () => false,
        isUrlIgnored: () => false,
        getElementsFromPoint: () => [],
        getTopWinSize: () => [1920, 1080],
        isEnlargeable: () => false,
        onMessage: () => {},
        prepareCaption: () => {},
        showMsg: () => {}
    });

    assert.doesNotThrow(() => {
        find({ href: "https://example.com/step1", IMGS_TRG: {}, IMGS_loop_count: 1 } as never);
    });
});

test("resolver.find() matches img rules, picks largest srcset candidate, and extracts captions", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };

    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({
        hz: { debugRules: false, history: false, actTrigger: "shift" },
        sieve: [{ img: /^example\.com\/thumb\/(.+)/i, to: "https://example.com/full/$1" }]
    } as never);

    const { createResolverMethods } = await import("../../src/content/resolver/resolver.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");

    const captions: unknown[] = [];
    const slices = {
        dom: { helperLink: { href: "" } },
        hover: {
            httpsRe: /^https?:\/\/(?:www\.)?/,
            pageProtocol: "https:",
            resolving: []
        },
        popup: { state: 0, hidePending: false, hideTime: 0 }
    };
    const win = {
        HTMLElement: class {},
        location: { href: "https://other.example/" },
        getComputedStyle: () => ({})
    };
    const doc = { body: {}, baseURI: "https://example.com/" };
    const { find } = createResolverMethods(slices as never, win as never, doc as never, {
        cache: createMediaCache(),
        timers: createTimerRegistry(),
        isDisabled: () => false,
        isUrlIgnored: () => false,
        getElementsFromPoint: () => [],
        getTopWinSize: () => [1920, 1080],
        isEnlargeable: (_el: unknown, candidate?: { naturalWidth?: number }) =>
            Boolean(candidate && (candidate.naturalWidth ?? 0) >= 800),
        onMessage: () => {},
        prepareCaption: (_trg: unknown, text: unknown) => captions.push(text),
        showMsg: () => {}
    });

    // Image rule match + title caption extraction
    const imgTarget: Record<string, unknown> = {
        nodeType: 1,
        localName: "img",
        src: "https://example.com/thumb/cat.jpg",
        currentSrc: "https://example.com/thumb/cat.jpg",
        alt: "Cat alt",
        title: "Cat title",
        naturalWidth: 100,
        naturalHeight: 100,
        style: {},
        hasAttribute: (name: string) => name === "src",
        getAttribute: (name: string) =>
            name === "src" ? "https://example.com/thumb/cat.jpg" : null,
        parentNode: null,
        clientWidth: 100,
        clientHeight: 100
    };
    const matched = find(imgTarget as never);
    assert.equal(matched, "https://example.com/full/cat.jpg");
    assert.equal(imgTarget.IMGS_caption, "Cat title");
    assert.deepEqual(captions, ["Cat title"]);

    // Fallback srcset picks largest candidate + alt caption
    captions.length = 0;
    const srcsetTarget: Record<string, unknown> = {
        nodeType: 1,
        localName: "img",
        src: "https://cdn.example.com/small.jpg",
        currentSrc: "https://cdn.example.com/small.jpg",
        alt: "Mountain",
        title: "",
        naturalWidth: 200,
        naturalHeight: 100,
        style: {},
        hasAttribute: (name: string) => name === "src" || name === "srcset",
        getAttribute: (name: string) =>
            name === "src"
                ? "https://cdn.example.com/small.jpg"
                : name === "srcset"
                  ? "https://cdn.example.com/med.jpg 400w, https://cdn.example.com/big.jpg 1200w"
                  : null,
        parentNode: null,
        clientWidth: 200,
        clientHeight: 100
    };
    const fallback = find(srcsetTarget as never);
    assert.equal(fallback, "https://cdn.example.com/big.jpg");
    assert.equal(srcsetTarget.IMGS_caption, "Mountain");
    assert.deepEqual(captions, ["Mountain"]);
});
