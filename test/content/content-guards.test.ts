import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

interface CfgOverride {
    hz?: Record<string, unknown>;
    tls?: Record<string, unknown>;
    sieve?: Record<string, unknown>;
}

async function setupContentGlobals(cfgOverride: CfgOverride = {}) {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { setCfg } = await import("../../src/common/app.ts");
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
    } as never);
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
    const { createResolverMethods } = await import("../../src/content/resolver/resolver.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");

    const received: Array<{ cmd: string; params: { url: string[] } }> = [];
    const slices = {
        dom: { helperLink: null },
        hover: { resolving: [] },
        popup: { state: 0, hidePending: false, hideTime: 0 }
    };
    const resolver = createResolverMethods(
        slices as never,
        globalThis as never,
        { body: {} } as never,
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            isUrlIgnored: () => false,
            getElementsFromPoint: () => [],
            getWinSize: () => [1920, 1080],
            isEnlargeable: () => false,
            onMessage: async (msg: unknown) => {
                received.push(msg as (typeof received)[number]);
                return "https://example.com/full.jpg";
            },
            prepareCaption: () => {},
            showMsg: () => {}
        }
    );

    const ret = resolver.resolve(
        "https://example.com/thumb.jpg",
        { rule: { id: "r1", skip_resolve: true } } as never,
        { IMGS_c: false } as never
    );
    assert.equal(ret, null);
    assert.equal(received.length, 1);
    assert.equal(received[0].cmd, "resolved");
    assert.deepEqual(received[0].params.url, ["https://example.com/thumb.jpg"]);
});

test("isVideo() returns false when uninitialized or deinited", async () => {
    await setupContentGlobals();
    const { createEventController } = await import("../../src/content/runtime/events.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");

    const slices: {
        dom: { media: unknown; video: unknown; videojs: unknown };
        hover: Record<string, unknown>;
        input: Record<string, unknown>;
        media: Record<string, unknown>;
        popup: Record<string, unknown>;
    } = {
        dom: { media: undefined, video: undefined, videojs: undefined },
        hover: {},
        input: {},
        media: {},
        popup: {}
    };
    const { methods } = createEventController(
        slices as never,
        { addEventListener() {}, removeEventListener() {} } as never,
        {
            documentElement: { addEventListener() {}, removeEventListener() {} },
            body: {}
        } as never,
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            enableUntilPageReload: () => {},
            isVideo: () => false,
            rotate: () => {},
            getElementsFromPoint: () => [],
            checkIMG: () => null
        } as never
    );

    assert.equal(methods.isVideo(), false);
    slices.dom.media = slices.dom.video = slices.dom.videojs = null;
    assert.equal(methods.isVideo(), false);

    const vidEl = {};
    slices.dom.media = slices.dom.video = vidEl;
    assert.equal(methods.isVideo(), true);
});

test("onContextMenu() does not throw when viewer.DIV is null", async () => {
    await setupContentGlobals();
    const { createEventController } = await import("../../src/content/runtime/events.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");

    const slices = {
        dom: { popup: null, root: null },
        hover: {},
        input: {},
        media: {},
        popup: { state: 0 }
    };
    const controller = createEventController(
        slices as never,
        { addEventListener() {}, removeEventListener() {} } as never,
        {
            documentElement: { addEventListener() {}, removeEventListener() {} },
            body: {}
        } as never,
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            enableUntilPageReload: () => {},
            isVideo: () => false,
            rotate: () => {},
            getElementsFromPoint: () => [],
            checkIMG: () => null
        } as never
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
        } as never);
    });
});

test("openVideojs() retries after being deinited during injectJs", async () => {
    await setupContentGlobals();
    const { createVideoMethods } = await import("../../src/content/media/video.ts");

    let resolveFirst!: () => void;
    let injectCalls = 0;
    const slices: {
        dom: { video: unknown; videojs: unknown; popup: unknown; media: unknown };
        hover: Record<string, unknown>;
        media: Record<string, unknown>;
    } = {
        dom: {
            video: { style: { display: "" } },
            videojs: null,
            popup: { rotationDeg: 0 },
            media: null
        },
        hover: {},
        media: {}
    };
    const video = createVideoMethods(
        slices as never,
        {
            injectCss: () => {},
            injectJs: () => {
                injectCalls++;
                if (injectCalls === 1) {
                    return new Promise<void>((resolve) => {
                        resolveFirst = resolve;
                    });
                }
                return new Promise<void>(() => {});
            }
        } as never
    );

    const loadPromise = video.openVideojs("https://example.com/clip.mp4");

    // Simulate deinit before the first injectJs resolves
    slices.dom.video = null;
    slices.dom.popup = null;
    resolveFirst();
    await loadPromise;

    // A subsequent openVideojs() must be able to retry loading instead of staying wedged
    slices.dom.video = { style: { display: "" } };
    slices.dom.popup = { rotationDeg: 0 };
    video.openVideojs("https://example.com/retry.mp4");
    assert.equal(injectCalls, 2);
});

test("media-loader reset() prevents a pending video.js ready callback from running", async () => {
    await setupContentGlobals();
    const { createMediaLoader } = await import("../../src/content/media/media-loader.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");

    let openedStaleVideo = false;
    const noop = () => {};
    const classList = { add: noop, remove: noop, toggle: noop, contains: () => false };
    const mkEl = () => ({ style: {}, classList, dataset: {}, removeAttribute: noop });
    const slices: {
        dom: Record<string, unknown>;
        hover: Record<string, unknown>;
        input: Record<string, unknown>;
        media: { onVideojsReady?: () => void };
        popup: { anim: Record<string, unknown> };
    } = {
        dom: {
            popup: mkEl(),
            media: mkEl(),
            image: mkEl(),
            video: mkEl(),
            loader: mkEl(),
            cursorIndicator: mkEl()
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
        slices as never,
        { removeEventListener: noop, addEventListener: noop } as never,
        {
            documentElement: { classList, addEventListener: noop },
            addEventListener: noop
        } as never,
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            rotate: noop,
            resetWheelState: noop,
            getWinSize: () => [1920, 1080],
            create: noop,
            show: noop,
            httpPrepend: (u: string) => u,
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
            abortMoveListeners: noop,
            abortPopupListeners: noop,
            onPageScroll: noop
        } as never
    );
    loader.reset();
    slices.media.onVideojsReady?.();
    assert.equal(openedStaleVideo, false);
});

test("m_move() does not treat clientX === 0 as a keydown event and guards missing DBOX", async () => {
    await setupContentGlobals();
    const { createEventController } = await import("../../src/content/runtime/events.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");

    const box = { style: { left: "10px", top: "20px", width: "100px", height: "100px" } };
    const slices: {
        dom: Record<string, unknown>;
        hover: { target: unknown };
        input: Record<string, unknown>;
        media: Record<string, unknown>;
        popup: {
            state: number;
            fullZoomMode: string;
            isFullZoomDragging?: boolean;
            x: number;
            y: number;
            boxMetrics: Record<string, number> | undefined;
            loaderSize: { loaderWidth: number; loaderHeight: number };
        };
    } = {
        dom: {
            root: { shadowRoot: { elementsFromPoint: () => [] } },
            popup: box,
            box: box,
            media: { naturalWidth: 100, naturalHeight: 100 }
        },
        hover: { target: {} },
        input: {},
        media: {},
        popup: {
            state: 4,
            fullZoomMode: "pan",
            isFullZoomDragging: true,
            x: 50,
            y: 50,
            boxMetrics: undefined,
            loaderSize: { loaderWidth: 32, loaderHeight: 32 }
        }
    };
    const { methods } = createEventController(
        slices as never,
        { addEventListener() {}, removeEventListener() {} } as never,
        {
            documentElement: { addEventListener() {}, removeEventListener() {} },
            body: {},
            fullscreenElement: null
        } as never,
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            enableUntilPageReload: () => {},
            isVideo: () => false,
            rotate: () => {},
            popupRotation: () => 0,
            getWinSize: () => [1280, 720],
            getCapHeight: () => 0,
            setCursor: () => {},
            setCursorHint: () => {},
            savePointerPos: (e: { clientX?: number; clientY?: number }) => {
                slices.popup.x = e.clientX ?? slices.popup.x;
                slices.popup.y = e.clientY ?? slices.popup.y;
            },
            updateCaption: () => {},
            getElementsFromPoint: () => [],
            checkIMG: () => null
        } as never
    );

    // Missing DBOX must not throw
    assert.doesNotThrow(() => {
        methods.onMouseMove({ target: {}, clientX: 0, clientY: 100 } as never);
    });

    // With DBOX populated, clientX === 0 must pan instead of returning early
    slices.popup.x = 50;
    slices.popup.y = 50;
    slices.popup.boxMetrics = {
        paddingBorderX: 0,
        paddingBorderY: 0,
        marginX: 0,
        marginY: 0,
        marginLeft: 0,
        marginTop: 0
    };
    methods.onMouseMove({ target: {}, clientX: 0, clientY: 100 } as never);
    assert.equal(box.style.left, "-40px");

    // Genuine keydown (no clientX) still calls preventDefault and returns early
    let prevented = false;
    slices.popup.x = 50;
    box.style.left = "10px";
    methods.onMouseMove({
        target: {},
        preventDefault: () => {
            prevented = true;
        }
    } as never);
    assert.equal(prevented, true);
    assert.equal(box.style.left, "10px");

    // fullZm === 2 with tuple [true, null, w, h] centers/clamps and updates size + caption
    testGlobals.Element ??= class {};
    const captions: unknown[][] = [];
    const { methods: fzMethods } = createEventController(
        {
            ...slices,
            popup: {
                state: 4,
                fullZoomMode: "pan",
                isFullZoomDragging: false,
                x: 640,
                y: 360,
                boxMetrics: {
                    paddingBorderX: 0,
                    paddingBorderY: 0,
                    marginX: 0,
                    marginY: 0,
                    marginLeft: 0,
                    marginTop: 0
                },
                loaderSize: { loaderWidth: 32, loaderHeight: 32 }
            }
        } as never,
        {
            innerWidth: 1280,
            innerHeight: 720,
            addEventListener() {},
            removeEventListener() {}
        } as never,
        {
            documentElement: {
                clientWidth: 1280,
                clientHeight: 720,
                addEventListener() {},
                removeEventListener() {}
            },
            body: {},
            fullscreenElement: null
        } as never,
        {
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            isDisabled: () => false,
            enableUntilPageReload: () => {},
            isVideo: () => false,
            rotate: () => {},
            popupRotation: () => 0,
            getWinSize: () => [1280, 720],
            getCapHeight: () => 0,
            setCursor: () => {},
            setCursorHint: () => {},
            updateCaption: (e: unknown, w: unknown, h: unknown) => captions.push([e, w, h]),
            getElementsFromPoint: () => [],
            checkIMG: () => null
        } as never
    );
    fzMethods.onMouseMove([true, null, 400, 300] as never, false);
    assert.equal(box.style.width, "400px");
    assert.equal(box.style.height, "300px");
    assert.deepEqual(captions, [[null, 400, 300]]);

    // fullZm === 2 delta pan [dx, dy] shifts left/top
    box.style.left = "100px";
    box.style.top = "50px";
    fzMethods.onMouseMove([15, -10] as never);
    assert.equal(box.style.left, "115px");
    assert.equal(box.style.top, "40px");
});
