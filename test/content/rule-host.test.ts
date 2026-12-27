import assert from "node:assert/strict";
import test from "node:test";
import { createMediaCache } from "../../src/content/runtime/cache.ts";
import {
    createRuleConfigView,
    createRuleHost,
    createRulePlatformGlobal,
    createRulePortShim,
    normalizeLegacyFindTarget,
    targetMeta
} from "../../src/content/resolver/rule-host.ts";

function makeViewer() {
    const calls: unknown[][] = [];
    const slices = {
        dom: {
            media: { tag: "IMG" } as unknown as HTMLElement,
            popup: { id: "imagus-popup" } as unknown as HTMLElement,
            image: { tag: "IMG" } as unknown as HTMLElement,
            video: { tag: "VIDEO" } as unknown as HTMLElement
        },
        hover: {
            node: null as HTMLElement | null,
            target: null as HTMLElement | null
        },
        media: {
            extension: undefined as Record<string, unknown> | undefined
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
    assert.equal(slices.hover.target, el);
    assert.equal(host.CNT, slices.dom.media);
    assert.equal(host.DIV, slices.dom.popup);
    assert.equal(host.IMG, slices.dom.image);
    assert.equal(host.VID, slices.dom.video);

    (host.VID as unknown as Record<string, unknown>).filename = "clip.mp4";
    assert.equal(slices.dom.video?.filename, "clip.mp4");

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

    assert.equal(slices.media.extension, undefined);
    assert.equal(host.find_original, undefined);
    assert.equal((host.find as (x: unknown) => unknown)("d"), "original-find");
});

test("createRuleHost resetExtension clears overrides saved without *_original suffix", () => {
    const { slices, actions, calls } = makeViewer();
    const { host, resetExtension } = createRuleHost(slices as never, actions);

    const origSet = host.set as (x: unknown) => void;
    const origPreload = host._preload as (x: unknown) => void;
    host.set = (x: unknown) => {
        calls.push(["patched-set", x]);
        origSet(x);
    };
    host._preload = (x: unknown) => {
        calls.push(["patched-preload", x]);
        origPreload(x);
    };

    (host.set as (x: unknown) => void)("a.jpg");
    (host._preload as (x: unknown) => void)("b.jpg");
    assert.deepEqual(calls, [
        ["patched-set", "a.jpg"],
        ["set", "a.jpg"],
        ["patched-preload", "b.jpg"],
        ["_preload", "b.jpg"]
    ]);

    resetExtension();
    calls.length = 0;

    (host.set as (x: unknown) => void)("c.jpg");
    (host._preload as (x: unknown) => void)("d.jpg");
    assert.deepEqual(calls, [
        ["set", "c.jpg"],
        ["_preload", "d.jpg"]
    ]);
});

test("createRulePortShim forwards only resolve commands and resets listener", () => {
    const sent: Record<string, unknown>[] = [];
    const fallbackReplies: unknown[] = [];
    const customReplies: unknown[] = [];
    const { port, reset } = createRulePortShim(
        (msg, onReply) => {
            sent.push(msg);
            onReply({ cmd: "resolved", id: msg.id, params: { _: "body" } });
        },
        (msg) => fallbackReplies.push(msg)
    );

    // Non-resolve commands must be dropped.
    port.send({ cmd: "savePrefs", prefs: {} });
    port.send({ cmd: "cfg_del", keys: ["grants"] });
    port.send({ cmd: "deinit_tabs" });
    port.send(null);
    port.send("resolve");
    assert.equal(sent.length, 0);
    assert.equal(fallbackReplies.length, 0);

    // Without a custom listener, replies fall back to the internal handler.
    port.send({ cmd: "resolve", id: 9001, url: "https://example.com" });
    assert.equal(sent.length, 1);
    assert.deepEqual(fallbackReplies, [{ cmd: "resolved", id: 9001, params: { _: "body" } }]);

    // With a custom listener installed, replies route to it instead.
    port.listen((d) => customReplies.push(d));
    port.send({ cmd: "resolve", id: 9002, url: "https://example.com/2" });
    assert.equal(fallbackReplies.length, 1);
    assert.deepEqual(customReplies, [{ cmd: "resolved", id: 9002, params: { _: "body" } }]);

    // Reset restores fallback routing.
    reset();
    port.send({ cmd: "resolve", id: 9003, url: "https://example.com/3" });
    assert.equal(customReplies.length, 1);
    assert.equal(fallbackReplies.length, 2);
});

test("createRulePlatformGlobal requires both Firefox and content.XMLHttpRequest", () => {
    class MockXHR {}
    assert.deepEqual(createRulePlatformGlobal("chrome", { content: { XMLHttpRequest: MockXHR } }), {
        firefox: false
    });
    assert.deepEqual(createRulePlatformGlobal("firefox", {}), { firefox: false });
    assert.deepEqual(createRulePlatformGlobal("firefox", { content: {} }), { firefox: false });
    assert.deepEqual(
        createRulePlatformGlobal("firefox", { content: { XMLHttpRequest: MockXHR } }),
        { firefox: true }
    );
});

test("targetMeta encapsulates IMGS_* expandos while keeping DOM nodes as backing store", () => {
    const el = {} as HTMLElement;

    targetMeta.markPopupNode(el);
    assert.equal(targetMeta.isPopupNode(el), true);
    assert.equal(targetMeta.isPopupNode(null), false);

    targetMeta.setAlbumId(el, "album-1");
    targetMeta.setRemainingSources(el, ["https://example.com/a.jpg"]);
    targetMeta.setFallbackZoom(el, "https://example.com/fb.jpg");
    targetMeta.setCaption(el, "hello");
    targetMeta.setFilename(el, "file.jpg");
    targetMeta.setExtensionData(el, { ok: true });
    targetMeta.setCandidates(el, true);
    targetMeta.setHd(el, false);
    targetMeta.setSvg(el, true);

    assert.equal((el as unknown as Record<string, unknown>).IMGS_album, "album-1");
    assert.equal(targetMeta.getAlbumId(el), "album-1");
    assert.equal(targetMeta.getCaption(el), "hello");
    assert.equal(targetMeta.getFilename(el), "file.jpg");
    assert.deepEqual(targetMeta.getExtensionData(el), { ok: true });

    // clearResolvedState keeps album when requested and preserves caption/filename/ext_data
    targetMeta.clearResolvedState(el, true);
    assert.equal(targetMeta.getAlbumId(el), "album-1");
    assert.equal(targetMeta.getCandidates(el), undefined);
    assert.equal(targetMeta.getRemainingSources(el), undefined);
    assert.equal(targetMeta.getFallbackZoom(el), undefined);
    assert.equal(targetMeta.isHd(el), undefined);
    assert.equal(targetMeta.isSvg(el), undefined);
    assert.equal(targetMeta.getCaption(el), "hello");

    targetMeta.clearResolvedState(el, false);
    assert.equal(targetMeta.getAlbumId(el), undefined);
});

test("normalizeLegacyFindTarget maps IMGS_TRG and preserves it for .url rules", () => {
    const { slices, actions, calls } = makeViewer();
    const { host } = createRuleHost(slices as never, actions);
    const origin = { localName: "iframe" } as unknown as HTMLElement;

    const normalized = normalizeLegacyFindTarget({
        href: "https://example.com/next",
        IMGS_TRG: origin,
        IMGS_loop_count: 2
    }) as Record<string, unknown>;

    assert.equal(normalized.href, "https://example.com/next");
    assert.equal(normalized.target, origin);
    assert.equal(normalized.IMGS_TRG, origin);
    assert.equal(normalized.loopCount, 2);

    (host.find as (t: unknown) => unknown)({
        href: "https://example.com/via-host",
        IMGS_TRG: origin
    });
    assert.equal(calls.length, 1);
    const passed = (calls[0] as unknown[])[1] as Record<string, unknown>;
    assert.equal(passed.target, origin);
    assert.equal(passed.IMGS_TRG, origin);
});

test("createRuleConfigView exposes live hz flags and legacy sieve entries", () => {
    const config = {
        hz: { hiRes: true, capWH: false, capText: true },
        tls: {},
        sieve: [
            { id: 0, off: 0, img: /^example\.com\/(.+)/ },
            { id: 1, off: 1, img: /^disabled\.example\/(.+)/ }
        ]
    };
    const view = createRuleConfigView(() => config as never);

    assert.equal(view.hz.hiRes, true);
    assert.equal(view.hz.capWH, false);
    assert.equal(view.hz.capText, true);
    assert.deepEqual(
        view.sieve.filter((i) => i.off !== 1).map((i) => (i.img as RegExp | undefined)?.source),
        ["^example\\.com\\/(.+)"]
    );

    config.hz.hiRes = false;
    assert.equal(view.hz.hiRes, false);
});
