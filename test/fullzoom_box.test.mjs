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
        rot: 0,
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
        rot: 90,
    });
    assert.deepEqual(box, { w: 606, h: 840, shift: (606 - 840) / 2 });
});
