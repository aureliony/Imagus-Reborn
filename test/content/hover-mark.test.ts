import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../../src/content/runtime/timers.ts";
import { testGlobals } from "../helpers/globals.ts";

test("showHVR(false) hides the hover mark and scrolling no longer repositions it", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { createHoverMarkMethods } = await import("../../src/content/ui/hover-mark.ts");

    const scrollListeners = new Set<() => void>();
    const scheduled: Array<() => void> = [];
    const timers = createTimerRegistry({
        setTimeout(fn: () => void) {
            scheduled.push(fn);
            return scheduled.length;
        },
        clearTimeout() {},
        setInterval() {
            return 0;
        },
        clearInterval() {}
    } as never);

    const slices = {
        dom: {
            hoverMark: {
                style: { opacity: "1", left: "10px", top: "20px" },
                classList: { add() {}, remove() {} }
            },
            root: { contains: () => false }
        },
        hover: { target: null },
        popup: {}
    };
    const win = {
        getComputedStyle: () => ({ opacity: "0" }),
        addEventListener: (type: string, fn: () => void) => {
            if (type === "scroll") scrollListeners.add(fn);
        },
        removeEventListener: (type: string, fn: () => void) => {
            if (type === "scroll") scrollListeners.delete(fn);
        }
    };

    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
    const hoverMark = createHoverMarkMethods(
        slices as never,
        win as never,
        createTestViewerContext({ timers })
    );
    // Simulate a scroll listener previously attached while visible
    win.addEventListener("scroll", hoverMark.followHVR);

    hoverMark.showHVR(false);
    for (const fn of scheduled) fn();
    assert.equal(slices.dom.hoverMark.style.opacity, "0");

    // Firing scroll after hiding must detach/stop updating the hover mark
    for (const fn of Array.from(scrollListeners)) fn();
    assert.equal(slices.dom.hoverMark.style.left, "10px");
    assert.equal(slices.dom.hoverMark.style.top, "20px");
    assert.equal(scrollListeners.size, 0);
});
