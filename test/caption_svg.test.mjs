import assert from "node:assert/strict";
import test from "node:test";

test("updateCaption falls back to natural dimensions when SVG stack entry is missing", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const app = await import("../src/common/app.mjs");
    app.setCfg({ hz: { capWH: true, capText: false, capFlashCount: 0 } });
    const { createCaptionMethods } = await import("../src/content/caption.mjs");
    const { createMediaCache } = await import("../src/content/cache.mjs");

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
    const PVI = {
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

    const methods = createCaptionMethods(PVI, {}, {});
    assert.doesNotThrow(() => methods.updateCaption());
    assert.equal(sizeEl.textContent, "320×240");
});
