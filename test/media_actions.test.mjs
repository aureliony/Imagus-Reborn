import assert from "node:assert/strict";
import test from "node:test";

import { createMediaCache } from "../src/content/cache.mjs";
import { createTimerRegistry } from "../src/content/timers.mjs";

test("media-actions.download() handles missing href and boolean IMGS_c", async () => {
    globalThis.window ??= globalThis;
    const sent = [];
    globalThis.chrome = {
        runtime: {
            sendMessage: async (m) => {
                sent.push(m);
            }
        }
    };

    const { createMediaActionHelpers } = await import("../src/content/media-actions.mjs");

    for (const trg of [{}, { IMGS_c: true }, { href: "https://example.com/post/1" }]) {
        const PVI = {
            TRG: trg,
            CNT: { src: "https://cdn.example.com/a.jpg", audio: false },
            VID: {},
            IMG: {},
            isVideo: () => false,
            showMsg: () => {}
        };
        const helpers = createMediaActionHelpers(
            PVI,
            { location: { hostname: "www.example.com" } },
            {},
            { _: (s) => s, cache: createMediaCache(), timers: createTimerRegistry() }
        );
        await assert.doesNotReject(() => helpers.download(null, {}));
    }

    assert.equal(sent.length, 3);
    assert.equal(sent[0].linkDomain, "");
    assert.equal(sent[1].linkDomain, "");
    assert.equal(sent[2].linkDomain, "example.com");
});

test("media-actions.getAlbumClean() skips null and undefined entries", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: { sendMessage: async () => {} } };

    const { createMediaActionHelpers } = await import("../src/content/media-actions.mjs");
    const cache = createMediaCache();
    cache.setAlbum("a1", [1, null, undefined, ["https://example.com/2.jpg", "cap"]]);
    const PVI = {
        TRG: { IMGS_album: "a1" },
        cache,
        CNT: {},
        VID: {},
        IMG: {},
        isVideo: () => false,
        showMsg: () => {}
    };
    const { getAlbumClean } = createMediaActionHelpers(
        PVI,
        { location: { hostname: "example.com" } },
        {},
        { _: (s) => s, cache, timers: createTimerRegistry() }
    );
    assert.deepEqual(getAlbumClean(), ["https://example.com/2.jpg"]);
});

test("imageSendTo() does not throw when sf.url is undefined", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: { sendMessage: async () => {} } };
    const prevAlert = globalThis.alert;
    const alerts = [];
    globalThis.alert = (msg) => alerts.push(msg);

    try {
        const { imageSendTo } = await import("../src/content/media-actions.mjs");
        assert.doesNotThrow(() => imageSendTo({}, (k) => k));
        assert.equal(alerts.length, 1);
    } finally {
        globalThis.alert = prevAlert;
    }
});

test("media-actions.getAlbumClean() and copyUrls() handle missing PVI.TRG or event", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: { sendMessage: async () => {} } };

    const { createMediaActionHelpers } = await import("../src/content/media-actions.mjs");
    const timers = createTimerRegistry();
    const PVI = {
        TRG: null,
        cache: createMediaCache(),
        timers,
        CNT: { src: "" },
        VID: {},
        IMG: {},
        isVideo: () => false,
        showMsg: () => {}
    };
    const { getAlbumClean, copyUrls } = createMediaActionHelpers(
        PVI,
        { location: { hostname: "example.com" } },
        {},
        { _: (s) => s, cache: createMediaCache(), timers }
    );
    assert.deepEqual(getAlbumClean(), []);
    assert.doesNotThrow(() => copyUrls(undefined, true));
    timers.clear("copy");
});

test("media-actions.download() does not throw when PVI.TRG/CNT/VID/IMG are null", async () => {
    globalThis.window ??= globalThis;
    const sent = [];
    globalThis.chrome = {
        runtime: {
            sendMessage: async (m) => {
                sent.push(m);
            }
        }
    };

    const { createMediaActionHelpers } = await import("../src/content/media-actions.mjs");
    const PVI = {
        TRG: null,
        CNT: null,
        VID: null,
        IMG: null,
        cache: createMediaCache(),
        isVideo: () => false,
        showMsg: () => {}
    };
    const { download } = createMediaActionHelpers(
        PVI,
        { location: { hostname: "example.com" } },
        {},
        { _: (s) => s, cache: createMediaCache(), timers: createTimerRegistry() }
    );
    await assert.doesNotReject(() => download({ url: "https://example.com/a.jpg" }, {}));
});
