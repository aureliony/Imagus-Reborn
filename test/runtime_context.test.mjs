import assert from "node:assert/strict";
import test from "node:test";

test("sendRuntimeMessage swallows sync and async Extension context invalidated errors", async () => {
    const prevChrome = globalThis.chrome;
    globalThis.window ??= globalThis;
    globalThis.chrome = {
        runtime: {
            sendMessage() {
                throw new Error("Extension context invalidated.");
            }
        }
    };

    try {
        const { sendRuntimeMessage, sendCommand } = await import("../src/common/app.ts");

        assert.equal(sendRuntimeMessage({ cmd: "to_frame" }), undefined);
        assert.equal(await sendCommand({ cmd: "hello" }), undefined);

        globalThis.chrome.runtime.sendMessage = async () => {
            throw new Error("Extension context invalidated.");
        };
        assert.equal(await sendRuntimeMessage({ cmd: "get_file" }), undefined);
        assert.equal(await sendCommand({ cmd: "cfg_get", keys: ["hz"] }), undefined);

        globalThis.chrome.runtime.sendMessage = () => {
            throw new Error("Unexpected failure");
        };
        assert.throws(() => sendRuntimeMessage({ cmd: "ping" }), /Unexpected failure/);
    } finally {
        globalThis.chrome = prevChrome;
    }
});

test("Port.listen swallows Extension context invalidated errors and leaves no active listener", async () => {
    const prevChrome = globalThis.chrome;
    globalThis.window ??= globalThis;
    const listeners = new Set();
    globalThis.chrome = {
        runtime: {
            onMessage: {
                addListener(fn) {
                    listeners.add(fn);
                    throw new Error("Extension context invalidated.");
                },
                removeListener(fn) {
                    listeners.delete(fn);
                    throw new Error("Extension context invalidated.");
                }
            }
        }
    };

    try {
        const { Port } = await import("../src/common/app.ts?listen_test");
        let calls = 0;
        assert.doesNotThrow(() => Port.listen(() => calls++));
        assert.doesNotThrow(() => Port.listen(null));
        assert.equal(calls, 0);
    } finally {
        globalThis.chrome = prevChrome;
    }
});
