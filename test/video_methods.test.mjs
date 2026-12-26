import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { build as esbuild } from "esbuild";

function createVideojsStub(initialSelectedIndex = 0) {
    const playerHandlers = new Map();
    const qLevelHandlers = new Map();
    const levelChanges = [];

    const qLevels = Object.assign([], {
        selectedIndex: initialSelectedIndex,
        on(evt, fn) {
            qLevelHandlers.set(evt, [...(qLevelHandlers.get(evt) || []), fn]);
        }
    });
    const mqSelector = {
        selectedIndex: initialSelectedIndex,
        options: { disableAuto: true },
        changeLevel(idx) {
            levelChanges.push(idx);
            mqSelector.selectedIndex = idx;
        }
    };
    const player = {
        on(evt, fn) {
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

    const videojs = Object.assign((_el, _opts, cb) => cb(), {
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
        emitPlayer(evt) {
            for (const fn of playerHandlers.get(evt) || []) fn();
        },
        emitQLevels(evt) {
            for (const fn of qLevelHandlers.get(evt) || []) fn();
        }
    };
}

test("stepMediaFrame seeks audio by 4s without pausing and video by 1/30s while pausing", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { stepMediaFrame } = await import("../src/content/video.ts");
    let time = 10;
    let paused = false;
    const player = {
        currentTime(v) {
            if (v !== undefined) time = v;
            return time;
        },
        pause() {
            paused = true;
        }
    };

    stepMediaFrame(player, true, 1);
    assert.equal(time, 14);
    assert.equal(paused, false);

    time = 10;
    stepMediaFrame(player, false, 1);
    assert.ok(Math.abs(time - (10 + 1 / 30)) < 1e-9);
    assert.equal(paused, true);
});

test("video.js fullscreenchange restores quality level 0 and qLevels ignores selectedIndex -1", async () => {
    const prevWindow = globalThis.window;
    const prevChrome = globalThis.chrome;
    const prevVideojs = globalThis.videojs;
    const prevCfg = globalThis.cfg;

    globalThis.window = globalThis;
    globalThis.chrome = { runtime: { sendMessage: async () => {} } };
    const stub = createVideojsStub(0);
    globalThis.videojs = stub.videojs;
    globalThis.cfg = {
        hz: {
            autoplay: false,
            hideControlsDelay: 2000,
            mediaLoop: "default",
            mediaVolOrient: "horizontal",
            mediaVolume: 40
        }
    };

    try {
        // Re-import app.js setCfg so cfg inside video.js is populated
        const { createVideoMethods } = await import("../src/content/video.ts");
        const { setCfg } = await import("../src/common/app.ts");
        setCfg(globalThis.cfg);

        const slices = {
            dom: { VID: { style: {}, parentElement: {} }, DIV: { curdeg: 0 } },
            hover: {},
            media: {}
        };
        const methods = createVideoMethods(slices, {
            injectCss: () => {},
            injectJs: async () => {},
            content_onready() {},
            content_onerror() {},
            updateCaption() {},
            onWinResize() {},
            show() {}
        });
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
        globalThis.window = prevWindow;
        globalThis.chrome = prevChrome;
        globalThis.videojs = prevVideojs;
        globalThis.cfg = prevCfg;
    }
});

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

    const makeTarget = (name) => {
        const listeners = new Map();
        return {
            name,
            listeners,
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(fn);
            },
            removeEventListener(type, fn) {
                listeners.get(type)?.delete(fn);
            },
            dispatch(type, event) {
                for (const fn of listeners.get(type) || []) fn(event);
            }
        };
    };

    const makeEl = (tag = "div") => ({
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

    const doc = {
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

    const sandbox = {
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
    const vjs = sandbox.videojs;

    const makeOnOff = () => ({
        on(target, types, fn) {
            const list = Array.isArray(types) ? types : [types];
            for (const type of list) target.addEventListener?.(type, fn);
        },
        off(target, types, fn) {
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
            }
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
    const seekBar = {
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
            scrubbing(v) {
                if (v !== undefined) scrubbing = v;
                return scrubbing;
            },
            trigger() {},
            currentTime(t) {
                if (t !== undefined) currentTime = t;
                return currentTime;
            }
        },
        vertical: () => false,
        calculateDistance: Slider.prototype.calculateDistance,
        handleMouseMove(event, mouseDown = false) {
            SeekBar.prototype.handleMouseMove.call(seekBar, event, mouseDown);
        },
        handleMouseMove_: (event) => {
            SeekBar.prototype.handleMouseMove.call(seekBar, event);
        },
        handleMouseUp_: (event) => {
            SeekBar.prototype.handleMouseUp.call(seekBar, event);
        },
        userSeek_(t) {
            currentTime = t;
        },
        addClass(cls) {
            if (cls === "vjs-sliding") sliding = true;
        },
        removeClass(cls) {
            if (cls === "vjs-sliding") sliding = false;
        },
        trigger() {},
        update() {},
        update_() {}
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
    assert.equal(doc.onselectstart(), false, "text selection blocked during drag");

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
        doc.onselectstart(),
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
