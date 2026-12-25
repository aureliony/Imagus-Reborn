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
        const { sendRuntimeMessage, Port } = await import("../src/common/app.mjs");

        assert.equal(sendRuntimeMessage({ cmd: "to_frame" }), undefined);
        assert.equal(await Port.send({ cmd: "hello" }), undefined);

        globalThis.chrome.runtime.sendMessage = async () => {
            throw new Error("Extension context invalidated.");
        };
        assert.equal(await sendRuntimeMessage({ cmd: "get_file" }), undefined);
        assert.equal(await Port.send({ cmd: "cfg_get" }), undefined);

        globalThis.chrome.runtime.sendMessage = () => {
            throw new Error("Unexpected failure");
        };
        assert.throws(() => sendRuntimeMessage({ cmd: "ping" }), /Unexpected failure/);
    } finally {
        globalThis.chrome = prevChrome;
    }
});

test("Port.listen swallows Extension context invalidated errors", async () => {
    const prevChrome = globalThis.chrome;
    globalThis.window ??= globalThis;
    globalThis.chrome = {
        runtime: {
            onMessage: {
                addListener() {
                    throw new Error("Extension context invalidated.");
                },
                removeListener() {
                    throw new Error("Extension context invalidated.");
                }
            }
        }
    };

    try {
        const { Port } = await import("../src/common/app.mjs?listen_test");
        const handler = () => {};
        assert.doesNotThrow(() => Port.listen(handler));
        assert.equal(Port.listener, null);
    } finally {
        globalThis.chrome = prevChrome;
    }
});
