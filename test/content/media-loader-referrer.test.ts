import assert from "node:assert/strict";
import test from "node:test";
import { TEST_DOMAINS } from "../helpers/domains.ts";
import { testGlobals } from "../helpers/globals.ts";

interface MockImage {
    style: Record<string, string>;
    classList: {
        add(): void;
        remove(): void;
        toggle(): void;
        contains(): boolean;
    };
    dataset: Record<string, string>;
    src: string;
    referrerPolicy: string;
    naturalWidth: number;
    loaded?: boolean;
    filename?: string;
    removeAttribute(attr: string): void;
}

async function setupMediaLoader(pageHref: string = `${TEST_DOMAINS.SITE}/search`) {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({
        app: { name: "Imagus Reborn" },
        hz: {
            autoplay: false,
            hideControlsDelay: 0,
            mediaLoop: "none",
            mediaVolume: 100,
            waitHide: false,
            debugRules: false,
            history: false,
            preload: 0,
            hiRes: true
        },
        tls: { opzoom: false },
        sieve: {}
    } as never);

    const { createMediaLoader } = await import("../../src/content/media/media-loader.ts");
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");

    const shown: unknown[] = [];
    const intervalCalls: string[] = [];
    const activeIntervals = new Set<string>();
    const pendingTimeouts = new Map<string, { fn: () => void; delay?: number }>();
    const prewarmedUrls: string[] = [];
    const noop = () => {};
    const classList = { add: noop, remove: noop, toggle: noop, contains: () => false };
    const mkEl = () => ({
        style: {} as Record<string, string>,
        classList,
        dataset: {},
        removeAttribute: noop
    });

    const img: MockImage = {
        ...mkEl(),
        src: "",
        referrerPolicy: "",
        naturalWidth: 0,
        removeAttribute(attr: string) {
            if (attr === "src") this.src = "";
        }
    };

    const trg = { localName: "a" };
    const slices = {
        dom: {
            popup: mkEl(),
            media: img,
            image: img,
            video: mkEl(),
            videojs: null as unknown,
            loader: mkEl(),
            cursorIndicator: mkEl(),
            preview: mkEl(),
            postview: mkEl()
        },
        hover: {
            target: trg as unknown,
            node: null as unknown,
            isSvg: undefined as boolean | undefined,
            hdToggleSources: undefined as unknown,
            isHd: undefined as boolean | undefined
        },
        input: {},
        media: {
            player: null as unknown,
            videojsSrc: undefined as string | undefined
        },
        popup: {
            state: 2,
            hidePending: true,
            iFrame: false,
            anim: {}
        }
    };

    class MockPrewarmImage {
        set src(url: string) {
            prewarmedUrls.push(url);
        }
    }

    const pageUrl = new URL(pageHref);
    const loader = createMediaLoader(
        slices as never,
        {
            location: { href: pageUrl.href, origin: pageUrl.origin },
            Image: MockPrewarmImage,
            removeEventListener: noop,
            addEventListener: noop
        } as never,
        {
            documentElement: { classList, addEventListener: noop },
            addEventListener: noop
        } as never,
        createTestViewerContext({
            show: (msg: unknown) => shown.push(msg),
            timers: {
                setTimeout: (name: string, fn: () => void, delay?: number) => {
                    pendingTimeouts.set(name, { fn, delay });
                    return 0;
                },
                setInterval: (name: string) => {
                    intervalCalls.push(name);
                    activeIntervals.add(name);
                    return 0;
                },
                clear: (name: string) => {
                    activeIntervals.delete(name);
                    pendingTimeouts.delete(name);
                },
                clearAll: () => {
                    activeIntervals.clear();
                    pendingTimeouts.clear();
                },
                has: (name: string) => activeIntervals.has(name) || pendingTimeouts.has(name)
            }
        })
    );

    return {
        loader,
        slices,
        img,
        trg,
        shown,
        intervalCalls,
        activeIntervals,
        pendingTimeouts,
        prewarmedUrls
    };
}

test("cross-origin image error retries once with no-referrer before falling back", async () => {
    const { loader, img, trg, shown, intervalCalls } = await setupMediaLoader();
    const { setLegacy } = await import("../../src/content/resolver/rule-host.ts");

    const primaryUrl = `${TEST_DOMAINS.ALT_SITE}/uploads/full.jpg`;
    const fallbackUrl = `${TEST_DOMAINS.CDN}/uploads/thumb.jpg`;
    setLegacy(trg as never, "remaining", [primaryUrl, fallbackUrl]);

    loader.set([primaryUrl, fallbackUrl]);
    assert.equal(img.src, primaryUrl);
    assert.equal(img.referrerPolicy, "");
    shown.length = 0;
    intervalCalls.length = 0;

    // First error retries the same URL with referrerPolicy="no-referrer".
    loader.content_onerror(img, "error");
    assert.equal(img.src, primaryUrl);
    assert.equal(img.referrerPolicy, "no-referrer");
    assert.deepEqual(shown, ["load"]);
    assert.deepEqual(intervalCalls, ["onReady"]);

    // Second error on the same URL advances to the fallback source and resets referrerPolicy.
    loader.content_onerror(img, "error");
    assert.equal(img.src, fallbackUrl);
    assert.equal(img.referrerPolicy, "");
});

test("same-origin image error does not retry with no-referrer", async () => {
    const { loader, img, shown } = await setupMediaLoader(`${TEST_DOMAINS.SITE}/gallery`);
    const sameOriginUrl = `${TEST_DOMAINS.SITE}/images/photo.jpg`;

    loader.set(sameOriginUrl);
    assert.equal(img.src, sameOriginUrl);
    assert.equal(img.referrerPolicy, "");

    shown.length = 0;
    loader.content_onerror(img, "error");
    assert.equal(img.src, "");
    assert.equal(img.referrerPolicy, "");
    assert.deepEqual(shown, ["R_load"]);
});

test("data URL image error does not retry with no-referrer", async () => {
    const { loader, img, shown } = await setupMediaLoader();
    const dataUrl = "data:image/png;base64,iVBORw0KGgo=";

    loader.set(dataUrl);
    shown.length = 0;
    loader.content_onerror(img, "error");
    assert.equal(img.src, "");
    assert.equal(img.referrerPolicy, "");
    assert.deepEqual(shown, ["R_load"]);
});

test("reset() clears referrerPolicy and allows retrying the same URL again", async () => {
    const { loader, slices, img, shown } = await setupMediaLoader();
    const url = `${TEST_DOMAINS.ALT_SITE}/uploads/photo.jpg`;

    loader.set(url);
    loader.content_onerror(img, "error");
    assert.equal(img.referrerPolicy, "no-referrer");

    loader.reset();
    assert.equal(img.referrerPolicy, "");
    assert.equal(img.src, "");

    slices.popup.hidePending = true;
    loader.set(url);
    shown.length = 0;
    loader.content_onerror(img, "error");
    assert.equal(img.src, url);
    assert.equal(img.referrerPolicy, "no-referrer");
    assert.deepEqual(shown, ["load"]);
});

test("video player error does not trigger image no-referrer retry", async () => {
    const { loader, slices, img, shown } = await setupMediaLoader();
    const videoUrl = `${TEST_DOMAINS.ALT_SITE_VIDEO}/clip.mp4`;
    const player = {
        src: () => videoUrl,
        pause() {},
        poster() {}
    };
    slices.dom.media = slices.dom.videojs = {} as never;
    slices.media.player = player;
    slices.media.videojsSrc = videoUrl;

    shown.length = 0;
    loader.content_onerror(player, "error");
    assert.equal(img.referrerPolicy, "");
    assert.deepEqual(shown, []);
});

test("same-site subdomain CDN skips no-referrer retry and falls back immediately", async () => {
    const { loader, img } = await setupMediaLoader(`${TEST_DOMAINS.SITE}/anime/1`);
    const primaryUrl = `${TEST_DOMAINS.SITE_API}/images/characters/1l.webp`;
    const fallbackUrl = `${TEST_DOMAINS.SITE_API}/images/characters/1.webp`;

    loader.set([primaryUrl, fallbackUrl]);
    assert.equal(img.src, primaryUrl);

    loader.content_onerror(img, "error");
    assert.equal(img.src, fallbackUrl);
    assert.equal(img.referrerPolicy, "");
});

test("multipart TLD distinguishes same-site subdomains from cross-site hosts", async () => {
    const sameSite = await setupMediaLoader(`${TEST_DOMAINS.COUNTRY_SITE_WWW}/page`);
    const sameSitePrimary = `${TEST_DOMAINS.COUNTRY_SITE_SUB}/img-l.webp`;
    const sameSiteFallback = `${TEST_DOMAINS.COUNTRY_SITE_SUB}/img.webp`;
    sameSite.loader.set([sameSitePrimary, sameSiteFallback]);
    sameSite.loader.content_onerror(sameSite.img, "error");
    assert.equal(sameSite.img.src, sameSiteFallback);
    assert.equal(sameSite.img.referrerPolicy, "");

    const crossSite = await setupMediaLoader(`${TEST_DOMAINS.COUNTRY_SITE_WWW}/page`);
    const crossSiteUrl = `${TEST_DOMAINS.COUNTRY_EVIL}/img.webp`;
    crossSite.loader.set(crossSiteUrl);
    crossSite.loader.content_onerror(crossSite.img, "error");
    assert.equal(crossSite.img.src, crossSiteUrl);
    assert.equal(crossSite.img.referrerPolicy, "no-referrer");
});

test("staggered fallback pre-warming fetches next candidate after delay and cancels on load or reset", async () => {
    const { loader, img, pendingTimeouts, prewarmedUrls } = await setupMediaLoader();
    const primaryUrl = `${TEST_DOMAINS.SITE_API}/images/1l.webp`;
    const fallbackUrl = `${TEST_DOMAINS.SITE_API}/images/1.webp`;

    loader.set([primaryUrl, fallbackUrl]);
    assert.equal(prewarmedUrls.length, 0);
    const timer = pendingTimeouts.get("fallbackPrewarm");
    assert.ok(timer);
    assert.equal(timer.delay, 150);

    // Firing the stagger timer while primary is still pending pre-warms the fallback.
    timer.fn();
    assert.deepEqual(prewarmedUrls, [fallbackUrl]);

    // When primary loads before the stagger completes, pre-warming is cancelled.
    prewarmedUrls.length = 0;
    const fastPrimary = `${TEST_DOMAINS.SITE_API}/images/2l.webp`;
    const fastFallback = `${TEST_DOMAINS.SITE_API}/images/2.webp`;
    loader.set([fastPrimary, fastFallback]);
    assert.ok(pendingTimeouts.has("fallbackPrewarm"));
    img.naturalWidth = 225;
    loader.content_onload.call(img as unknown as HTMLImageElement);
    assert.equal(pendingTimeouts.has("fallbackPrewarm"), false);
    assert.deepEqual(prewarmedUrls, []);
});

test("content_onload immediately triggers content_onready when onReady interval is pending", async () => {
    const { loader, img, shown, activeIntervals } = await setupMediaLoader();
    const url = `${TEST_DOMAINS.SITE_API}/images/ready.webp`;

    loader.set(url);
    assert.equal(activeIntervals.has("onReady"), true);
    shown.length = 0;

    img.naturalWidth = 225;
    loader.content_onload.call(img as unknown as HTMLImageElement);
    assert.equal(activeIntervals.has("onReady"), false);
    assert.deepEqual(shown, [true]);
});
