import assert from "node:assert/strict";
import test from "node:test";
import { createTestViewerContext } from "../helpers/viewer-context.ts";
import { testGlobals } from "../helpers/globals.ts";

async function loadShortcutActions(
    viewer: Record<string, unknown>,
    ctxOverrides: Parameters<typeof createTestViewerContext>[0] = {}
) {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { createShortcutActions } = await import("../../src/content/runtime/shortcuts.ts");
    return createShortcutActions(
        viewer as never,
        {} as never,
        createTestViewerContext(ctxOverrides)
    );
}

test("caption.cycle delegates to cycleCaptionState safely when CAP is null", async () => {
    let called = 0;
    const actions = await loadShortcutActions(
        { dom: { caption: null }, hover: {}, input: {}, media: {}, popup: {} },
        {
            modules: {
                caption: {
                    cycleCaptionState: () => {
                        called++;
                        return false;
                    }
                }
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
