import assert from "node:assert/strict";
import test from "node:test";
import { createMediaCache } from "../src/content/cache.mjs";

test("createMediaCache separates albums, svgSizes, and loaded flags", () => {
    const cache = createMediaCache();
    const album = [1, ["https://example.com/1.jpg"]];
    cache.setAlbum("album-1", album);
    cache.setSvgSize("https://example.com/icon.svg", [120, 80]);
    cache.markSeen("https://example.com/photo.jpg");

    assert.equal(cache.hasAlbum("album-1"), true);
    assert.equal(cache.getAlbum("album-1"), album);
    assert.equal(cache.getSvgSize("https://example.com/icon.svg")[0], 120);
    assert.equal(cache.hasLoaded("https://example.com/photo.jpg"), true);
    assert.equal(cache.isFullyLoaded("https://example.com/photo.jpg"), false);

    cache.markLoaded("https://example.com/photo.jpg");
    assert.equal(cache.isFullyLoaded("https://example.com/photo.jpg"), true);

    assert.equal(cache.getAlbum("https://example.com/icon.svg"), undefined);
    assert.equal(cache.getSvgSize("album-1"), undefined);
});

test("asLegacyStack interoperates with typed cache methods and sieve patterns", () => {
    const cache = createMediaCache();
    const stack = cache.asLegacyStack();

    const album = [1, ["https://example.com/a.jpg"], ["https://example.com/b.jpg"]];
    stack["https://example.com/gallery"] = album;
    stack["https://example.com/vec.svg"] = [300, 200];
    stack["https://example.com/img.png"] = true;

    assert.equal(cache.getAlbum("https://example.com/gallery"), album);
    assert.deepEqual(cache.getSvgSize("https://example.com/vec.svg"), [300, 200]);
    assert.equal(cache.hasLoaded("https://example.com/img.png"), true);
    assert.equal("https://example.com/gallery" in stack, true);
    assert.equal(Object.keys(stack).length, 3);

    stack["https://example.com/img.png"] = 1;
    assert.equal(cache.isFullyLoaded("https://example.com/img.png"), true);

    delete stack["https://example.com/vec.svg"];
    assert.equal(cache.getSvgSize("https://example.com/vec.svg"), undefined);

    cache.clear();
    assert.equal(Object.keys(stack).length, 0);
    assert.equal(cache.hasAlbum("https://example.com/gallery"), false);
    assert.equal(cache.hasLoaded("https://example.com/img.png"), false);
});
