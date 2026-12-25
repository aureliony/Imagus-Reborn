import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../src/content/timers.ts";

function createFakeScheduler() {
    let nextId = 1;
    const timeouts = new Map();
    const intervals = new Map();
    const rafs = new Map();
    const cleared = [];

    return {
        timeouts,
        intervals,
        rafs,
        cleared,
        setTimeout(fn, delay, ...args) {
            const id = nextId++;
            timeouts.set(id, { fn, delay, args });
            return id;
        },
        clearTimeout(id) {
            cleared.push({ kind: "timeout", id });
            timeouts.delete(id);
        },
        setInterval(fn, delay, ...args) {
            const id = nextId++;
            intervals.set(id, { fn, delay, args });
            return id;
        },
        clearInterval(id) {
            cleared.push({ kind: "interval", id });
            intervals.delete(id);
        },
        requestAnimationFrame(fn) {
            const id = nextId++;
            rafs.set(id, fn);
            return id;
        },
        cancelAnimationFrame(id) {
            cleared.push({ kind: "raf", id });
            rafs.delete(id);
        }
    };
}

test("createTimerRegistry cancels prior handle when replacing a named timer", () => {
    const scheduler = createFakeScheduler();
    const timers = createTimerRegistry(scheduler);

    const first = timers.setTimeout("preview", () => {}, 100);
    assert.equal(timers.has("preview"), true);

    const second = timers.setTimeout("preview", () => {}, 200);
    assert.notEqual(first, second);
    assert.deepEqual(scheduler.cleared, [{ kind: "timeout", id: first }]);
    assert.equal(scheduler.timeouts.size, 1);
});

test("createTimerRegistry removes timeout entry after firing", () => {
    const scheduler = createFakeScheduler();
    const timers = createTimerRegistry(scheduler);
    let called = false;

    const id = timers.setTimeout(
        "copy",
        (msg) => {
            called = msg;
        },
        50,
        "done"
    );
    assert.equal(timers.has("copy"), true);

    const entry = scheduler.timeouts.get(id);
    entry.fn(...entry.args);
    assert.equal(called, "done");
    assert.equal(timers.has("copy"), false);
});

test("createTimerRegistry clears intervals, timeouts, and raf handles with clearAll()", () => {
    const scheduler = createFakeScheduler();
    const timers = createTimerRegistry(scheduler);

    const tId = timers.setTimeout("a", () => {}, 10);
    const iId = timers.setInterval("b", () => {}, 10);
    const rId = timers.requestFrame("c", () => {});

    assert.equal(timers.has("a"), true);
    assert.equal(timers.has("b"), true);
    assert.equal(timers.has("c"), true);

    timers.clearAll();
    assert.equal(timers.has("a"), false);
    assert.equal(timers.has("b"), false);
    assert.equal(timers.has("c"), false);
    assert.deepEqual(scheduler.cleared, [
        { kind: "timeout", id: tId },
        { kind: "interval", id: iId },
        { kind: "raf", id: rId }
    ]);
});
