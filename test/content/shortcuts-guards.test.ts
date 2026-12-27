import assert from "node:assert/strict";
import test from "node:test";
import { createMediaCache } from "../../src/content/runtime/cache.ts";
import { createListenerScope } from "../../src/content/runtime/listener-scope.ts";
import { testGlobals } from "../helpers/globals.ts";

async function loadShortcutActions(
    viewer: Record<string, unknown>,
    extraDeps: Record<string, unknown> = {}
) {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { createShortcutActions } = await import("../../src/content/runtime/shortcuts.ts");
    const noop = () => {};
    return createShortcutActions(
        viewer as never,
        {} as never,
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
            onMouseOver: noop,
            preload: noop,
            reset: noop,
            resize: noop,
            show: noop,
            toggleCaptionWrap: noop,
            toggleFullscreen: noop,
            ...extraDeps
        } as never
    );
}

test("caption.cycle delegates to cycleCaptionState safely when CAP is null", async () => {
    let called = 0;
    const actions = await loadShortcutActions(
        { dom: { caption: null }, hover: {}, input: {}, media: {}, popup: {} },
        {
            cycleCaptionState: () => {
                called++;
                return false;
            }
        }
    );
    assert.doesNotThrow(() => actions["caption.cycle"](undefined as never));
    assert.equal(called, 1);
});

test("album.jump returns safely when stack entry for IMGS_album is missing", async () => {
    let prompted = false;
    const prevPrompt = testGlobals.prompt;
    testGlobals.prompt = () => {
        prompted = true;
        return "1";
    };
    try {
        const actions = await loadShortcutActions({
            dom: {},
            hover: { target: { IMGS_album: "https://example.com/album" } },
            input: {},
            media: {},
            popup: {}
        });
        assert.doesNotThrow(() => actions["album.jump"](undefined as never));
        assert.equal(prompted, false);
    } finally {
        testGlobals.prompt = prevPrompt;
    }
});
