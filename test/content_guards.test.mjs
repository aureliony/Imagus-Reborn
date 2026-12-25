import assert from "node:assert/strict";
import test from "node:test";

async function setupContentGlobals(cfgOverride = {}) {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { setCfg } = await import("../src/common/app.ts");
    setCfg({
        hz: {
            autoplay: false,
            hideControlsDelay: 0,
            mediaLoop: "none",
            mediaVolume: 100,
            waitHide: false,
            debugRules: false,
            history: false,
            ...cfgOverride.hz
        },
        tls: {
            opzoom: false,
            ...cfgOverride.tls
        },
        sieve: cfgOverride.sieve || {}
    });
}

test("resolve() returns null and dispatches async onMessage on skip_resolve hit", async () => {
    await setupContentGlobals({
        sieve: {
            r1: {
                res: () => "https://example.com/full.jpg",
                skip_resolve: true
            }
        }
    });
    const { createResolverMethods } = await import("../src/content/resolver.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");

    const received = [];
    const viewer = {
        onMessage: async (msg) => {
            received.push(msg);
            return "https://example.com/full.jpg";
        },
        resolving: [],
        state: 0,
        fireHide: false,
        hideTime: 0
    };
    const resolver = createResolverMethods(
        viewer,
        globalThis,
        { body: {} },
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            isUrlIgnored: () => false,
            getElementsFromPoint: () => [],
            getTopWinSize: () => [1920, 1080]
        }
    );

    const ret = resolver.resolve(
        "https://example.com/thumb.jpg",
        { rule: { id: "r1", skip_resolve: true } },
        { IMGS_c: false }
    );
    assert.equal(ret, null);
    assert.equal(received.length, 1);
    assert.equal(received[0].cmd, "resolved");
    assert.equal(received[0].return_url, false);
    assert.equal(received[0].id, 0);
    assert.equal(viewer.resolving.length, 1);
});

test("isVideo() returns false when uninitialized or deinited", async () => {
    await setupContentGlobals();
    const { createEventController } = await import("../src/content/events.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");

    const viewer = { CNT: undefined, VID: undefined, VIDEOJS: undefined };
    const { methods } = createEventController(
        viewer,
        { addEventListener() {}, removeEventListener() {} },
        { documentElement: { addEventListener() {}, removeEventListener() {} }, body: {} },
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            enableUntilPageReload: () => {},
            rotate: () => {},
            getElementsFromPoint: () => [],
            checkIMG: () => null
        }
    );

    assert.equal(methods.isVideo(), false);
    viewer.CNT = viewer.VID = viewer.VIDEOJS = null;
    assert.equal(methods.isVideo(), false);

    const vidEl = {};
    viewer.CNT = viewer.VID = vidEl;
    assert.equal(methods.isVideo(), true);
});

test("onContextMenu() does not throw when viewer.DIV is null", async () => {
    await setupContentGlobals();
    const { createEventController } = await import("../src/content/events.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");

    const viewer = { DIV: null, ROOT: null, state: 0 };
    const controller = createEventController(
        viewer,
        { addEventListener() {}, removeEventListener() {} },
        { documentElement: { addEventListener() {}, removeEventListener() {} }, body: {} },
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            enableUntilPageReload: () => {},
            rotate: () => {},
            getElementsFromPoint: () => [],
            checkIMG: () => null
        }
    );
    controller.setMdownstart(50);

    assert.doesNotThrow(() => {
        controller.onContextMenu({
            button: 2,
            timeStamp: 100,
            target: {},
            ctrlKey: false,
            shiftKey: false,
            altKey: false
        });
    });
});

test("openVideojs() resets videojsLoading when deinited during injectJs", async () => {
    await setupContentGlobals();
    const { createVideoMethods } = await import("../src/content/video.ts");

    let resolveInject;
    const viewer = {
        VID: { style: { display: "" } },
        VIDEOJS: null,
        DIV: { curdeg: 0 },
        CNT: null
    };
    const video = createVideoMethods(viewer, {
        injectCss: () => {},
        injectJs: () =>
            new Promise((resolve) => {
                resolveInject = resolve;
            })
    });

    const loadPromise = video.openVideojs("https://example.com/clip.mp4");
    assert.equal(viewer.videojsLoading, true);
    assert.equal(typeof viewer.onVideojsReady, "function");

    // Simulate deinit before injectJs resolves
    viewer.VID = null;
    viewer.DIV = null;
    resolveInject();
    await loadPromise;

    assert.equal(viewer.videojsLoading, false);
});

test("media-loader reset() clears stale viewer.onVideojsReady callback", async () => {
    await setupContentGlobals();
    const { createMediaLoader } = await import("../src/content/media-loader.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");

    const noop = () => {};
    const classList = { add: noop, remove: noop, toggle: noop, contains: () => false };
    const mkEl = () => ({ style: {}, classList, dataset: {}, removeAttribute: noop });
    const viewer = {
        onVideojsReady: () => {},
        DIV: mkEl(),
        CNT: mkEl(),
        IMG: mkEl(),
        VID: mkEl(),
        LDR: mkEl(),
        CUR: mkEl(),
        TBAR: mkEl(),
        anim: {},
        hideCaption: noop,
        HD_cursor: noop,
        showHVR: noop,
        setCursor: noop,
        setState: noop,
        gallery: noop,
        reset: undefined
    };
    const loader = createMediaLoader(
        viewer,
        { removeEventListener: noop, addEventListener: noop },
        { documentElement: { classList, addEventListener: noop }, addEventListener: noop },
        { cache: createMediaCache(), timers: createTimerRegistry(), resetWheelState: noop }
    );
    loader.reset();
    assert.equal(viewer.onVideojsReady, null);
});
