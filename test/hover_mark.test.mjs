import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../src/content/timers.mjs";

test("showHVR(false) schedules opacity reset and followHVR detaches scroll listener when hidden", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { createHoverMarkMethods } = await import("../src/content/hover-mark.mjs");

    const removedListeners = [];
    const scheduled = [];
    const timers = createTimerRegistry({
        setTimeout(fn) {
            scheduled.push(fn);
            return scheduled.length;
        },
        clearTimeout() {},
        setInterval() {},
        clearInterval() {}
    });

    const viewer = {
        HVR: { style: { opacity: "1" }, classList: { add() {}, remove() {} } },
        TRG: null,
        ROOT: { contains: () => false },
        create() {}
    };
    const win = {
        getComputedStyle: () => ({ opacity: "0" }),
        removeEventListener: (type, fn, capture) => {
            removedListeners.push({ type, fn, capture });
        }
    };

    const hoverMark = createHoverMarkMethods(viewer, win, { timers });
    hoverMark.showHVR(false);
    assert.equal(scheduled.length, 1);

    scheduled[0]();
    assert.equal(viewer.HVR.style.opacity, "0");

    hoverMark.followHVR();
    assert.equal(removedListeners.length, 1);
    assert.equal(removedListeners[0].type, "scroll");
    assert.equal(removedListeners[0].capture, true);
});
