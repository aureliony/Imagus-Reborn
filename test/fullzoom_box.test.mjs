import assert from "node:assert/strict";
import test from "node:test";

test("computeFullZoomBox adds wpb to width and hpb to height when unrotated", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { computeFullZoomBox } = await import("../src/content/fullzoom.mjs");
    const box = computeFullZoomBox({
        contentW: 800,
        contentH: 600,
        dbox: { wpb: 40, hpb: 6 },
        rot: 0
    });
    assert.deepEqual(box, { w: 840, h: 606, shift: 0 });
});

test("computeFullZoomBox swaps box dimensions and computes shift when rotated 90deg", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { computeFullZoomBox } = await import("../src/content/fullzoom.mjs");
    const box = computeFullZoomBox({
        contentW: 800,
        contentH: 600,
        dbox: { wpb: 40, hpb: 6 },
        rot: 90
    });
    assert.deepEqual(box, { w: 606, h: 840, shift: (606 - 840) / 2 });
});

test("resize with ZOOMLOCK falls back to naturalWidth when SVG stack entry is missing", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: { sendMessage: () => {} } };
    const app = await import("../src/common/app.mjs");
    app.setCfg({ hz: { lockedZoom: 1 } });
    const { createFullzoomMethods } = await import("../src/content/fullzoom.mjs");
    const { RESIZE_MODE } = await import("../src/content/utils.mjs");
    const { createMediaCache } = await import("../src/content/cache.mjs");

    let moved;
    const cache = createMediaCache();
    const viewer = {
        state: 4,
        fullZm: 1,
        resizeMode: RESIZE_MODE.ZOOMLOCK,
        TRG: { IMGS_SVG: true },
        IMG: { src: "https://example.com/missing.svg" },
        CNT: { naturalWidth: 400, naturalHeight: 300 },
        DBOX: { wpb: 0, wm: 0, hpb: 0, hm: 0 },
        popupRotation: () => 0,
        getCapHeight: () => 0,
        m_move: (args) => {
            moved = args;
        }
    };
    const methods = createFullzoomMethods(
        viewer,
        {},
        {},
        {
            cache,
            transitionOnce: () => {},
            getMdownstart: () => null,
            setMdownstart: () => {},
            viewportDimensions: () => {},
            getWinSize: () => [1280, 720]
        }
    );
    assert.doesNotThrow(() => methods.resize(RESIZE_MODE.ZOOMLOCK));
    assert.deepEqual(moved, [true, null, 400, 300]);
});
