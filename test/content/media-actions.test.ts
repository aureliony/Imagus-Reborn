import assert from "node:assert/strict";
import test from "node:test";
import { createMediaCache } from "../../src/content/runtime/cache.ts";
import { createTimerRegistry } from "../../src/content/runtime/timers.ts";
import { testGlobals } from "../helpers/globals.ts";

test("media-actions.getAlbumClean() skips null and undefined entries", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: { sendMessage: async () => {} } };

    const { createMediaActionHelpers } = await import("../../src/content/media/media-actions.ts");
    const cache = createMediaCache();
    cache.setAlbum("a1", [1, null, undefined, ["https://example.com/2.jpg", "cap"]] as never);
    const noop = () => {};
    const slices = {
        dom: { media: {}, video: {}, image: {} },
        hover: { target: { IMGS_album: "a1" } },
        media: {},
        popup: {}
    };
    const { getAlbumClean } = createMediaActionHelpers(
        slices as never,
        { location: { hostname: "example.com" } } as never,
        {} as never,
        {
            _: (s: string) => s,
            cache,
            timers: createTimerRegistry(),
            popupRotation: () => 0,
            setPlayerNaturalSize: noop,
            show: noop,
            showMsg: noop,
            onMouseMove: noop,
            isVideo: () => false,
            reset: noop
        } as never
    );
    assert.deepEqual(getAlbumClean(), ["https://example.com/2.jpg"]);
});

test("media-actions.getAlbumClean() and copyUrls() handle missing viewer.TRG or event", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: { sendMessage: async () => {} } };

    const { createMediaActionHelpers } = await import("../../src/content/media/media-actions.ts");
    const noop = () => {};
    const timers = createTimerRegistry();
    const slices = {
        dom: { media: { src: "" }, video: {}, image: {} },
        hover: { target: null },
        media: {},
        popup: {}
    };
    const { getAlbumClean, copyUrls } = createMediaActionHelpers(
        slices as never,
        { location: { hostname: "example.com" } } as never,
        {} as never,
        {
            _: (s: string) => s,
            cache: createMediaCache(),
            timers,
            popupRotation: () => 0,
            setPlayerNaturalSize: noop,
            show: noop,
            showMsg: noop,
            onMouseMove: noop,
            isVideo: () => false,
            reset: noop
        } as never
    );
    assert.deepEqual(getAlbumClean(), []);
    assert.doesNotThrow(() => copyUrls(undefined, true));
    timers.clear("copy");
});
