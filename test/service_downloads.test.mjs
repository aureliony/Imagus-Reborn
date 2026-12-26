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

test("suggestName and downloads.onChanged stop renaming downloads after alterDownload", async () => {
    const { sw, events } = await loadServiceWorker();
    sw.cachedPrefs = { hz: { saveDir: "saved" } };

    // Case 1: alterDownload triggered via onDeterminingFilename
    await sw.download(
        { cmd: "download", url: "https://example.com/file.jpg" },
        { id: 7, incognito: false },
        () => {}
    );
    const firstSuggestions = [];
    events.onDeterminingFilename.fire({ id: 101, mime: "text/html", filename: "error.html" }, (s) =>
        firstSuggestions.push(s)
    );
    const afterAlterSuggestions = [];
    events.onDeterminingFilename.fire({ id: 101, mime: "image/jpeg", filename: "later.jpg" }, (s) =>
        afterAlterSuggestions.push(s)
    );
    assert.equal(afterAlterSuggestions.length, 0);

    // Case 2: alterDownload triggered via onChanged
    await sw.download(
        { cmd: "download", url: "https://example.com/file2.jpg" },
        { id: 7, incognito: false },
        () => {}
    );
    events.onChanged.fire({ id: 101, error: { current: "NETWORK_FAILED" } });
    const afterErrorSuggestions = [];
    events.onDeterminingFilename.fire(
        { id: 101, mime: "image/jpeg", filename: "later2.jpg" },
        (s) => afterErrorSuggestions.push(s)
    );
    assert.equal(afterErrorSuggestions.length, 0);
});

test("tabs.onActivated ignores closed tab rejection from tabs.get()", async () => {
    const { events } = await loadServiceWorker({
        tabsGetImpl: async () => {
            throw new Error("No tab with id: 99");
        }
    });
    const rejections = await captureUnhandledRejections(async () => {
        events.onActivated.fire({ tabId: 99 });
    });
    assert.equal(
        rejections.length,
        0,
        `Unexpected unhandled rejection: ${rejections.map((e) => e?.message).join("; ")}`
    );
});

test("suggestName matches pending download when onDeterminingFilename fires before download() resolves", async () => {
    let resolveDownload;
    const { sw, events } = await loadServiceWorker({
        downloadImpl: () =>
            new Promise((resolve) => {
                resolveDownload = resolve;
            })
    });
    sw.cachedPrefs = { hz: { saveDir: "saved" } };

    const downloadPromise = sw.download(
        { cmd: "download", url: "https://example.com/early.jpg", filename: "early.jpg" },
        { id: 7, incognito: false },
        () => {}
    );
    await new Promise((r) => setImmediate(r));

    const suggestions = [];
    events.onDeterminingFilename.fire(
        {
            id: 202,
            url: "https://example.com/early.jpg",
            mime: "image/jpeg",
            filename: "early.jpg"
        },
        (s) => suggestions.push(s)
    );
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].filename, "saved/early.jpg");

    resolveDownload(202);
    await downloadPromise;
});

test("downloads.onChanged matches uppercase .HTML and .HTM filenames for alterDownload", async () => {
    const { sw, events } = await loadServiceWorker();
    for (const filename of ["error.HTML", "page.HTM"]) {
        const responses = [];
        await sw.download(
            { cmd: "download", url: `https://example.com/${filename}` },
            { id: 7, incognito: false },
            (resp) => responses.push(resp)
        );
        events.onChanged.fire({ id: 101, filename: { current: filename } });
        assert.equal(responses.length, 1, `Expected alterDownload for ${filename}`);
        assert.equal(responses[0].alterDownload, true);
    }
});

test("suggestName replies via sendResponse for alterDownload without broadcasting to all frames", async () => {
    const broadcasts = [];
    const { sw, events } = await loadServiceWorker({
        tabsSendMessageImpl: async (tabId, msg, options) => {
            broadcasts.push({ tabId, msg, options });
        }
    });
    sw.cachedPrefs = { hz: { saveDir: "saved" } };

    const responses = [];
    await sw.download(
        { cmd: "download", url: "https://example.com/page.jpg" },
        { id: 7, incognito: false },
        (resp) => responses.push(resp)
    );
    events.onDeterminingFilename.fire(
        { id: 101, mime: "text/html", filename: "error.html" },
        () => {}
    );

    assert.equal(responses.length, 1);
    assert.equal(responses[0].alterDownload, true);
    assert.equal(broadcasts.length, 0);
});

test("suggestName scopes fallback alterDownload message to originating frameId when sendResponse is absent", async () => {
    const sent = [];
    const { sw, events } = await loadServiceWorker({
        tabsSendMessageImpl: async (tabId, msg, options) => {
            sent.push({ tabId, msg, options });
        }
    });
    sw.cachedPrefs = { hz: { saveDir: "saved" } };

    await sw.download(
        { cmd: "download", url: "https://example.com/page.jpg" },
        { id: 7, incognito: false },
        undefined,
        3
    );
    events.onDeterminingFilename.fire(
        { id: 101, mime: "text/html", filename: "error.html" },
        () => {}
    );

    assert.equal(sent.length, 1);
    assert.equal(sent[0].tabId, 7);
    assert.equal(sent[0].msg.alterDownload, true);
    assert.equal(sent[0].options?.frameId, 3);
});
