import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

test("gallery() keeps finite dimensions on very narrow viewports", async () => {
    const prevWindow = testGlobals.window;
    const prevChrome = testGlobals.chrome;
    testGlobals.window = { innerWidth: 100, innerHeight: 1200 };
    testGlobals.chrome = { runtime: {} };

    try {
        const { setCfg } = await import("../../src/common/app.ts");
        setCfg({ hz: { galleryGridSize: 150 } } as never);
        const { createGalleryMethods } = await import("../../src/content/media/gallery.ts");
        const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
        const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");
        const cache = createMediaCache();
        const timers = createTimerRegistry();
        cache.setAlbum("a1", [
            1,
            ["https://example.com/1.jpg"],
            ["https://example.com/2.jpg"],
            ["https://example.com/3.jpg"]
        ]);

        const glr: {
            style: Record<string, unknown>;
            childElementCount: number;
            _width?: number;
            _height?: number;
        } = {
            style: {},
            childElementCount: 1
        };
        const slices = {
            dom: {
                gallery: glr,
                popup: { style: { setProperty() {} } }
            },
            hover: {
                target: { IMGS_album: "a1" }
            },
            media: {},
            popup: {}
        };
        const { gallery } = createGalleryMethods(
            slices as never,
            {
                cache,
                timers,
                fzEnable() {},
                resetNode() {},
                set() {}
            } as never
        );
        gallery(2);

        assert.ok(Number.isFinite(glr._width) && (glr._width ?? 0) > 0);
        assert.ok(Number.isFinite(glr._height) && (glr._height ?? 0) > 0);
    } finally {
        testGlobals.window = prevWindow;
        testGlobals.chrome = prevChrome;
    }
});
