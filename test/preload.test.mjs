import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../src/content/timers.ts";

test("_preload picks HD URL when hiRes is true, decodes &amp;, and skips non-string entries", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { setCfg } = await import("../src/common/app.ts");
    setCfg({ hz: { hiRes: true } });
    const { createPreloadMethods } = await import("../src/content/preload.ts");

    const loadedSrcs = [];
    class FakeImage {
        set src(v) {
            loadedSrcs.push(v);
        }
    }

    const slices = {
        popup: { state: 1 },
        hover: {}
    };
    const { _preload } = createPreloadMethods(
        slices,
        {},
        {
            timers: createTimerRegistry(),
            ImageCtor: FakeImage,
            httpPrepend: (u) => "https:" + u,
            find: () => null
        }
    );

    _preload([
        { src: "https://example.com/obj.mp4", label: "720p" },
        "https://example.com/sd.jpg",
        "#//cdn.example.com/hd.jpg?a=1&amp;b=2"
    ]);
    assert.deepEqual(loadedSrcs, ["https://cdn.example.com/hd.jpg?a=1&b=2"]);
});

test("preload() observes DOM additions via MutationObserver and disconnects on preload(false)", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { setCfg } = await import("../src/common/app.ts");
    setCfg({ hz: { hiRes: false } });
    const { createPreloadMethods } = await import("../src/content/preload.ts");

    const loadedSrcs = [];
    class FakeImage {
        set src(value) {
            loadedSrcs.push(value);
        }
    }

    let observerCallback = null;
    let observedTarget = null;
    let disconnected = false;
    class FakeMutationObserver {
        constructor(cb) {
            observerCallback = cb;
        }
        observe(target) {
            observedTarget = target;
        }
        disconnect() {
            disconnected = true;
        }
    }

    const body = {
        nodeType: 1,
        matches: () => false,
        querySelectorAll: () => []
    };
    const slices = {
        popup: { state: 1 },
        hover: {}
    };
    const timers = createTimerRegistry({
        setTimeout: () => 1,
        clearTimeout() {},
        setInterval: () => 1,
        clearInterval() {}
    });

    const { preload } = createPreloadMethods(
        slices,
        { body },
        {
            timers,
            ImageCtor: FakeImage,
            ObserverCtor: FakeMutationObserver,
            httpPrepend: (url) => "https:" + url,
            find: (node) => node.href
        }
    );

    preload();
    assert.equal(observedTarget, body);

    const addedLink = {
        nodeType: 1,
        nodeName: "A",
        childElementCount: 0,
        href: "https://example.com/new.jpg",
        matches: () => true,
        querySelectorAll: () => []
    };
    observerCallback([{ addedNodes: [addedLink] }]);
    assert.deepEqual(loadedSrcs, ["https://example.com/new.jpg"]);

    preload(false);
    assert.equal(disconnected, true);
    assert.equal(slices.hover.preloading, undefined);
});
