import assert from "node:assert/strict";
import test from "node:test";
import { loadServiceWorker, captureUnhandledRejections } from "./helpers/load_service_worker.mjs";

test("downloads.onChanged alterDownload payload is structuredClone-safe", async () => {
    const { sw, events } = await loadServiceWorker();
    const responses = [];
    await sw.download(
        { cmd: "download", url: "https://example.com/file.jpg" },
        { id: 7, incognito: false },
        (resp) => responses.push(resp)
    );
    events.onChanged.fire({ id: 101, error: { current: "NETWORK_FAILED" } });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].alterDownload, true);
    assert.doesNotThrow(() => structuredClone(responses[0]));
});

test("download() reports download_failed instead of unhandled rejection when API throws", async () => {
    const { sw } = await loadServiceWorker({
        downloadImpl: async () => {
            throw new Error("Invalid filename");
        }
    });
    const responses = [];
    const rejections = await captureUnhandledRejections(async () => {
        sw.onMessage(
            { cmd: "download", url: "https://example.com/file.jpg" },
            { url: "https://example.com", tab: { id: 1, incognito: false } },
            (resp) => responses.push(resp)
        );
    });
    assert.equal(
        rejections.length,
        0,
        `Unexpected unhandled rejection: ${rejections.map((e) => e?.message).join("; ")}`
    );
    assert.equal(responses.length, 1);
    assert.equal(responses[0].cmd, "download_failed");
});
