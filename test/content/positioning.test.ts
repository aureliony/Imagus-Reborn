import assert from "node:assert/strict";
import test from "node:test";
import { computePopupLayout, computeLoaderLayout } from "../../src/content/media/positioning.ts";

const baseDbox = { marginX: 0, marginY: 0, paddingBorderX: 0, paddingBorderY: 0 };

test("computePopupLayout centers popup on placement 2 and clamps to viewport", () => {
    const res = computePopupLayout({
        x: 50,
        y: 50,
        winW: 1000,
        winH: 800,
        width: 400,
        height: 300,
        dbox: baseDbox,
        placement: 2
    });
    assert.deepEqual(res, { left: 300, top: 250, width: 400, height: 300 });
});

test("computePopupLayout swaps dimensions and shifts position when rotated 90deg", () => {
    const res = computePopupLayout({
        x: 500,
        y: 400,
        winW: 1000,
        winH: 800,
        width: 400,
        height: 200,
        dbox: baseDbox,
        placement: 2,
        rot: true
    });
    assert.equal(res.width, 400);
    assert.equal(res.height, 200);
    assert.equal(res.left, 300);
    assert.equal(res.top, 300);
});

test("computePopupLayout scales up small images when scaleUp is true", () => {
    const res = computePopupLayout({
        x: 100,
        y: 100,
        winW: 1000,
        winH: 500,
        width: 200,
        height: 100,
        dbox: baseDbox,
        placement: 2,
        scaleUp: true
    });
    assert.deepEqual(res, { left: 0, top: 0, width: 1000, height: 500 });
});

test("computePopupLayout adds top caption offset when capHeight > 0 and capPos === 0", () => {
    const withoutCap = computePopupLayout({
        x: 100,
        y: 100,
        winW: 1000,
        winH: 800,
        width: 400,
        height: 300,
        dbox: baseDbox,
        placement: 2,
        capHeight: 0,
        capPos: 0
    });
    const withCap = computePopupLayout({
        x: 100,
        y: 100,
        winW: 1000,
        winH: 800,
        width: 400,
        height: 300,
        dbox: baseDbox,
        placement: 2,
        capHeight: 20,
        capPos: 0
    });
    assert.equal(withCap.top - withoutCap.top, 10);
});

test("computeLoaderLayout places loader to right of cursor when x < winW/2", () => {
    const res = computeLoaderLayout({
        x: 100,
        y: 100,
        winW: 1000,
        winH: 800,
        loaderWidth: 38,
        loaderHeight: 38,
        placement: 0
    });
    assert.deepEqual(res, { left: 113, top: 113 });
});

test("computeLoaderLayout uses minPopupDistance when placement is 1", () => {
    const res = computeLoaderLayout({
        x: 900,
        y: 100,
        winW: 1000,
        winH: 800,
        loaderWidth: 38,
        loaderHeight: 38,
        placement: 1,
        minPopupDistance: 25
    });
    assert.deepEqual(res, { left: 900 - 38 - 25, top: 100 - 19 });
});
