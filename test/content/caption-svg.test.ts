import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

test("updateCaption reads natural dimensions for SVG media", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const app = await import("../../src/common/app.ts");
    app.setCfg({ hz: { capWH: true, capText: false, capFlashCount: 0 } } as never);
    const { createCaptionMethods } = await import("../../src/content/ui/caption.ts");
    const { ensureTargetState } = await import("../../src/content/resolver/rule-host.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");
    const cache = createMediaCache();
    const timers = createTimerRegistry();

    const sizeEl = { style: {}, textContent: "" };
    const textEl = { style: {}, textContent: "" };
    const firstEl = { style: { display: "none" } };
    const cap = {
        state: 1,
        style: {},
        firstChild: firstEl,
        children: [firstEl, sizeEl],
        lastChild: textEl
    };
    const cnt = { naturalWidth: 320, naturalHeight: 240, offsetHeight: 240 };
    const target = {} as HTMLElement;
    ensureTargetState(target).isSvg = true;
    const slices = {
        dom: {
            caption: cap,
            media: cnt,
            image: { src: "https://example.com/missing.svg" },
            videojs: {}
        },
        hover: {
            target
        },
        media: {},
        popup: {
            palette: { wh_fg: "white", wh_fg_hd: "cyan" },
            galleryState: 0
        }
    };

    const methods = createCaptionMethods(
        slices as never,
        {} as never,
        {} as never,
        { cache, timers, create: () => {}, popupRotation: () => 0, show: () => {} } as never
    );
    assert.doesNotThrow(() => methods.updateCaption());
    assert.equal(sizeEl.textContent, "320×240");
});

test("hideCaption, toggleCaptionWrap, and cycleCaptionState handle null and active CAP", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const app = await import("../../src/common/app.ts");
    app.setCfg({ hz: { capWH: true, capText: true, capFlashCount: 0 } } as never);
    const { createCaptionMethods } = await import("../../src/content/ui/caption.ts");
    const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
    const { createTimerRegistry } = await import("../../src/content/runtime/timers.ts");
    const nullDeps = {
        cache: createMediaCache(),
        timers: createTimerRegistry(),
        create: () => {},
        popupRotation: () => 0,
        show: () => {}
    };

    const nullSlices = {
        dom: { caption: null, captionTime: null },
        hover: {},
        media: {},
        popup: {}
    };
    const nullMethods = createCaptionMethods(
        nullSlices as never,
        {} as never,
        {} as never,
        nullDeps as never
    );
    assert.doesNotThrow(() => nullMethods.hideCaption({ resetBadge: true, resetTime: true }));
    assert.doesNotThrow(() => nullMethods.toggleCaptionWrap());
    assert.equal(nullMethods.cycleCaptionState(), false);

    let shown = 0;
    const badge = { style: { display: "inline-block" } };
    const cap = { state: 1, style: { display: "block", whiteSpace: "nowrap" }, children: [badge] };
    const capTime = { style: { display: "inline-block" } };
    const slices = {
        dom: { caption: cap, captionTime: capTime },
        hover: {},
        media: {},
        popup: {}
    };
    const deps = {
        ...nullDeps,
        show: () => {
            shown++;
        }
    };
    const methods = createCaptionMethods(slices as never, {} as never, {} as never, deps as never);

    methods.hideCaption({ resetBadge: true, resetTime: true });
    assert.equal(cap.style.display, "none");
    assert.equal(badge.style.display, "none");
    assert.equal(capTime.style.display, "none");

    methods.toggleCaptionWrap();
    assert.equal(cap.style.whiteSpace, "normal");
    methods.toggleCaptionWrap();
    assert.equal(cap.style.whiteSpace, "nowrap");

    assert.equal(methods.cycleCaptionState(), true);
    assert.equal(cap.state, 0);
    assert.equal(methods.cycleCaptionState(), true);
    assert.equal(cap.state, 1);
    assert.equal(shown, 2);
});
