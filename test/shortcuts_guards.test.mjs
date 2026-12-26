import assert from "node:assert/strict";
import test from "node:test";

import { createMediaCache } from "../src/content/cache.ts";
import { createListenerScope } from "../src/content/listener-scope.ts";

async function loadShortcutActions(viewer, extraDeps = {}) {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { createShortcutActions } = await import("../src/content/shortcuts.ts");
    const noop = () => {};
    return createShortcutActions(
        viewer,
        {},
        {
            cache: createMediaCache(),
            seekMediaBy: noop,
            changeMediaVolume: noop,
            changeMediaSpeed: noop,
            stepMediaFrame: noop,
            flip: noop,
            rotate: noop,
            copyImg: noop,
            copyUrls: noop,
            openTab: noop,
            download: noop,
            imageSendTo: noop,
            setResizeMode: noop,
            album: noop,
            cycleCaptionState: () => false,
            fzDisable: noop,
            fzEnable: noop,
            gallery: noop,
            hiResToggle: noop,
            history: noop,
            isFullscreenVideo: () => false,
            pauseScope: createListenerScope(),
            onKeyupPause: noop,
            m_over: noop,
            preload: noop,
            reset: noop,
            resize: noop,
            show: noop,
            toggleCaptionWrap: noop,
            toggleFullscreen: noop,
            ...extraDeps
        }
    );
}

test("caption.cycle delegates to cycleCaptionState safely when CAP is null", async () => {
    let called = 0;
    const actions = await loadShortcutActions(
        { dom: { CAP: null }, hover: {}, input: {}, media: {}, popup: {} },
        {
            cycleCaptionState: () => {
                called++;
                return false;
            }
        }
    );
    assert.doesNotThrow(() => actions["caption.cycle"]());
    assert.equal(called, 1);
});

test("album.jump returns safely when stack entry for IMGS_album is missing", async () => {
    let prompted = false;
    const prevPrompt = globalThis.prompt;
    globalThis.prompt = () => {
        prompted = true;
        return "1";
    };
    try {
        const actions = await loadShortcutActions({
            dom: {},
            hover: { TRG: { IMGS_album: "https://example.com/album" } },
            input: {},
            media: {},
            popup: {}
        });
        assert.doesNotThrow(() => actions["album.jump"]());
        assert.equal(prompted, false);
    } finally {
        globalThis.prompt = prevPrompt;
    }
});
