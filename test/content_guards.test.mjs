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
    const slices = {
        dom: { HLP: null },
        hover: { resolving: [] },
        popup: { state: 0, fireHide: false, hideTime: 0 }
    };
    const resolver = createResolverMethods(
        slices,
        globalThis,
        { body: {} },
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            isUrlIgnored: () => false,
            getElementsFromPoint: () => [],
            getTopWinSize: () => [1920, 1080],
            isEnlargeable: () => false,
            onMessage: async (msg) => {
                received.push(msg);
                return "https://example.com/full.jpg";
            },
            prepareCaption: () => {},
            showMsg: () => {}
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
    assert.deepEqual(received[0].params.url, ["https://example.com/thumb.jpg"]);
    assert.equal(received[0].return_url, false);
});

test("isVideo() returns false when uninitialized or deinited", async () => {
    await setupContentGlobals();
    const { createEventController } = await import("../src/content/events.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");

    const slices = {
        dom: { CNT: undefined, VID: undefined, VIDEOJS: undefined },
        hover: {},
        input: {},
        media: {},
        popup: {}
    };
    const { methods } = createEventController(
        slices,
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
    slices.dom.CNT = slices.dom.VID = slices.dom.VIDEOJS = null;
    assert.equal(methods.isVideo(), false);

    const vidEl = {};
    slices.dom.CNT = slices.dom.VID = vidEl;
    assert.equal(methods.isVideo(), true);
});

test("onContextMenu() does not throw when viewer.DIV is null", async () => {
    await setupContentGlobals();
    const { createEventController } = await import("../src/content/events.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");

    const slices = {
        dom: { DIV: null, ROOT: null },
        hover: {},
        input: {},
        media: {},
        popup: { state: 0 }
    };
    const controller = createEventController(
        slices,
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

test("openVideojs() retries after being deinited during injectJs", async () => {
    await setupContentGlobals();
    const { createVideoMethods } = await import("../src/content/video.ts");

    let resolveFirst;
    let injectCalls = 0;
    const slices = {
        dom: {
            VID: { style: { display: "" } },
            VIDEOJS: null,
            DIV: { curdeg: 0 },
            CNT: null
        },
        hover: {},
        media: {}
    };
    const video = createVideoMethods(slices, {
        injectCss: () => {},
        injectJs: () => {
            injectCalls++;
            if (injectCalls === 1) {
                return new Promise((resolve) => {
                    resolveFirst = resolve;
                });
            }
            return new Promise(() => {});
        }
    });

    const loadPromise = video.openVideojs("https://example.com/clip.mp4");

    // Simulate deinit before the first injectJs resolves
    slices.dom.VID = null;
    slices.dom.DIV = null;
    resolveFirst();
    await loadPromise;

    // A subsequent openVideojs() must be able to retry loading instead of staying wedged
    slices.dom.VID = { style: { display: "" } };
    slices.dom.DIV = { curdeg: 0 };
    video.openVideojs("https://example.com/retry.mp4");
    assert.equal(injectCalls, 2);
});

test("media-loader reset() prevents a pending video.js ready callback from running", async () => {
    await setupContentGlobals();
    const { createMediaLoader } = await import("../src/content/media-loader.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");

    let openedStaleVideo = false;
    const noop = () => {};
    const classList = { add: noop, remove: noop, toggle: noop, contains: () => false };
    const mkEl = () => ({ style: {}, classList, dataset: {}, removeAttribute: noop });
    const slices = {
        dom: {
            DIV: mkEl(),
            CNT: mkEl(),
            IMG: mkEl(),
            VID: mkEl(),
            LDR: mkEl(),
            CUR: mkEl(),
            TBAR: mkEl()
        },
        hover: {},
        input: {},
        media: {
            onVideojsReady: () => {
                openedStaleVideo = true;
            }
        },
        popup: {
            anim: {}
        }
    };
    const loader = createMediaLoader(
        slices,
        { removeEventListener: noop, addEventListener: noop },
        { documentElement: { classList, addEventListener: noop }, addEventListener: noop },
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            rotate: noop,
            resetWheelState: noop,
            getTopWinSize: () => [1920, 1080],
            create: noop,
            show: noop,
            httpPrepend: (u) => u,
            openVideojs: noop,
            setPlayerNaturalSize: noop,
            hideCaption: noop,
            resetNode: noop,
            switchToHiResInFZ: () => false,
            hiResToggle: noop,
            HD_cursor: noop,
            setState: noop,
            showHVR: noop,
            setCursor: noop,
            gallery: noop,
            onMove: noop,
            onWheel: noop,
            onKeyupPause: noop,
            onFzClickAct: noop,
            onFzDragEnd: noop,
            onPageScroll: noop,
            onMouseLeave: noop
        }
    );
    loader.reset();
    slices.media.onVideojsReady?.();
    assert.equal(openedStaleVideo, false);
});
