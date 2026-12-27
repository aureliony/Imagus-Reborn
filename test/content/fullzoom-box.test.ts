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
        dbox: { paddingBorderX: 40, paddingBorderY: 6, marginX: 0, marginY: 0 },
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
        dbox: { paddingBorderX: 40, paddingBorderY: 6, marginX: 0, marginY: 0 },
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
    const { ensureTargetState } = await import("../../src/content/resolver/rule-host.ts");
    const { createListenerScope } = await import("../../src/content/runtime/listener-scope.ts");
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
    const { RESIZE_MODE } = await import("../../src/content/runtime/utils.ts");

    let moved: unknown;
    const target = {} as HTMLElement;
    ensureTargetState(target).isSvg = true;
    const slices = {
        dom: {
            image: { src: "https://example.com/missing.svg" },
            media: { naturalWidth: 400, naturalHeight: 300 }
        },
        hover: {
            target
        },
        media: {},
        popup: {
            state: 4,
            fullZoom: 1,
            resizeMode: RESIZE_MODE.ZOOMLOCK,
            boxMetrics: { paddingBorderX: 0, marginX: 0, paddingBorderY: 0, marginY: 0 }
        }
    };
    const methods = createFullzoomMethods(
        slices as never,
        {} as never,
        {} as never,
        createTestViewerContext({
            scopes: {
                move: createListenerScope(),
                fullzoom: createListenerScope(),
                drag: createListenerScope()
            },
            modules: {
                events: {
                    getWinSize: () => [1280, 720],
                    methods: {
                        onMouseMove: (args: unknown) => {
                            moved = args;
                        }
                    }
                }
            }
        })
    );
    assert.doesNotThrow(() => methods.resize(RESIZE_MODE.ZOOMLOCK));
    assert.deepEqual(moved, [true, null, 400, 300]);
});
