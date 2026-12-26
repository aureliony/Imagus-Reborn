import assert from "node:assert/strict";
import test from "node:test";
import { createMediaCache } from "../src/content/cache.ts";
import { createRuleHost } from "../src/content/rule-host.ts";

function makeViewer() {
    const calls: unknown[][] = [];
    const slices = {
        dom: {
            CNT: { tag: "IMG" } as unknown as HTMLElement,
            DIV: { id: "imagus-popup" } as unknown as HTMLElement,
            IMG: { tag: "IMG" } as unknown as HTMLElement,
            VID: { tag: "VIDEO" } as unknown as HTMLElement
        },
        hover: {
            node: null as HTMLElement | null,
            TRG: null as HTMLElement | null
        },
        media: {
            EXTENSION: undefined as Record<string, unknown> | undefined
        },
        cache: createMediaCache()
    };
    const actions = {
        find: (x: unknown) => {
            calls.push(["find", x]);
            return "original-find";
        },
        album: (...a: unknown[]) => calls.push(["album", ...a]),
        show: (...a: unknown[]) => calls.push(["show", ...a]),
        set: (...a: unknown[]) => calls.push(["set", ...a]),
        createCAP: () => calls.push(["createCAP"]),
        prepareCaption: (...a: unknown[]) => calls.push(["prepareCaption", ...a]),
        updateCaption: (...a: unknown[]) => calls.push(["updateCaption", ...a]),
        onMessage: (...a: unknown[]) => calls.push(["onMessage", ...a]),
        _preload: (...a: unknown[]) => calls.push(["_preload", ...a])
    };
    return { slices, actions, calls };
}

test("createRuleHost proxies verified sieve contract properties and methods", () => {
    const { slices, actions, calls } = makeViewer();
    const { host } = createRuleHost(slices as never, actions);

    const el = { id: "thumb" };
    host.node = el;
    host.TRG = el;
    assert.equal(slices.hover.node, el);
    assert.equal(slices.hover.TRG, el);
    assert.equal(host.CNT, slices.dom.CNT);
    assert.equal(host.DIV, slices.dom.DIV);
    assert.equal(host.IMG, slices.dom.IMG);
    assert.equal(host.VID, slices.dom.VID);

    (host.VID as unknown as Record<string, unknown>).filename = "clip.mp4";
    assert.equal(slices.dom.VID?.filename, "clip.mp4");

    (host.createCAP as () => void)();
    (host.stack as Record<string, unknown>)["album-1"] = [1, ["https://example.com/1.jpg"]];
    assert.equal(slices.cache.hasAlbum("album-1"), true);
    assert.deepEqual(calls, [["createCAP"]]);
});

test("createRuleHost isolates arbitrary and dynamic scratch fields including gallery array", () => {
    const { slices, actions } = makeViewer();
    const { host, clearScratch } = createRuleHost(slices as never, actions);

    host._4chan_page_ = 2;
    host["_1_org_42"] = "data";
    host.gallery = [];
    (host.gallery as string[]).push("https://example.com/g1.jpg");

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
    const { host, resetExtension } = createRuleHost(slices as never, actions);

    assert.equal((host.find as (x: unknown) => unknown)("a"), "original-find");
    assert.deepEqual(calls, [["find", "a"]]);

    host.find_original = host.find;
    host.find = (x: unknown) => `patched:${String(x)}`;
    assert.equal((host.find as (x: unknown) => unknown)("b"), "patched:b");
    assert.equal((host.find_original as (x: unknown) => unknown)("c"), "original-find");

    host.EXTENSION = { active: true };
    resetExtension();

    assert.equal(slices.media.EXTENSION, undefined);
    assert.equal(host.find_original, undefined);
    assert.equal((host.find as (x: unknown) => unknown)("d"), "original-find");
});
