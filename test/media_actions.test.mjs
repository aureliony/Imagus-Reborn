import assert from "node:assert/strict";
import test from "node:test";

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
            stack: {},
            isVideo: () => false,
            showMsg: () => {}
        };
        const helpers = createMediaActionHelpers(
            PVI,
            { location: { hostname: "www.example.com" } },
            {},
            { _: (s) => s }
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
    const PVI = {
        TRG: { IMGS_album: "a1" },
        stack: { a1: [1, null, undefined, ["https://example.com/2.jpg", "cap"]] },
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
        { _: (s) => s }
    );
    assert.deepEqual(getAlbumClean(), ["https://example.com/2.jpg"]);
});
