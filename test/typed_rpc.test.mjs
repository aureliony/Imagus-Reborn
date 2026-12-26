import assert from "node:assert/strict";
import test from "node:test";

test("sendCommand forwards typed RPC payloads and resolves responses", async () => {
    const sent = [];
    globalThis.window ??= { catchEvent: {} };
    globalThis.navigator ??= { userAgent: "Chrome" };
    globalThis.chrome = {
        runtime: {
            sendMessage(message, callback) {
                sent.push(message);
                const response =
                    message.cmd === "get_file"
                        ? "body {}"
                        : message.cmd === "transform_to_async"
                          ? { code: "async () => {}" }
                          : { cfg: { hz: {} } };
                if (typeof callback === "function") {
                    callback(response);
                    return undefined;
                }
                return Promise.resolve(response);
            }
        }
    };

    const { sendCommand } = await import("../src/common/app.ts");

    const fileText = await sendCommand({ cmd: "get_file", file: "content/styles.css" });
    assert.equal(fileText, "body {}");

    const transformed = await sendCommand({ cmd: "transform_to_async", code: "() => {}" });
    assert.deepEqual(transformed, { code: "async () => {}" });

    let cbResult = null;
    sendCommand({ cmd: "cfg_get", keys: ["hz"] }, (resp) => {
        cbResult = resp;
    });
    assert.deepEqual(cbResult, { cfg: { hz: {} } });

    assert.deepEqual(
        sent.map((entry) => entry.cmd),
        ["get_file", "transform_to_async", "cfg_get"]
    );
});
