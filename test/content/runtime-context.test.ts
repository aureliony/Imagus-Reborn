import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

test("sendRuntimeMessage swallows sync and async Extension context invalidated errors", async () => {
    const prevChrome = testGlobals.chrome;
    testGlobals.window ??= testGlobals;
    const runtime = {
        sendMessage(): unknown {
            throw new Error("Extension context invalidated.");
        }
    };
    testGlobals.chrome = { runtime };

    try {
        const { sendRuntimeMessage, sendCommand } = await import("../../src/common/app.ts");

        assert.equal(sendRuntimeMessage({ cmd: "to_frame" }), undefined);
        assert.equal(await sendCommand({ cmd: "hello" }), undefined);

        runtime.sendMessage = async () => {
            throw new Error("Extension context invalidated.");
        };
        assert.equal(
            await sendRuntimeMessage({ cmd: "history", url: "https://example.com" }),
            undefined
        );
        assert.equal(await sendCommand({ cmd: "get_file", file: "lib/videojs_mod.js" }), undefined);

        runtime.sendMessage = () => {
            throw new Error("Unexpected failure");
        };
        assert.throws(() => sendRuntimeMessage({ cmd: "ping" }), /Unexpected failure/);
    } finally {
        testGlobals.chrome = prevChrome;
    }
});

test("Port.listen swallows Extension context invalidated errors and leaves no active listener", async () => {
    const prevChrome = testGlobals.chrome;
    testGlobals.window ??= testGlobals;
    const listeners = new Set<unknown>();
    testGlobals.chrome = {
        runtime: {
            onMessage: {
                addListener(fn: unknown) {
                    listeners.add(fn);
                    throw new Error("Extension context invalidated.");
                },
                removeListener(fn: unknown) {
                    listeners.delete(fn);
                    throw new Error("Extension context invalidated.");
                }
            }
        }
    };

    try {
        const spec = "../../src/common/app.ts?listen_test";
        const { Port } = (await import(spec)) as typeof import("../../src/common/app.ts");
        let calls = 0;
        assert.doesNotThrow(() => Port.listen(() => calls++));
        assert.doesNotThrow(() => Port.listen(null));
        assert.equal(calls, 0);
    } finally {
        testGlobals.chrome = prevChrome;
    }
});
