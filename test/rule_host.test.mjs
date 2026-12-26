import assert from "node:assert/strict";
import test from "node:test";
import { createMediaCache } from "../src/content/cache.ts";
import { createRuleHost } from "../src/content/rule-host.ts";

function makeViewer() {
    const calls = [];
    const slices = {
        dom: {
            CNT: { tag: "IMG" },
            DIV: { id: "imagus-popup" },
            IMG: { tag: "IMG" },
            VID: { tag: "VIDEO" }
        },
        hover: {
            node: null,
            TRG: null
        },
        media: {
            EXTENSION: undefined
        },
        cache: createMediaCache()
    };
    const actions = {
        find: (x) => {
            calls.push(["find", x]);
            return "original-find";
        },
        album: (...a) => calls.push(["album", ...a]),
        show: (...a) => calls.push(["show", ...a]),
        set: (...a) => calls.push(["set", ...a]),
        createCAP: () => calls.push(["createCAP"]),
        prepareCaption: (...a) => calls.push(["prepareCaption", ...a]),
        updateCaption: (...a) => calls.push(["updateCaption", ...a]),
        onMessage: (...a) => calls.push(["onMessage", ...a]),
        _preload: (...a) => calls.push(["_preload", ...a])
    };
    return { slices, actions, calls };
}

test("createRuleHost proxies verified sieve contract properties and methods", () => {
    const { slices, actions, calls } = makeViewer();
    const { host } = createRuleHost(slices, actions);

    const el = { id: "thumb" };
    host.node = el;
    host.TRG = el;
    assert.equal(slices.hover.node, el);
    assert.equal(slices.hover.TRG, el);
    assert.equal(host.CNT, slices.dom.CNT);
    assert.equal(host.DIV, slices.dom.DIV);
    assert.equal(host.IMG, slices.dom.IMG);
    assert.equal(host.VID, slices.dom.VID);

    host.VID.filename = "clip.mp4";
    assert.equal(slices.dom.VID.filename, "clip.mp4");

    host.createCAP();
    host.stack["album-1"] = [1, ["https://example.com/1.jpg"]];
    assert.equal(slices.cache.hasAlbum("album-1"), true);
    assert.deepEqual(calls, [["createCAP"]]);
});

test("createRuleHost isolates arbitrary and dynamic scratch fields including gallery array", () => {
    const { slices, actions } = makeViewer();
    const { host, clearScratch } = createRuleHost(slices, actions);

    host._4chan_page_ = 2;
    host["_1_org_42"] = "data";
    host.gallery = [];
    host.gallery.push("https://example.com/g1.jpg");

    assert.equal(host._4chan_page_, 2);
    assert.equal(host["_1_org_42"], "data");
    assert.deepEqual(host.gallery, ["https://example.com/g1.jpg"]);
    assert.equal("_4chan_page_" in slices, false);
    assert.equal("_1_org_42" in slices, false);
    assert.equal("gallery" in slices, false);

    clearScratch();
    assert.equal(host._4chan_page_, undefined);
    assert.equal(host.gallery, undefined);
});

test("createRuleHost supports monkey-patching find and restoring via resetExtension()", () => {
    const { slices, actions, calls } = makeViewer();
    const { host, resetExtension } = createRuleHost(slices, actions);

    assert.equal(host.find("a"), "original-find");
    assert.deepEqual(calls, [["find", "a"]]);

    host.find_original = host.find;
    host.find = (x) => `patched:${x}`;
    assert.equal(host.find("b"), "patched:b");
    assert.equal(host.find_original("c"), "original-find");

    host.EXTENSION = { active: true };
    resetExtension();

    assert.equal(slices.media.EXTENSION, undefined);
    assert.equal(host.find_original, undefined);
    assert.equal(host.find("d"), "original-find");
});
