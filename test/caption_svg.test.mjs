import assert from "node:assert/strict";
import test from "node:test";

test("updateCaption falls back to natural dimensions when SVG stack entry is missing", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const app = await import("../src/common/app.ts");
    app.setCfg({ hz: { capWH: true, capText: false, capFlashCount: 0 } });
    const { createCaptionMethods } = await import("../src/content/caption.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");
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
    const slices = {
        dom: {
            CAP: cap,
            CNT: cnt,
            IMG: { src: "https://example.com/missing.svg" },
            VIDEOJS: {}
        },
        hover: {
            TRG: { IMGS_SVG: true }
        },
        media: {},
        popup: {
            palette: { wh_fg: "white", wh_fg_hd: "cyan" },
            galleryState: 0
        }
    };

    const methods = createCaptionMethods(
        slices,
        {},
        {},
        { cache, timers, create: () => {}, popupRotation: () => 0, show: () => {} }
    );
    assert.doesNotThrow(() => methods.updateCaption());
    assert.equal(sizeEl.textContent, "320×240");
});

test("hideCaption, toggleCaptionWrap, and cycleCaptionState handle null and active CAP", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const app = await import("../src/common/app.ts");
    app.setCfg({ hz: { capWH: true, capText: true, capFlashCount: 0 } });
    const { createCaptionMethods } = await import("../src/content/caption.ts");
    const { createMediaCache } = await import("../src/content/cache.ts");
    const { createTimerRegistry } = await import("../src/content/timers.ts");
    const nullDeps = {
        cache: createMediaCache(),
        timers: createTimerRegistry(),
        create: () => {},
        popupRotation: () => 0,
        show: () => {}
    };

    const nullSlices = { dom: { CAP: null, CAP_TIME: null }, hover: {}, media: {}, popup: {} };
    const nullMethods = createCaptionMethods(nullSlices, {}, {}, nullDeps);
    assert.doesNotThrow(() => nullMethods.hideCaption({ resetBadge: true, resetTime: true }));
    assert.doesNotThrow(() => nullMethods.toggleCaptionWrap());
    assert.equal(nullMethods.cycleCaptionState(), false);

    let shown = 0;
    const badge = { style: { display: "inline-block" } };
    const cap = { state: 1, style: { display: "block", whiteSpace: "nowrap" }, children: [badge] };
    const capTime = { style: { display: "inline-block" } };
    const slices = {
        dom: { CAP: cap, CAP_TIME: capTime },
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
    const methods = createCaptionMethods(slices, {}, {}, deps);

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
