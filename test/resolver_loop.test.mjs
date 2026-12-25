import assert from "node:assert/strict";
import test from "node:test";

test("resolver.find() does not throw when recursing with synthetic { href } target", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };

    const { setCfg } = await import("../src/common/app.mjs");
    setCfg({
        hz: { debugRules: false, history: false },
        sieve: [{ link: /^example\.com\/step1/i, to: "https://example.com/final.jpg" }]
    });

    const { createResolverMethods } = await import("../src/content/resolver.mjs");
    const { createMediaCache } = await import("../src/content/cache.mjs");
    const { createTimerRegistry } = await import("../src/content/timers.mjs");
    const viewer = {
        rgxHTTPs: /^https?:\/\/(?:www\.)?/,
        pageProtocol: "https:",
        HLP: { href: "" },
        httpPrepend: (url) => url,
        normalizeURL: (url) => url,
        toFunction: () => true,
        _replace: (_rule, _addr, _http, _param, to) => to,
        replace(rule, addr, http, param, trg) {
            return this._replace(rule, addr, http, param, rule.to, trg);
        },
        getImages: () => null,
        listen_attr_changes() {}
    };
    const win = { HTMLElement: class {}, location: { href: "https://other.example/" } };
    const doc = { body: {} };
    const { find } = createResolverMethods(viewer, win, doc, {
        cache: createMediaCache(),
        timers: createTimerRegistry(),
        isDisabled: () => false,
        isUrlIgnored: () => false,
        getElementsFromPoint: () => [],
        getTopWinSize: () => [1920, 1080]
    });

    assert.doesNotThrow(() => {
        find({ href: "https://example.com/step1", IMGS_TRG: {}, IMGS_loop_count: 1 });
    });
});
