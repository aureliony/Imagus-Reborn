import assert from "node:assert/strict";
import test from "node:test";

import { createMediaCache } from "../src/content/cache.mjs";

async function loadShortcutActions(viewer, cache = createMediaCache()) {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { createShortcutActions } = await import("../src/content/shortcuts.mjs");
    return createShortcutActions(viewer, {}, { cache });
}

test("caption.cycle delegates to viewer.cycleCaptionState safely when CAP is null", async () => {
    let called = 0;
    const actions = await loadShortcutActions({
        CAP: null,
        cycleCaptionState: () => {
            called++;
            return false;
        }
    });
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
            cache: createMediaCache(),
            TRG: { IMGS_album: "https://example.com/album" }
        });
        assert.doesNotThrow(() => actions["album.jump"]());
        assert.equal(prompted, false);
    } finally {
        globalThis.prompt = prevPrompt;
    }
});
