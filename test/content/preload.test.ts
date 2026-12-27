import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../../src/content/runtime/timers.ts";
import { testGlobals } from "../helpers/globals.ts";

test("_preload picks HD URL when hiRes is true, decodes &amp;, and skips non-string entries", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({ hz: { hiRes: true } } as never);
    const { createPreloadMethods } = await import("../../src/content/resolver/preload.ts");

    const loadedSrcs: string[] = [];
    class FakeImage {
        set src(v: string) {
            loadedSrcs.push(v);
        }
    }

    const slices = {
        popup: { state: 1 },
        hover: {}
    };
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
    const { _preload } = createPreloadMethods(
        slices as never,
        {} as never,
        createTestViewerContext({
            modules: { resolver: { httpPrepend: (u: string) => "https:" + u } }
        }),
        { ImageCtor: FakeImage as never }
    );

    _preload([
        { src: "https://example.com/obj.mp4", label: "720p" },
        "https://example.com/sd.jpg",
        "#//cdn.example.com/hd.jpg?a=1&amp;b=2"
    ]);
    assert.deepEqual(loadedSrcs, ["https://cdn.example.com/hd.jpg?a=1&b=2"]);
});

test("preload() observes DOM additions via MutationObserver and disconnects on preload(false)", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({ hz: { hiRes: false } } as never);
    const { createPreloadMethods } = await import("../../src/content/resolver/preload.ts");

    const loadedSrcs: string[] = [];
    class FakeImage {
        set src(value: string) {
            loadedSrcs.push(value);
        }
    }

    const observerRef: {
        cb: ((records: Array<{ addedNodes: unknown[] }>) => void) | null;
    } = { cb: null };
    let observedTarget: unknown = null;
    let disconnected = false;
    class FakeMutationObserver {
        constructor(cb: (records: Array<{ addedNodes: unknown[] }>) => void) {
            observerRef.cb = cb;
        }
        observe(target: unknown) {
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
        hover: {} as Record<string, unknown>
    };
    const timers = createTimerRegistry({
        setTimeout: () => 1,
        clearTimeout() {},
        setInterval: () => 1,
        clearInterval() {}
    } as never);

    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
    const { preload } = createPreloadMethods(
        slices as never,
        { body } as never,
        createTestViewerContext({
            timers,
            hostFind: (node: unknown) => (node as { href?: string }).href,
            modules: { resolver: { httpPrepend: (url: string) => "https:" + url } }
        }),
        {
            ImageCtor: FakeImage as never,
            ObserverCtor: FakeMutationObserver as never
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
    observerRef.cb?.([{ addedNodes: [addedLink] }]);
    assert.deepEqual(loadedSrcs, ["https://example.com/new.jpg"]);

    preload(false);
    assert.equal(disconnected, true);
    assert.equal(slices.hover.preloading, undefined);
});
