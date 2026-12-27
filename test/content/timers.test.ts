import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../../src/content/runtime/timers.ts";

interface ScheduledEntry {
    fn: (...args: unknown[]) => void;
    delay: number;
    args: unknown[];
}

function createFakeScheduler() {
    let nextId = 1;
    const timeouts = new Map<number, ScheduledEntry>();
    const intervals = new Map<number, ScheduledEntry>();
    const rafs = new Map<number, FrameRequestCallback>();

    return {
        setTimeout(fn: (...args: unknown[]) => void, delay = 0, ...args: unknown[]): number {
            const id = nextId++;
            timeouts.set(id, { fn, delay, args });
            return id;
        },
        clearTimeout(id: number): void {
            timeouts.delete(id);
        },
        setInterval(fn: (...args: unknown[]) => void, delay = 0, ...args: unknown[]): number {
            const id = nextId++;
            intervals.set(id, { fn, delay, args });
            return id;
        },
        clearInterval(id: number): void {
            intervals.delete(id);
        },
        requestAnimationFrame(fn: FrameRequestCallback): number {
            const id = nextId++;
            rafs.set(id, fn);
            return id;
        },
        cancelAnimationFrame(id: number): void {
            rafs.delete(id);
        },
        flushAll(): void {
            for (const entry of Array.from(timeouts.values())) entry.fn(...entry.args);
            for (const entry of Array.from(intervals.values())) entry.fn(...entry.args);
            for (const fn of Array.from(rafs.values())) fn(0);
        }
    };
}

test("replacing a named timer cancels the earlier callback so only the latest runs", () => {
    const scheduler = createFakeScheduler();
    const timers = createTimerRegistry(scheduler);
    const ran: string[] = [];

    timers.setTimeout("preview", () => ran.push("first"), 100);
    timers.setTimeout("preview", () => ran.push("second"), 200);

    scheduler.flushAll();
    assert.deepEqual(ran, ["second"]);
});

test("fired timeout passes arguments and is no longer tracked", () => {
    const scheduler = createFakeScheduler();
    const timers = createTimerRegistry(scheduler);
    let called: unknown = null;

    timers.setTimeout(
        "copy",
        (msg: unknown) => {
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
    const ran: string[] = [];

    timers.setTimeout("a", () => ran.push("timeout"), 10);
    timers.setInterval("b", () => ran.push("interval"), 10);
    timers.requestFrame("c", () => ran.push("raf"));

    timers.clearAll();
    scheduler.flushAll();
    assert.deepEqual(ran, []);
});
