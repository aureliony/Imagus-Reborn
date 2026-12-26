import assert from "node:assert/strict";
import test from "node:test";

test("gallery() keeps finite dimensions on very narrow viewports", async () => {
    const prevWindow = globalThis.window;
    const prevChrome = globalThis.chrome;
    globalThis.window = { innerWidth: 100, innerHeight: 1200, catchEvent: {} };
    globalThis.chrome = { runtime: {} };

    try {
        const { setCfg } = await import("../src/common/app.ts");
        setCfg({ hz: { galleryGridSize: 150 } });
        const { createGalleryMethods } = await import("../src/content/gallery.ts");
        const { createMediaCache } = await import("../src/content/cache.ts");
        const { createTimerRegistry } = await import("../src/content/timers.ts");
        const cache = createMediaCache();
        const timers = createTimerRegistry();
        cache.setAlbum("a1", [
            1,
            ["https://example.com/1.jpg"],
            ["https://example.com/2.jpg"],
            ["https://example.com/3.jpg"]
        ]);

        const slices = {
            dom: {
                GLR: { style: {}, childElementCount: 1 },
                DIV: { style: { setProperty() {} } }
            },
            hover: {
                TRG: { IMGS_album: "a1" }
            },
            media: {},
            popup: {}
        };
        const { gallery } = createGalleryMethods(slices, {
            cache,
            timers,
            fzEnable() {},
            resetNode() {},
            set() {}
        });
        gallery(2);

        assert.ok(Number.isFinite(slices.dom.GLR._width) && slices.dom.GLR._width > 0);
        assert.ok(Number.isFinite(slices.dom.GLR._height) && slices.dom.GLR._height > 0);
    } finally {
        globalThis.window = prevWindow;
        globalThis.chrome = prevChrome;
    }
});
