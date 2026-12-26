import assert from "node:assert/strict";
import test from "node:test";

test("resolver.find() does not throw when recursing with synthetic { href } target", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };

    const { setCfg } = await import("../src/common/app.ts");
    setCfg({
        hz: { debugRules: false, history: false },
        sieve: [{ link: /^example\.com\/step1/i, to: "https://example.com/final.jpg" }]
    });

    const { createResolverMethods } = await import("../src/content/resolver.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");
    const slices = {
        dom: { HLP: { href: "" } },
        hover: {
            rgxHTTPs: /^https?:\/\/(?:www\.)?/,
            pageProtocol: "https:",
            resolving: []
        },
        popup: { state: 0, fireHide: false, hideTime: 0 }
    };
    const win = {
        HTMLElement: class {},
        location: { href: "https://other.example/" },
        getComputedStyle: () => ({})
    };
    const doc = { body: {} };
    const { find } = createResolverMethods(slices, win, doc, {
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
        find({ href: "https://example.com/step1", IMGS_TRG: {}, IMGS_loop_count: 1 });
    });
});

test("resolver.find() matches img rules, picks largest srcset candidate, and extracts captions", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };

    const { setCfg } = await import("../src/common/app.ts");
    setCfg({
        hz: { debugRules: false, history: false, actTrigger: "shift" },
        sieve: [{ img: /^example\.com\/thumb\/(.+)/i, to: "https://example.com/full/$1" }]
    });

    const { createResolverMethods } = await import("../src/content/resolver.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");

    const captions = [];
    const slices = {
        dom: { HLP: { href: "" } },
        hover: {
            rgxHTTPs: /^https?:\/\/(?:www\.)?/,
            pageProtocol: "https:",
            resolving: []
        },
        popup: { state: 0, fireHide: false, hideTime: 0 }
    };
    const win = {
        HTMLElement: class {},
        location: { href: "https://other.example/" },
        getComputedStyle: () => ({})
    };
    const doc = { body: {}, baseURI: "https://example.com/" };
    const { find } = createResolverMethods(slices, win, doc, {
        cache: createMediaCache(),
        timers: createTimerRegistry(),
        isDisabled: () => false,
        isUrlIgnored: () => false,
        getElementsFromPoint: () => [],
        getTopWinSize: () => [1920, 1080],
        isEnlargeable: (_el, candidate) => Boolean(candidate && candidate.naturalWidth >= 800),
        onMessage: () => {},
        prepareCaption: (_trg, text) => captions.push(text),
        showMsg: () => {}
    });

    // Image rule match + title caption extraction
    const imgTarget = {
        nodeType: 1,
        localName: "img",
        src: "https://example.com/thumb/cat.jpg",
        currentSrc: "https://example.com/thumb/cat.jpg",
        alt: "Cat alt",
        title: "Cat title",
        naturalWidth: 100,
        naturalHeight: 100,
        style: {},
        hasAttribute: (name) => name === "src",
        getAttribute: (name) => (name === "src" ? "https://example.com/thumb/cat.jpg" : null),
        parentNode: null,
        clientWidth: 100,
        clientHeight: 100
    };
    const matched = find(imgTarget);
    assert.equal(matched, "https://example.com/full/cat.jpg");
    assert.equal(imgTarget.IMGS_caption, "Cat title");
    assert.deepEqual(captions, ["Cat title"]);

    // Fallback srcset picks largest candidate + alt caption
    captions.length = 0;
    const srcsetTarget = {
        nodeType: 1,
        localName: "img",
        src: "https://cdn.example.com/small.jpg",
        currentSrc: "https://cdn.example.com/small.jpg",
        alt: "Mountain",
        title: "",
        naturalWidth: 200,
        naturalHeight: 100,
        style: {},
        hasAttribute: (name) => name === "src" || name === "srcset",
        getAttribute: (name) =>
            name === "src"
                ? "https://cdn.example.com/small.jpg"
                : name === "srcset"
                  ? "https://cdn.example.com/med.jpg 400w, https://cdn.example.com/big.jpg 1200w"
                  : null,
        parentNode: null,
        clientWidth: 200,
        clientHeight: 100
    };
    const fallback = find(srcsetTarget);
    assert.equal(fallback, "https://cdn.example.com/big.jpg");
    assert.equal(srcsetTarget.IMGS_caption, "Mountain");
    assert.deepEqual(captions, ["Mountain"]);
});
