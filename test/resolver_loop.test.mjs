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
    const win = { HTMLElement: class {}, location: { href: "https://other.example/" } };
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
