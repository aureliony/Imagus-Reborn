import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { build as esbuild } from "esbuild";
import type { VideoSource } from "../../src/types/viewer.ts";
import { testGlobals } from "../helpers/globals.ts";

function createVideojsStub(initialSelectedIndex = 0) {
    const playerHandlers = new Map<string, Array<() => void>>();
    const qLevelHandlers = new Map<string, Array<() => void>>();
    const levelChanges: number[] = [];

    const qLevels = Object.assign([] as unknown[], {
        selectedIndex: initialSelectedIndex,
        on(evt: string, fn: () => void) {
            qLevelHandlers.set(evt, [...(qLevelHandlers.get(evt) || []), fn]);
        }
    });
    const mqSelector = {
        selectedIndex: initialSelectedIndex,
        options: { disableAuto: true },
        changeLevel(idx: number) {
            levelChanges.push(idx);
            mqSelector.selectedIndex = idx;
        }
    };
    const player = {
        on(evt: string, fn: () => void) {
            playerHandlers.set(evt, [...(playerHandlers.get(evt) || []), fn]);
        },
        qualityLevels: () => qLevels,
        maxQualitySelector: () => mqSelector,
        controlBar: { children: () => [], addChild: () => null },
        isFullscreen: () => false,
        volume: () => 0.4,
        videoWidth: () => 640,
        videoHeight: () => 480,
        src: () => {}
    };

    const videojs = Object.assign((_el: unknown, _opts: unknown, cb: () => void) => cb(), {
        log: { history: { disable() {} } },
        getPlayer: () => player,
        getComponent: () => null,
        registerComponent: () => {}
    });

    return {
        videojs,
        mqSelector,
        qLevels,
        levelChanges,
        emitPlayer(evt: string) {
            for (const fn of playerHandlers.get(evt) || []) fn();
        },
        emitQLevels(evt: string) {
            for (const fn of qLevelHandlers.get(evt) || []) fn();
        }
    };
}

test("stepMediaFrame seeks audio by 4s without pausing and video by 1/30s while pausing", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { stepMediaFrame } = await import("../../src/content/media/video.ts");
    let time = 10;
    let paused = false;
    const player = {
        currentTime(v?: number) {
            if (v !== undefined) time = v;
            return time;
        },
        pause() {
            paused = true;
        }
    };

    stepMediaFrame(player as never, true, 1);
    assert.equal(time, 14);
    assert.equal(paused, false);

    time = 10;
    stepMediaFrame(player as never, false, 1);
    assert.ok(Math.abs(time - (10 + 1 / 30)) < 1e-9);
    assert.equal(paused, true);
});

test("video.js fullscreenchange restores quality level 0 and qLevels ignores selectedIndex -1", async () => {
    const prevWindow = testGlobals.window;
    const prevChrome = testGlobals.chrome;
    const prevVideojs = testGlobals.videojs;
    const prevCfg = testGlobals.cfg;

    testGlobals.window = testGlobals;
    testGlobals.chrome = { runtime: { sendMessage: async () => {} } };
    const stub = createVideojsStub(0);
    testGlobals.videojs = stub.videojs;
    testGlobals.cfg = {
        hz: {
            autoplay: false,
            hideControlsDelay: 2000,
            mediaLoop: "default",
            mediaVolOrient: "horizontal",
            mediaVolume: 40
        }
    };

    try {
        // Re-import app.ts setCfg so cfg inside video.ts is populated
        const { createVideoMethods } = await import("../../src/content/media/video.ts");
        const { setCfg } = await import("../../src/common/app.ts");
        setCfg(testGlobals.cfg as never);

        const slices = {
            dom: { video: { style: {}, parentElement: {} }, popup: { rotationDeg: 0 } },
            hover: {},
            media: {}
        };
        const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
        const methods = createVideoMethods(slices as never, createTestViewerContext());
        await methods.openVideojs("https://example.com/v.m3u8");

        // Enter fullscreen from level 0 -> auto (-1)
        stub.emitPlayer("fullscreenchange");
        assert.equal(stub.mqSelector.selectedIndex, -1);

        // Exit fullscreen -> must restore level 0 (not treat 0 as falsy)
        stub.emitPlayer("fullscreenchange");
        assert.equal(stub.mqSelector.selectedIndex, 0);
        assert.deepEqual(stub.levelChanges, [-1, 0]);

        // qLevels change with selectedIndex === -1 must not throw
        stub.qLevels.selectedIndex = -1;
        assert.doesNotThrow(() => stub.emitQLevels("change"));
    } finally {
        testGlobals.window = prevWindow;
        testGlobals.chrome = prevChrome;
        testGlobals.videojs = prevVideojs;
        testGlobals.cfg = prevCfg;
    }
});

test("video.js ignores stale loadstart and loadedmetadata after hover is cancelled", async () => {
    const prevWindow = testGlobals.window;
    const prevChrome = testGlobals.chrome;
    const prevVideojs = testGlobals.videojs;
    const prevCfg = testGlobals.cfg;

    testGlobals.window = testGlobals;
    testGlobals.chrome = { runtime: { sendMessage: async () => {} } };
    const stub = createVideojsStub(0);
    testGlobals.videojs = stub.videojs;
    testGlobals.cfg = {
        hz: {
            autoplay: false,
            hideControlsDelay: 2000,
            mediaLoop: "default",
            mediaVolOrient: "horizontal",
            mediaVolume: 40
        }
    };

    try {
        const { createVideoMethods } = await import("../../src/content/media/video.ts");
        const { setCfg } = await import("../../src/common/app.ts");
        setCfg(testGlobals.cfg as never);

        const showCalls: unknown[] = [];
        let readyCalls = 0;
        let pauseCalls = 0;
        const player = stub.videojs.getPlayer() as Record<string, unknown>;
        player.pause = () => pauseCalls++;
        let activeVideo = true;
        const slices = {
            dom: { video: { style: {}, parentElement: {} }, popup: { rotationDeg: 0 } },
            hover: {},
            media: {} as Record<string, unknown>
        };
        const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
        const methods = createVideoMethods(
            slices as never,
            createTestViewerContext({
                show: (msg) => showCalls.push(msg),
                modules: {
                    mediaLoader: {
                        isActiveVideo: () => activeVideo,
                        content_onready: () => readyCalls++
                    }
                }
            })
        );
        await methods.openVideojs("https://example.com/stale.mp4");

        // Hover was cancelled before loadstart/loadedmetadata fired
        activeVideo = false;
        stub.emitPlayer("loadstart");
        stub.emitPlayer("loadedmetadata");
        assert.deepEqual(showCalls, []);
        assert.equal(readyCalls, 0);
        assert.equal(pauseCalls, 2);
    } finally {
        testGlobals.window = prevWindow;
        testGlobals.chrome = prevChrome;
        testGlobals.videojs = prevVideojs;
        testGlobals.cfg = prevCfg;
    }
});

interface FakeVjsTarget {
    name: string;
    listeners: Map<string, Set<(event: unknown) => void>>;
    addEventListener(type: string, fn: (event: unknown) => void): void;
    removeEventListener(type: string, fn: (event: unknown) => void): void;
    dispatch(type: string, event: unknown): void;
}

interface FakeVjsElement {
    tagName: string;
    nodeName: string;
    nodeType: number;
    style: Record<string, unknown>;
    className: string;
    attributes: Record<string, string>;
    children: FakeVjsElement[];
    parentNode: FakeVjsElement | null;
    ownerDocument: unknown;
    getAttribute(k: string): string | null;
    setAttribute(k: string, v: unknown): void;
    removeAttribute(k: string): void;
    appendChild(c: FakeVjsElement): FakeVjsElement;
    removeChild(c: FakeVjsElement): FakeVjsElement;
    insertBefore(c: FakeVjsElement): FakeVjsElement;
    addEventListener(): void;
    removeEventListener(): void;
    focus(): void;
    getBoundingClientRect(): Record<string, number>;
    querySelector(): null;
    querySelectorAll(): never[];
    classList: {
        add(): void;
        remove(): void;
        toggle(): void;
        contains(): boolean;
    };
}

interface VjsCtor {
    getComponent(name: string): { prototype: Record<string, (...args: unknown[]) => unknown> };
    getTech(name: string): { prototype: Record<string, (...args: unknown[]) => unknown> };
}

test("video.js slider/control drag tracks and cleans up on ownerDocument with clientX/clientY and addWebVttScript_() does not inject a script", async () => {
    const res = await esbuild({
        stdin: {
            contents: `
                import videojs from 'video.js';
                import '@videojs/http-streaming';
                import 'videojs-contrib-quality-levels';
                import 'videojs-max-quality-selector';
                globalThis.videojs = videojs;
            `,
            resolveDir: process.cwd(),
            loader: "js"
        },
        bundle: true,
        write: false,
        format: "iife",
        platform: "browser"
    });

    const makeTarget = (name: string): FakeVjsTarget => {
        const listeners = new Map<string, Set<(event: unknown) => void>>();
        return {
            name,
            listeners,
            addEventListener(type, fn) {
                let set = listeners.get(type);
                if (!set) {
                    set = new Set();
                    listeners.set(type, set);
                }
                set.add(fn);
            },
            removeEventListener(type, fn) {
                listeners.get(type)?.delete(fn);
            },
            dispatch(type, event) {
                for (const fn of listeners.get(type) || []) fn(event);
            }
        };
    };

    const makeEl = (tag = "div"): FakeVjsElement => ({
        tagName: tag.toUpperCase(),
        nodeName: tag.toUpperCase(),
        nodeType: 1,
        style: {},
        className: "",
        attributes: {},
        children: [],
        parentNode: null,
        ownerDocument: null,
        getAttribute(k) {
            return this.attributes[k] ?? null;
        },
        setAttribute(k, v) {
            this.attributes[k] = String(v);
        },
        removeAttribute(k) {
            delete this.attributes[k];
        },
        appendChild(c) {
            this.children.push(c);
            c.parentNode = this;
            return c;
        },
        removeChild(c) {
            return c;
        },
        insertBefore(c) {
            this.children.push(c);
            c.parentNode = this;
            return c;
        },
        addEventListener() {},
        removeEventListener() {},
        focus() {},
        getBoundingClientRect() {
            return { left: 0, top: 0, width: 0, height: 0 };
        },
        querySelector() {
            return null;
        },
        querySelectorAll() {
            return [];
        },
        classList: {
            add() {},
            remove() {},
            toggle() {},
            contains() {
                return false;
            }
        }
    });

    const doc: FakeVjsElement & {
        documentElement: FakeVjsElement;
        head: FakeVjsElement;
        body: FakeVjsElement;
        createElement(t: string): FakeVjsElement;
        createTextNode(t: string): { nodeType: number; textContent: string };
        createDocumentFragment(): FakeVjsElement;
        createEvent(): { initEvent(): void };
        getElementById(): null;
        getElementsByTagName(): never[];
        activeElement: null;
        defaultView?: unknown;
        onselectstart?: () => boolean;
    } = {
        ...makeEl("document"),
        nodeType: 9,
        documentElement: makeEl("html"),
        head: makeEl("head"),
        body: makeEl("body"),
        createElement(t) {
            const e = makeEl(t);
            e.ownerDocument = doc;
            return e;
        },
        createTextNode(t) {
            return { nodeType: 3, textContent: t };
        },
        createDocumentFragment() {
            return makeEl("#fragment");
        },
        createEvent() {
            return { initEvent() {} };
        },
        getElementById: () => null,
        getElementsByTagName: () => [],
        activeElement: null
    };
    doc.ownerDocument = doc;

    const sandbox: Record<string, unknown> = {
        document: doc,
        navigator: { userAgent: "Mozilla/5.0", languages: ["en-US"] },
        location: { href: "https://example.com/", protocol: "https:", hostname: "example.com" },
        console,
        setTimeout: () => 0,
        clearTimeout() {},
        setInterval: () => 0,
        clearInterval() {},
        Date,
        Math,
        RegExp,
        JSON,
        Array,
        Object,
        Function,
        Error,
        Promise,
        Map,
        Set,
        Symbol,
        URL,
        performance: { now: () => 0 },
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        matchMedia: () => ({ matches: false, addListener() {}, removeListener() {} }),
        ShadowRoot: class ShadowRoot {},
        Element: class Element {},
        Node: class Node {},
        HTMLElement: class HTMLElement {},
        Event: class Event {},
        CustomEvent: class CustomEvent {},
        MutationObserver: class MutationObserver {
            observe() {}
            disconnect() {}
        },
        requestAnimationFrame: () => 0,
        cancelAnimationFrame() {},
        addEventListener() {},
        removeEventListener() {}
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    doc.defaultView = sandbox;

    vm.createContext(sandbox);
    vm.runInContext(res.outputFiles[0].text, sandbox);
    const vjs = sandbox.videojs as VjsCtor;

    const makeOnOff = () => ({
        on(
            target: { addEventListener?: (type: string, fn: (e: unknown) => void) => void },
            types: string | string[],
            fn: (e: unknown) => void
        ) {
            const list = Array.isArray(types) ? types : [types];
            for (const type of list) target.addEventListener?.(type, fn);
        },
        off(
            target: { removeEventListener?: (type: string, fn: (e: unknown) => void) => void },
            types: string | string[],
            fn: (e: unknown) => void
        ) {
            const list = Array.isArray(types) ? types : [types];
            for (const type of list) target.removeEventListener?.(type, fn);
        }
    });

    const makeShadowEl = () => {
        const ownerDocument = makeTarget("ownerDocument");
        const shadowRoot = makeTarget("shadowRoot");
        return {
            ownerDocument,
            shadowRoot,
            el: {
                ownerDocument,
                getRootNode: () => shadowRoot
            } as Record<string, unknown>
        };
    };

    // Dragging SeekBar inside a Shadow DOM uses clientX/clientY relative to getBoundingClientRect(),
    // works smoothly when dragged outside the Shadow DOM, and cleans up text selection on ownerDocument mouseup.
    const SeekBar = vjs.getComponent("SeekBar");
    const Slider = vjs.getComponent("Slider");
    const seekDom = makeShadowEl();
    Object.assign(seekDom.el, {
        offsetWidth: 200,
        offsetHeight: 10,
        offsetLeft: 80,
        offsetTop: 0,
        offsetParent: {
            offsetLeft: 0,
            offsetTop: 0,
            offsetParent: null
        },
        getBoundingClientRect: () => ({ left: 80, top: 0, width: 200, height: 10 })
    });
    let currentTime = 0;
    let scrubbing = false;
    let paused = true;
    let sliding = false;
    const seekBar: Record<string, unknown> = {
        ...makeOnOff(),
        el_: seekDom.el,
        bar: { el_: seekDom.el },
        options_: { enableSmoothSeeking: false },
        shouldDisableSeekWhileScrubbing_: false,
        pendingSeekTime: () => null,
        player_: {
            options_: { enableSmoothSeeking: false },
            duration: () => 100,
            paused: () => paused,
            pause() {
                paused = true;
            },
            play() {},
            scrubbing(v?: boolean) {
                if (v !== undefined) scrubbing = v;
                return scrubbing;
            },
            trigger() {},
            currentTime(t?: number) {
                if (t !== undefined) currentTime = t;
                return currentTime;
            }
        },
        vertical: () => false,
        calculateDistance: Slider.prototype.calculateDistance,
        handleMouseMove(event: unknown, mouseDown = false) {
            SeekBar.prototype.handleMouseMove.call(seekBar, event, mouseDown);
        },
        handleMouseMove_: (event: unknown) => {
            SeekBar.prototype.handleMouseMove.call(seekBar, event);
        },
        handleMouseUp_: (event: unknown) => {
            SeekBar.prototype.handleMouseUp.call(seekBar, event);
        },
        userSeek_(t: number) {
            currentTime = t;
        },
        addClass(cls: string) {
            if (cls === "vjs-sliding") sliding = true;
        },
        removeClass(cls: string) {
            if (cls === "vjs-sliding") sliding = false;
        },
        trigger() {},
        update() {},
        update_() {}
    };

    let bodyFocusCalls = 0;
    doc.body.focus = () => {
        bodyFocusCalls++;
    };
    const mousedownEvent = {
        type: "mousedown",
        button: 0,
        buttons: 1,
        target: seekDom.el,
        clientX: 130,
        clientY: 5,
        offsetX: 50,
        offsetY: 5,
        preventDefault() {},
        stopPropagation() {}
    };
    SeekBar.prototype.handleMouseDown.call(seekBar, mousedownEvent);
    assert.equal(currentTime, 25);
    assert.equal(sliding, true);
    assert.equal(doc.onselectstart?.(), false, "text selection blocked during drag");
    assert.equal(bodyFocusCalls, 0, "slider drag must not move focus to document.body");

    // Dragging on ownerDocument with a retargeted event.target still computes accurate
    // progress from clientX/clientY relative to getBoundingClientRect() (75% -> 75s).
    seekDom.ownerDocument.dispatch("mousemove", {
        type: "mousemove",
        button: 0,
        buttons: 1,
        target: { offsetParent: null },
        clientX: 230,
        clientY: 5,
        offsetX: 350,
        offsetY: 5
    });
    assert.equal(currentTime, 75);

    // Dragging past the left edge clamps cleanly to 0s, and past the right edge clamps to 99.9s
    // (Video.js reserves 0.1s so scrubbing does not end playback).
    seekDom.ownerDocument.dispatch("mousemove", {
        type: "mousemove",
        button: 0,
        buttons: 1,
        target: { offsetParent: null },
        clientX: 10,
        clientY: 5
    });
    assert.equal(currentTime, 0);
    seekDom.ownerDocument.dispatch("mousemove", {
        type: "mousemove",
        button: 0,
        buttons: 1,
        target: { offsetParent: null },
        clientX: 500,
        clientY: 5
    });
    assert.equal(currentTime, 99.9);

    // Releasing on ownerDocument (outside the ShadowRoot) unblocks text selection,
    // clears .vjs-sliding, and stops reacting to subsequent drags.
    seekDom.ownerDocument.dispatch("mouseup", { type: "mouseup", stopPropagation() {} });
    assert.equal(currentTime, 99.9);
    assert.equal(scrubbing, false);
    assert.equal(sliding, false);
    assert.equal(
        doc.onselectstart?.(),
        true,
        "text selection unblocked on release outside ShadowRoot"
    );
    seekDom.ownerDocument.dispatch("mousemove", {
        type: "mousemove",
        button: 0,
        buttons: 1,
        target: seekDom.el,
        clientX: 90,
        clientY: 5
    });
    assert.equal(currentTime, 99.9);

    // ProgressControl tracks drags on ownerDocument and stops forwarding on release outside ShadowRoot.
    const ProgressControl = vjs.getComponent("ProgressControl");
    const progDom = makeShadowEl();
    let forwardedMoves = 0;
    const progress = {
        ...makeOnOff(),
        el_: progDom.el,
        throttledHandleMouseSeek: () => {
            forwardedMoves++;
        },
        handleMouseUpHandler_() {},
        getChild: () => null,
        removeListenersAddedOnMousedownAndTouchstart:
            ProgressControl.prototype.removeListenersAddedOnMousedownAndTouchstart
    };
    ProgressControl.prototype.handleMouseDown.call(progress, {});
    progDom.ownerDocument.dispatch("mousemove", { type: "mousemove" });
    assert.equal(forwardedMoves, 1);
    ProgressControl.prototype.handleMouseUp.call(progress, {});
    progDom.ownerDocument.dispatch("mousemove", { type: "mousemove" });
    assert.equal(forwardedMoves, 1);

    // VolumeControl tracks drags on ownerDocument and stops updating on release outside ShadowRoot.
    const VolumeControl = vjs.getComponent("VolumeControl");
    const volDom = makeShadowEl();
    let volumeMoves = 0;
    const volume = {
        ...makeOnOff(),
        el_: volDom.el,
        throttledHandleMouseMove: () => {
            volumeMoves++;
        },
        handleMouseUpHandler_() {}
    };
    VolumeControl.prototype.handleMouseDown.call(volume, {});
    volDom.ownerDocument.dispatch("mousemove", { type: "mousemove" });
    assert.equal(volumeMoves, 1);
    VolumeControl.prototype.handleMouseUp.call(volume, {});
    volDom.ownerDocument.dispatch("mousemove", { type: "mousemove" });
    assert.equal(volumeMoves, 1);

    // Html5.addWebVttScript_() does not append an external <script> to the page DOM.
    const Html5 = vjs.getTech("Html5");
    const initialBodyChildren = doc.body.children.length;
    const prevWebVTT = sandbox.WebVTT;
    const fakeTech = {
        options_: {},
        el: () => ({ parentNode: doc.body }),
        on() {},
        ready() {},
        trigger() {}
    };
    Html5.prototype.addWebVttScript_.call(fakeTech);
    assert.equal(doc.body.children.length, initialBodyChildren);
    assert.equal(sandbox.WebVTT, prevWebVTT);
});

test("mediaLoader preserves multi-res video labels across candidates caching, hdToggleSources, and error fallback", async () => {
    const prevWindow = testGlobals.window;
    const prevChrome = testGlobals.chrome;
    const prevCfg = testGlobals.cfg;

    testGlobals.window = testGlobals;
    testGlobals.chrome = { runtime: { sendMessage: async () => {} } };
    testGlobals.cfg = { hz: { hiRes: false } };

    try {
        const { setCfg } = await import("../../src/common/app.ts");
        setCfg(testGlobals.cfg as never);
        const { createMediaLoader } = await import("../../src/content/media/media-loader.ts");
        const { getLegacy } = await import("../../src/content/resolver/rule-host.ts");
        const { createTestViewerContext } = await import("../helpers/viewer-context.ts");

        const opened: Array<{ src: string; sources: VideoSource[] }> = [];
        const trg = { style: {}, childElementCount: 0 } as unknown as HTMLElement;
        const noop = () => {};
        const mkClassList = () => ({
            add: noop,
            remove: noop,
            toggle: noop,
            contains: () => false
        });
        const slices = {
            dom: {
                popup: { classList: mkClassList(), style: {}, dataset: {}, rotationDeg: 0 },
                videojs: { classList: mkClassList() },
                media: null as unknown,
                image: { classList: mkClassList(), removeAttribute: noop },
                loader: { classList: mkClassList() },
                cursorIndicator: { classList: mkClassList() },
                preview: { classList: mkClassList(), style: {} },
                postview: { classList: mkClassList(), style: {} }
            },
            hover: {
                target: trg as HTMLElement | null,
                isHd: undefined as boolean | undefined,
                hdToggleSources: undefined as unknown,
                isSvg: undefined as boolean | undefined
            },
            media: {
                player: { pause: noop, poster: noop, src: () => "https://cdn.example/a-720.mp4" },
                videojsSrc: undefined as string | undefined,
                videojsSources: undefined as VideoSource[] | undefined
            },
            popup: {
                hidePending: true,
                state: 3,
                fullZoomMode: "off",
                iFrame: false,
                anim: { maxDelay: 0 }
            }
        };
        slices.dom.media = slices.dom.videojs;

        const loader = createMediaLoader(
            slices as never,
            testGlobals as never,
            { documentElement: { classList: mkClassList() }, fullscreenElement: null } as never,
            createTestViewerContext({
                modules: {
                    resolver: {
                        httpPrepend: (u: string) => (u.startsWith("//") ? "https:" + u : u)
                    },
                    video: {
                        openVideojs: (src: string, sources: VideoSource[]) => {
                            opened.push({ src, sources });
                            slices.media.videojsSrc = src;
                            slices.media.videojsSources = sources;
                        }
                    },
                    mediaLoader: {
                        isActiveVideo: () => true
                    }
                }
            })
        );

        // Plain objects with no leading '#' always start with max resolution first even when hiRes=false
        loader.set([
            { src: "https://cdn.example/v-1080.mp4", label: "1080p" },
            { src: "https://cdn.example/v-720.mp4", label: "720p" },
            { src: "https://cdn.example/v-480.mp4", label: "480p" }
        ]);
        assert.equal(opened[0].src, "https://cdn.example/v-1080.mp4");
        assert.deepEqual(
            opened[0].sources.map((s) => s.label),
            ["1080p", "720p", "480p"]
        );

        // assign_src caches all sources with labels so re-hover keeps the quality menu
        loader.assign_src();
        assert.deepEqual(getLegacy(trg, "candidates"), [
            { src: "https://cdn.example/v-1080.mp4", label: "1080p" },
            { src: "https://cdn.example/v-720.mp4", label: "720p" },
            { src: "https://cdn.example/v-480.mp4", label: "480p" }
        ]);

        // Leading '#' still populates hdToggleSources with labels intact
        opened.length = 0;
        loader.set([
            { src: "#https://cdn.example/a-1080.mp4", label: "1080p" },
            { src: "https://cdn.example/a-720.mp4", label: "720p" },
            { src: "https://cdn.example/a-480.mp4", label: "480p" }
        ]);
        assert.equal(opened[0].src, "https://cdn.example/a-720.mp4");
        assert.deepEqual(slices.hover.hdToggleSources, {
            src: "https://cdn.example/a-1080.mp4",
            label: "1080p"
        });

        // content_onerror skips failed base URL even when remaining holds { src, label } objects
        opened.length = 0;
        loader.content_onerror(slices.media.player as never);
        assert.equal(opened[0].src, "https://cdn.example/a-480.mp4");
    } finally {
        testGlobals.window = prevWindow;
        testGlobals.chrome = prevChrome;
        testGlobals.cfg = prevCfg;
    }
});
