"use strict";

export interface ListenerScope {
    signal(): AbortSignal;
    abort(): void;
}

export function createListenerScope(): ListenerScope {
    let controller: AbortController | null = null;
    return {
        signal() {
            if (!controller) controller = new AbortController();
            return controller.signal;
        },
        abort() {
            controller?.abort();
            controller = null;
        }
    };
}
