import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../src/content/timers.ts";

function createFakeScheduler() {
    let nextId = 1;
    const timeouts = new Map();
    const intervals = new Map();
    const rafs = new Map();

    return {
        setTimeout(fn, delay, ...args) {
            const id = nextId++;
            timeouts.set(id, { fn, delay, args });
            return id;
        },
        clearTimeout(id) {
            timeouts.delete(id);
        },
        setInterval(fn, delay, ...args) {
            const id = nextId++;
            intervals.set(id, { fn, delay, args });
            return id;
        },
        clearInterval(id) {
            intervals.delete(id);
        },
        requestAnimationFrame(fn) {
            const id = nextId++;
            rafs.set(id, fn);
            return id;
        },
        cancelAnimationFrame(id) {
            rafs.delete(id);
        },
        flushAll() {
            for (const entry of Array.from(timeouts.values())) entry.fn(...entry.args);
            for (const entry of Array.from(intervals.values())) entry.fn(...entry.args);
            for (const fn of Array.from(rafs.values())) fn();
        }
    };
}

test("replacing a named timer cancels the earlier callback so only the latest runs", () => {
    const scheduler = createFakeScheduler();
    const timers = createTimerRegistry(scheduler);
    const ran = [];

    timers.setTimeout("preview", () => ran.push("first"), 100);
    timers.setTimeout("preview", () => ran.push("second"), 200);

    scheduler.flushAll();
    assert.deepEqual(ran, ["second"]);
});

test("fired timeout passes arguments and is no longer tracked", () => {
    const scheduler = createFakeScheduler();
    const timers = createTimerRegistry(scheduler);
    let called = null;

    timers.setTimeout(
        "copy",
        (msg) => {
            called = msg;
        },
        50,
        "done"
    );
    assert.equal(timers.has("copy"), true);

    scheduler.flushAll();
    assert.equal(called, "done");
    assert.equal(timers.has("copy"), false);
});

test("clearAll() prevents queued timeouts, intervals, and animation frames from running", () => {
    const scheduler = createFakeScheduler();
    const timers = createTimerRegistry(scheduler);
    const ran = [];

    timers.setTimeout("a", () => ran.push("timeout"), 10);
    timers.setInterval("b", () => ran.push("interval"), 10);
    timers.requestFrame("c", () => ran.push("raf"));

    timers.clearAll();
    scheduler.flushAll();
    assert.deepEqual(ran, []);
});
