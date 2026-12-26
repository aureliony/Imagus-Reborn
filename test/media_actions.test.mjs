import assert from "node:assert/strict";
import test from "node:test";

import { createMediaCache } from "../src/content/cache.ts";
import { createTimerRegistry } from "../src/content/timers.ts";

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

    const { createMediaActionHelpers } = await import("../src/content/media-actions.ts");

    const noop = () => {};
    for (const trg of [{}, { IMGS_c: true }, { href: "https://example.com/post/1" }]) {
        const slices = {
            dom: { CNT: { src: "https://cdn.example.com/a.jpg", audio: false }, VID: {}, IMG: {} },
            hover: { TRG: trg },
            media: {},
            popup: {}
        };
        const helpers = createMediaActionHelpers(
            slices,
            { location: { hostname: "www.example.com" } },
            {},
            {
                _: (s) => s,
                cache: createMediaCache(),
                timers: createTimerRegistry(),
                popupRotation: () => 0,
                setPlayerNaturalSize: noop,
                show: noop,
                showMsg: noop,
                m_move: noop,
                isVideo: () => false,
                reset: noop
            }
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

    const { createMediaActionHelpers } = await import("../src/content/media-actions.ts");
    const cache = createMediaCache();
    cache.setAlbum("a1", [1, null, undefined, ["https://example.com/2.jpg", "cap"]]);
    const noop = () => {};
    const slices = {
        dom: { CNT: {}, VID: {}, IMG: {} },
        hover: { TRG: { IMGS_album: "a1" } },
        media: {},
        popup: {}
    };
    const { getAlbumClean } = createMediaActionHelpers(
        slices,
        { location: { hostname: "example.com" } },
        {},
        {
            _: (s) => s,
            cache,
            timers: createTimerRegistry(),
            popupRotation: () => 0,
            setPlayerNaturalSize: noop,
            show: noop,
            showMsg: noop,
            m_move: noop,
            isVideo: () => false,
            reset: noop
        }
    );
    assert.deepEqual(getAlbumClean(), ["https://example.com/2.jpg"]);
});

test("imageSendTo() alerts INVALID_URL and sends no open command when sf.url is undefined", async () => {
    globalThis.window ??= globalThis;
    const sent = [];
    globalThis.chrome = {
        runtime: {
            sendMessage: async (m) => {
                sent.push(m);
            }
        }
    };
    const prevAlert = globalThis.alert;
    const alerts = [];
    globalThis.alert = (msg) => alerts.push(msg);

    try {
        const { imageSendTo } = await import("../src/content/media-actions.ts");
        assert.doesNotThrow(() => imageSendTo({}, (k) => k));
        assert.deepEqual(alerts, ["INVALID_URL"]);
        assert.equal(sent.length, 0);
    } finally {
        globalThis.alert = prevAlert;
    }
});

test("media-actions.getAlbumClean() and copyUrls() handle missing viewer.TRG or event", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: { sendMessage: async () => {} } };

    const { createMediaActionHelpers } = await import("../src/content/media-actions.ts");
    const noop = () => {};
    const timers = createTimerRegistry();
    const slices = {
        dom: { CNT: { src: "" }, VID: {}, IMG: {} },
        hover: { TRG: null },
        media: {},
        popup: {}
    };
    const { getAlbumClean, copyUrls } = createMediaActionHelpers(
        slices,
        { location: { hostname: "example.com" } },
        {},
        {
            _: (s) => s,
            cache: createMediaCache(),
            timers,
            popupRotation: () => 0,
            setPlayerNaturalSize: noop,
            show: noop,
            showMsg: noop,
            m_move: noop,
            isVideo: () => false,
            reset: noop
        }
    );
    assert.deepEqual(getAlbumClean(), []);
    assert.doesNotThrow(() => copyUrls(undefined, true));
    timers.clear("copy");
});

test("media-actions.download() does not throw when viewer.TRG/CNT/VID/IMG are null", async () => {
    globalThis.window ??= globalThis;
    const sent = [];
    globalThis.chrome = {
        runtime: {
            sendMessage: async (m) => {
                sent.push(m);
            }
        }
    };

    const { createMediaActionHelpers } = await import("../src/content/media-actions.ts");
    const noop = () => {};
    const slices = {
        dom: { CNT: null, VID: null, IMG: null },
        hover: { TRG: null },
        media: {},
        popup: {}
    };
    const { download } = createMediaActionHelpers(
        slices,
        { location: { hostname: "example.com" } },
        {},
        {
            _: (s) => s,
            cache: createMediaCache(),
            timers: createTimerRegistry(),
            popupRotation: () => 0,
            setPlayerNaturalSize: noop,
            show: noop,
            showMsg: noop,
            m_move: noop,
            isVideo: () => false,
            reset: noop
        }
    );
    await assert.doesNotReject(() => download({ url: "https://example.com/a.jpg" }, {}));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].cmd, "download");
    assert.equal(sent[0].url, "https://example.com/a.jpg");
});
