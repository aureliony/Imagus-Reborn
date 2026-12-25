import assert from "node:assert/strict";
import test from "node:test";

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

        const sizes = [];
        const viewer = {
            VID: { style: {}, parentElement: {} },
            DIV: { curdeg: 0 },
            setPlayerSize(w, h) {
                sizes.push([w, h]);
            },
            content_onready() {},
            content_onerror() {},
            updateCaption() {},
            onWinResize() {},
            show() {}
        };
        const methods = createVideoMethods(viewer, {
            injectCss: () => {},
            injectJs: async () => {}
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
