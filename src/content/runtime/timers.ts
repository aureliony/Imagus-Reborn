"use strict";

/**
 * Manages named timeouts, intervals, and animation-frame handles so callers
 * can replace or cancel handles without duplicating `clearTimeout` /
 * `clearInterval` / null-reset boilerplate.
 */
import type { TimerRegistry } from "../../types/viewer.ts";

interface TimerScheduler {
    setTimeout(fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]): unknown;
    clearTimeout(id: number): void;
    setInterval(fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]): unknown;
    clearInterval(id: number): void;
    requestAnimationFrame?: (cb: FrameRequestCallback) => number;
    cancelAnimationFrame?: (id: number) => void;
}

export function createTimerRegistry(scheduler: TimerScheduler = globalThis): TimerRegistry {
    const entries = new Map<string, { kind: "timeout" | "interval" | "raf"; id: number }>();

    function clear(name: string): void {
        const entry = entries.get(name);
        if (!entry) return;
        entries.delete(name);
        if (entry.kind === "interval") {
            scheduler.clearInterval(entry.id);
        } else if (entry.kind === "raf") {
            scheduler.cancelAnimationFrame?.(entry.id);
        } else {
            scheduler.clearTimeout(entry.id);
        }
    }

    function setTimeout(
        name: string,
        fn: (...args: unknown[]) => void,
        delay?: number,
        ...args: unknown[]
    ): number {
        clear(name);
        const id = scheduler.setTimeout(
            (...cbArgs: unknown[]) => {
                if (entries.get(name)?.id === id) {
                    entries.delete(name);
                }
                fn(...cbArgs);
            },
            delay,
            ...args
        ) as number;
        entries.set(name, { kind: "timeout", id });
        return id;
    }

    function setInterval(
        name: string,
        fn: (...args: unknown[]) => void,
        delay?: number,
        ...args: unknown[]
    ): number {
        clear(name);
        const id = scheduler.setInterval(fn, delay, ...args) as number;
        entries.set(name, { kind: "interval", id });
        return id;
    }

    function requestFrame(
        name: string,
        fn: () => void,
        raf: ((cb: FrameRequestCallback) => number) | undefined = scheduler.requestAnimationFrame
    ): number {
        clear(name);
        const id = raf!(() => {
            if (entries.get(name)?.id === id) {
                entries.delete(name);
            }
            fn();
        });
        entries.set(name, { kind: "raf", id });
        return id;
    }

    function clearAll(): void {
        for (const name of entries.keys()) {
            clear(name);
        }
    }

    return {
        setTimeout,
        setInterval,
        requestFrame,
        clear,
        clearAll,
        has: (name: string) => entries.has(name)
    };
}
