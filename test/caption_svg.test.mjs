import assert from "node:assert/strict";
import test from "node:test";

test("updateCaption falls back to natural dimensions when SVG stack entry is missing", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const app = await import("../src/common/app.mjs");
    app.setCfg({ hz: { capWH: true, capText: false, capFlashCount: 0 } });
    const { createCaptionMethods } = await import("../src/content/caption.mjs");
    const { createMediaCache } = await import("../src/content/cache.mjs");
    const { createTimerRegistry } = await import("../src/content/timers.mjs");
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
    const viewer = {
        CAP: cap,
        CNT: cnt,
        IFR: {},
        IMG: { src: "https://example.com/missing.svg" },
        TRG: { IMGS_SVG: true },
        VIDEOJS: {},
        cache: createMediaCache(),
        palette: { wh_fg: "white", wh_fg_hd: "cyan" },
        galleryState: 0,
        popupRotation: () => 0
    };

    const methods = createCaptionMethods(viewer, {}, {}, { cache, timers });
    assert.doesNotThrow(() => methods.updateCaption());
    assert.equal(sizeEl.textContent, "320×240");
});

test("hideCaption, toggleCaptionWrap, and cycleCaptionState handle null and active CAP", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const app = await import("../src/common/app.mjs");
    app.setCfg({ hz: { capWH: true, capText: true, capFlashCount: 0 } });
    const { createCaptionMethods } = await import("../src/content/caption.mjs");
    const { createMediaCache } = await import("../src/content/cache.mjs");
    const { createTimerRegistry } = await import("../src/content/timers.mjs");
    const deps = { cache: createMediaCache(), timers: createTimerRegistry() };

    const nullPVI = { CAP: null, CAP_TIME: null };
    const nullMethods = createCaptionMethods(nullPVI, {}, {}, deps);
    assert.doesNotThrow(() => nullMethods.hideCaption({ resetBadge: true, resetTime: true }));
    assert.doesNotThrow(() => nullMethods.toggleCaptionWrap());
    assert.equal(nullMethods.cycleCaptionState(), false);

    let updated = 0;
    let shown = 0;
    const badge = { style: { display: "inline-block" } };
    const cap = { state: 1, style: { display: "block", whiteSpace: "nowrap" }, children: [badge] };
    const capTime = { style: { display: "inline-block" } };
    const viewer = {
        CAP: cap,
        CAP_TIME: capTime,
        updateCaption: () => {
            updated++;
        },
        show: () => {
            shown++;
        }
    };
    const methods = createCaptionMethods(viewer, {}, {}, deps);
    viewer.hideCaption = methods.hideCaption;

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
    assert.equal(updated, 2);
    assert.equal(shown, 2);
});
