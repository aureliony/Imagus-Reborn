import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../src/content/timers.ts";

test("showHVR(false) hides the hover mark and scrolling no longer repositions it", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { createHoverMarkMethods } = await import("../src/content/hover-mark.ts");

    const scrollListeners = new Set();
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

    const slices = {
        dom: {
            HVR: {
                style: { opacity: "1", left: "10px", top: "20px" },
                classList: { add() {}, remove() {} }
            },
            ROOT: { contains: () => false }
        },
        hover: { TRG: null },
        popup: {}
    };
    const win = {
        getComputedStyle: () => ({ opacity: "0" }),
        addEventListener: (type, fn) => {
            if (type === "scroll") scrollListeners.add(fn);
        },
        removeEventListener: (type, fn) => {
            if (type === "scroll") scrollListeners.delete(fn);
        }
    };

    const hoverMark = createHoverMarkMethods(slices, win, { timers, create() {} });
    // Simulate a scroll listener previously attached while visible
    win.addEventListener("scroll", hoverMark.followHVR);

    hoverMark.showHVR(false);
    for (const fn of scheduled) fn();
    assert.equal(slices.dom.HVR.style.opacity, "0");

    // Firing scroll after hiding must detach/stop updating the hover mark
    for (const fn of Array.from(scrollListeners)) fn();
    assert.equal(slices.dom.HVR.style.left, "10px");
    assert.equal(slices.dom.HVR.style.top, "20px");
    assert.equal(scrollListeners.size, 0);
});
