import assert from "node:assert/strict";
import test from "node:test";
import { createMediaCache } from "../src/content/cache.ts";
import { createRuleHost } from "../src/content/rule-host.ts";

function makeViewer() {
    const calls = [];
    const viewer = {
        node: null,
        TRG: null,
        CNT: { tag: "IMG" },
        DIV: { id: "imagus-popup" },
        IMG: { tag: "IMG" },
        VID: { tag: "VIDEO" },
        EXTENSION: undefined,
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
    return { viewer, actions, calls };
}

test("createRuleHost proxies verified sieve contract properties and methods", () => {
    const { viewer, actions, calls } = makeViewer();
    const { host } = createRuleHost(viewer, actions);

    const el = { id: "thumb" };
    host.node = el;
    host.TRG = el;
    assert.equal(viewer.node, el);
    assert.equal(viewer.TRG, el);
    assert.equal(host.CNT, viewer.CNT);
    assert.equal(host.DIV, viewer.DIV);
    assert.equal(host.IMG, viewer.IMG);
    assert.equal(host.VID, viewer.VID);

    host.VID.filename = "clip.mp4";
    assert.equal(viewer.VID.filename, "clip.mp4");

    host.createCAP();
    host.stack["album-1"] = [1, ["https://example.com/1.jpg"]];
    assert.equal(viewer.cache.hasAlbum("album-1"), true);
    assert.deepEqual(calls, [["createCAP"]]);
});

test("createRuleHost isolates arbitrary and dynamic scratch fields including gallery array", () => {
    const { viewer, actions } = makeViewer();
    const { host, clearScratch } = createRuleHost(viewer, actions);

    host._4chan_page_ = 2;
    host["_1_org_42"] = "data";
    host.gallery = [];
    host.gallery.push("https://example.com/g1.jpg");

    assert.equal(host._4chan_page_, 2);
    assert.equal(host["_1_org_42"], "data");
    assert.deepEqual(host.gallery, ["https://example.com/g1.jpg"]);
    assert.equal("_4chan_page_" in viewer, false);
    assert.equal("_1_org_42" in viewer, false);
    assert.equal("gallery" in viewer, false);

    clearScratch();
    assert.equal(host._4chan_page_, undefined);
    assert.equal(host.gallery, undefined);
});

test("createRuleHost supports monkey-patching find and restoring via resetExtension()", () => {
    const { viewer, actions, calls } = makeViewer();
    const { host, resetExtension } = createRuleHost(viewer, actions);

    assert.equal(host.find("a"), "original-find");
    assert.deepEqual(calls, [["find", "a"]]);

    host.find_original = host.find;
    host.find = (x) => `patched:${x}`;
    assert.equal(host.find("b"), "patched:b");
    assert.equal(host.find_original("c"), "original-find");

    host.EXTENSION = { active: true };
    resetExtension();

    assert.equal(viewer.EXTENSION, undefined);
    assert.equal(host.find_original, undefined);
    assert.equal(host.find("d"), "original-find");
});
