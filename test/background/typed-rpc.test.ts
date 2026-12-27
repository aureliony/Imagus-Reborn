import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

test("sendCommand forwards typed RPC payloads and resolves responses", async () => {
    const sent: Array<{ cmd: string }> = [];
    testGlobals.window ??= {};
    testGlobals.navigator ??= { userAgent: "Chrome" };
    testGlobals.chrome = {
        runtime: {
            sendMessage(message: { cmd: string }, callback?: (resp: unknown) => void) {
                sent.push(message);
                const response =
                    message.cmd === "get_file"
                        ? "/*js*/"
                        : message.cmd === "resolve"
                          ? { cmd: "resolved", id: 1, m: null, params: { rule: { id: 0 } } }
                          : { cmd: "hello", isIframe: false, disabled: false, prefs: { hz: {} } };
                if (typeof callback === "function") {
                    callback(response);
                    return undefined;
                }
                return Promise.resolve(response);
            }
        }
    };

    const { sendCommand } = await import("../../src/common/app.ts");

    const fileText = await sendCommand({ cmd: "get_file", file: "lib/videojs_mod.js" });
    assert.equal(fileText, "/*js*/");

    const resolved = await sendCommand({
        cmd: "resolve",
        id: 1,
        url: "https://example.com/",
        params: { rule: { id: 0 } }
    });
    assert.deepEqual(resolved, {
        cmd: "resolved",
        id: 1,
        m: null,
        params: { rule: { id: 0 } }
    });

    let cbResult: unknown = null;
    sendCommand({ cmd: "hello" }, (resp) => {
        cbResult = resp;
    });
    assert.deepEqual(cbResult, {
        cmd: "hello",
        isIframe: false,
        disabled: false,
        prefs: { hz: {} }
    });

    assert.deepEqual(
        sent.map((entry) => entry.cmd),
        ["get_file", "resolve", "hello"]
    );
});
