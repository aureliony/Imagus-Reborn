"use strict";

/**
 * Manages named timeouts, intervals, and animation-frame handles so callers
 * can replace or cancel handles without duplicating `clearTimeout` /
 * `clearInterval` / null-reset boilerplate.
 */
export function createTimerRegistry(scheduler = globalThis) {
    const entries = new Map();

    function clear(name) {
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

    function setTimeout(name, fn, delay, ...args) {
        clear(name);
        const id = scheduler.setTimeout(
            (...cbArgs) => {
                if (entries.get(name)?.id === id) {
                    entries.delete(name);
                }
                fn(...cbArgs);
            },
            delay,
            ...args
        );
        entries.set(name, { kind: "timeout", id });
        return id;
    }

    function setInterval(name, fn, delay, ...args) {
        clear(name);
        const id = scheduler.setInterval(fn, delay, ...args);
        entries.set(name, { kind: "interval", id });
        return id;
    }

    function requestFrame(name, fn, raf = scheduler.requestAnimationFrame) {
        clear(name);
        const id = raf(() => {
            if (entries.get(name)?.id === id) {
                entries.delete(name);
            }
            fn();
        });
        entries.set(name, { kind: "raf", id });
        return id;
    }

    function clearAll() {
        for (const name of [...entries.keys()]) {
            clear(name);
        }
    }

    return {
        setTimeout,
        setInterval,
        requestFrame,
        clear,
        clearAll,
        has: (name) => entries.has(name)
    };
}
