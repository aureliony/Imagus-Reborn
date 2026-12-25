import assert from "node:assert/strict";
import test from "node:test";
import { loadServiceWorker } from "./helpers/load_service_worker.mjs";

test("downloads.onChanged alterDownload payload is structuredClone-safe", async () => {
    const { sw, events } = await loadServiceWorker();
    const responses = [];
    await sw.download(
        { cmd: "download", url: "https://example.com/file.jpg" },
        { id: 7, incognito: false },
        resp => responses.push(resp),
    );
    events.onChanged.fire({ id: 101, error: { current: "NETWORK_FAILED" } });
    assert.equal(responses.length, 1);
    assert.equal(responses[0].alterDownload, true);
    assert.doesNotThrow(() => structuredClone(responses[0]));
});
