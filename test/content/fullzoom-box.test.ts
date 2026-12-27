import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

test("computeFullZoomBox adds wpb to width and hpb to height when unrotated", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { computeFullZoomBox } = await import("../../src/content/media/fullzoom.ts");
    const box = computeFullZoomBox({
        contentW: 800,
        contentH: 600,
        dbox: { wpb: 40, hpb: 6, wm: 0, hm: 0 },
        rot: 0
    });
    assert.deepEqual(box, { w: 840, h: 606, shift: 0 });
});

test("computeFullZoomBox swaps box dimensions and computes shift when rotated 90deg", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { computeFullZoomBox } = await import("../../src/content/media/fullzoom.ts");
    const box = computeFullZoomBox({
        contentW: 800,
        contentH: 600,
        dbox: { wpb: 40, hpb: 6, wm: 0, hm: 0 },
        rot: 90
    });
    assert.deepEqual(box, { w: 606, h: 840, shift: (606 - 840) / 2 });
});

test("resize with ZOOMLOCK reads natural dimensions for SVG media", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: { sendMessage: () => {} } };
    const app = await import("../../src/common/app.ts");
    app.setCfg({ hz: { lockedZoom: 1 } } as never);
    const { createFullzoomMethods } = await import("../../src/content/media/fullzoom.ts");
    const { createListenerScope } = await import("../../src/content/runtime/listener-scope.ts");
    const { RESIZE_MODE } = await import("../../src/content/runtime/utils.ts");

    let moved: unknown;
    const slices = {
        dom: {
            IMG: { src: "https://example.com/missing.svg" },
            CNT: { naturalWidth: 400, naturalHeight: 300 }
        },
        hover: {
            TRG: { IMGS_SVG: true }
        },
        media: {},
        popup: {
            state: 4,
            fullZm: 1,
            resizeMode: RESIZE_MODE.ZOOMLOCK,
            DBOX: { wpb: 0, wm: 0, hpb: 0, hm: 0 }
        }
    };
    const methods = createFullzoomMethods(
        slices as never,
        {} as never,
        {} as never,
        {
            transitionOnce: () => {},
            getMdownstart: () => null,
            setMdownstart: () => {},
            viewportDimensions: () => {},
            getWinSize: () => [1280, 720],
            popupRotation: () => 0,
            getCapHeight: () => 0,
            m_move: (args: unknown) => {
                moved = args;
            },
            moveScope: createListenerScope(),
            fullzoomScope: createListenerScope(),
            dragScope: createListenerScope()
        } as never
    );
    assert.doesNotThrow(() => methods.resize(RESIZE_MODE.ZOOMLOCK));
    assert.deepEqual(moved, [true, null, 400, 300]);
});
