import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

test("resolver.find() does not throw when recursing with synthetic { href } target", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };

    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({
        hz: { debugRules: false, history: false },
        sieve: [{ link: /^example\.com\/step1/i, to: "https://example.com/final.jpg" }]
    } as never);

    const { createResolverMethods } = await import("../../src/content/resolver/resolver.ts");
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
    const slices = {
        dom: { helperLink: { href: "" } },
        hover: {
            httpsRe: /^https?:\/\/(?:www\.)?/,
            pageProtocol: "https:",
            resolving: []
        },
        popup: { state: 0, hidePending: false, hideTime: 0 }
    };
    const win = {
        HTMLElement: class {},
        location: { href: "https://other.example/" },
        getComputedStyle: () => ({})
    };
    const doc = { body: {} };
    const { find } = createResolverMethods(
        slices as never,
        win as never,
        doc as never,
        createTestViewerContext()
    );

    assert.doesNotThrow(() => {
        const syntheticTarget = { href: "https://example.com/step1", IMGS_TRG: {} };
        find(syntheticTarget as never, undefined, undefined, undefined, 1);
    });
});

test("resolver.find() matches img rules, picks largest srcset candidate, and extracts captions", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };

    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({
        hz: { debugRules: false, history: false, actTrigger: "shift" },
        sieve: [{ img: /^example\.com\/thumb\/(.+)/i, to: "https://example.com/full/$1" }]
    } as never);

    const { createResolverMethods } = await import("../../src/content/resolver/resolver.ts");
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");

    const captions: unknown[] = [];
    const slices = {
        dom: { helperLink: { href: "" } },
        hover: {
            httpsRe: /^https?:\/\/(?:www\.)?/,
            pageProtocol: "https:",
            resolving: []
        },
        popup: { state: 0, hidePending: false, hideTime: 0 }
    };
    const win = {
        HTMLElement: class {},
        location: { href: "https://other.example/" },
        getComputedStyle: () => ({})
    };
    const doc = { body: {}, baseURI: "https://example.com/" };
    const { find } = createResolverMethods(
        slices as never,
        win as never,
        doc as never,
        createTestViewerContext({
            modules: {
                mediaLoader: {
                    isEnlargeable: (_el: unknown, candidate?: unknown) =>
                        Boolean(
                            candidate &&
                            ((candidate as { naturalWidth?: number }).naturalWidth ?? 0) >= 800
                        )
                },
                caption: {
                    prepareCaption: (_trg: unknown, text: unknown) => captions.push(text)
                }
            }
        })
    );

    // Image rule match + title caption extraction
    const imgTarget: Record<string, unknown> = {
        nodeType: 1,
        localName: "img",
        src: "https://example.com/thumb/cat.jpg",
        currentSrc: "https://example.com/thumb/cat.jpg",
        alt: "Cat alt",
        title: "Cat title",
        naturalWidth: 100,
        naturalHeight: 100,
        style: {},
        hasAttribute: (name: string) => name === "src",
        getAttribute: (name: string) =>
            name === "src" ? "https://example.com/thumb/cat.jpg" : null,
        parentNode: null,
        clientWidth: 100,
        clientHeight: 100
    };
    const matched = find(imgTarget as never);
    assert.equal(matched, "https://example.com/full/cat.jpg");
    assert.equal(imgTarget.IMGS_caption, "Cat title");
    assert.deepEqual(captions, ["Cat title"]);

    // Fallback srcset picks largest candidate + alt caption
    captions.length = 0;
    const srcsetTarget: Record<string, unknown> = {
        nodeType: 1,
        localName: "img",
        src: "https://cdn.example.com/small.jpg",
        currentSrc: "https://cdn.example.com/small.jpg",
        alt: "Mountain",
        title: "",
        naturalWidth: 200,
        naturalHeight: 100,
        style: {},
        hasAttribute: (name: string) => name === "src" || name === "srcset",
        getAttribute: (name: string) =>
            name === "src"
                ? "https://cdn.example.com/small.jpg"
                : name === "srcset"
                  ? "https://cdn.example.com/med.jpg 400w, https://cdn.example.com/big.jpg 1200w"
                  : null,
        parentNode: null,
        clientWidth: 200,
        clientHeight: 100
    };
    const fallback = find(srcsetTarget as never);
    assert.equal(fallback, "https://cdn.example.com/big.jpg");
    assert.equal(srcsetTarget.IMGS_caption, "Mountain");
    assert.deepEqual(captions, ["Mountain"]);
});

test("resolver.find() does not persist stale href expando on non-anchor overlays or corrupt hover.target media", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };

    class FakeHTMLElement {
        nodeType = 1;
        localName: string;
        href?: string;
        src?: string;
        style = { backgroundImage: "" };
        childElementCount = 0;
        parentNode: FakeHTMLElement | null = null;
        constructor(localName: string, href?: string, src?: string) {
            this.localName = localName;
            if (href !== undefined) this.href = href;
            if (src !== undefined) this.src = src;
        }
        hasAttribute(name: string) {
            return name === "src" ? this.src !== undefined : false;
        }
        getAttribute(name: string) {
            return name === "src" ? (this.src ?? null) : null;
        }
        getBoundingClientRect() {
            return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
        }
    }

    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({
        hz: { debugRules: false, history: false },
        sieve: [{ link: /^feed\.example\/post\/(\w+)/i, to: "https://cdn.example/$1.jpg" }]
    } as never);

    const { createResolverMethods } = await import("../../src/content/resolver/resolver.ts");
    const { getNodeMeta } = await import("../../src/content/resolver/rule-host.ts");
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");

    let elsAtPoint: FakeHTMLElement[] = [];
    const slices = {
        dom: { helperLink: new FakeHTMLElement("a", "") },
        hover: {
            target: null as FakeHTMLElement | null,
            httpsRe: /^https?:\/\/(?:www\.)?/,
            pageProtocol: "https:",
            resolving: []
        },
        popup: { state: 0, hidePending: false, hideTime: 0 }
    };
    const win = {
        HTMLElement: FakeHTMLElement,
        location: { href: "https://feed.example/" },
        getComputedStyle: () => ({})
    };
    const doc = { body: new FakeHTMLElement("body"), baseURI: "https://feed.example/" };
    const { find } = createResolverMethods(
        slices as never,
        win as never,
        doc as never,
        createTestViewerContext({
            getElementsFromPoint: () => elsAtPoint as never
        })
    );

    // Build non-anchor overlay with 4 non-anchor parents so find() falls back to trg
    const overlay = new FakeHTMLElement("div");
    let cur = overlay;
    for (let i = 0; i < 4; i++) {
        const parent = new FakeHTMLElement("div");
        cur.parentNode = parent;
        cur = parent;
    }

    const linkA = new FakeHTMLElement("a", "https://feed.example/post/alpha");
    const linkB = new FakeHTMLElement("a", "https://feed.example/post/beta");

    slices.hover.target = overlay;
    elsAtPoint = [linkA];
    assert.equal(find(overlay as never, 10, 10), "https://cdn.example/alpha.jpg");
    assert.equal(overlay.href, undefined);

    elsAtPoint = [linkB];
    assert.equal(find(overlay as never, 50, 50), "https://cdn.example/beta.jpg");
    assert.equal(overlay.href, undefined);

    // Resolving postA while hover.target is postB must attach mediaElement to postA, not postB
    const postA = new FakeHTMLElement("a", "https://feed.example/post/alpha");
    const postB = new FakeHTMLElement("a", "https://feed.example/post/beta");
    const imgA = new FakeHTMLElement("img", undefined, "https://cdn.example/alpha.jpg");
    slices.hover.target = postB;
    elsAtPoint = [imgA];
    find(postA as never, 10, 10);
    assert.equal(getNodeMeta(postA as unknown as HTMLElement)?.mediaElement, imgA);
    assert.equal(getNodeMeta(postB as unknown as HTMLElement)?.mediaElement, undefined);
    assert.equal("IMGS_MEDIA" in postA, false);
});

test("resolver.find() ignores non-string SVGAnimatedString href on SVG elements", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };

    class FakeHTMLElement {
        nodeType = 1;
        localName: string;
        href?: unknown;
        src?: string;
        style = { backgroundImage: "" };
        childElementCount = 0;
        parentNode: FakeHTMLElement | FakeSVGElement | null = null;
        constructor(localName: string, href?: unknown, src?: string) {
            this.localName = localName;
            if (href !== undefined) this.href = href;
            if (src !== undefined) this.src = src;
        }
        hasAttribute(name: string) {
            return name === "src" ? this.src !== undefined : false;
        }
        getAttribute(name: string) {
            return name === "src" ? (this.src ?? null) : null;
        }
        getBoundingClientRect() {
            return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
        }
    }

    class FakeSVGElement {
        nodeType = 1;
        localName: string;
        href: { baseVal: string; animVal: string };
        style = { backgroundImage: "" };
        parentNode: FakeHTMLElement | FakeSVGElement | null = null;
        constructor(localName: string, baseVal = "") {
            this.localName = localName;
            this.href = { baseVal, animVal: baseVal };
        }
        getAttributeNS() {
            return null;
        }
        getBoundingClientRect() {
            return { left: 0, top: 0, right: 24, bottom: 24, width: 24, height: 24 };
        }
    }

    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({
        hz: { debugRules: false, history: false },
        sieve: [{ link: /^feed\.example\/post\/(\w+)/i, to: "https://cdn.example/$1.jpg" }]
    } as never);

    const { createResolverMethods } = await import("../../src/content/resolver/resolver.ts");
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");

    let elsAtPoint: Array<FakeHTMLElement | FakeSVGElement> = [];
    const slices = {
        dom: { helperLink: new FakeHTMLElement("a", "") },
        hover: {
            target: null as FakeHTMLElement | FakeSVGElement | null,
            httpsRe: /^https?:\/\/(?:www\.)?/,
            pageProtocol: "https:",
            resolving: []
        },
        popup: { state: 0, hidePending: false, hideTime: 0 }
    };
    const win = {
        HTMLElement: FakeHTMLElement,
        location: { href: "https://feed.example/" },
        getComputedStyle: () => ({})
    };
    const doc = { body: new FakeHTMLElement("body"), baseURI: "https://feed.example/" };
    const { find } = createResolverMethods(
        slices as never,
        win as never,
        doc as never,
        createTestViewerContext({
            getElementsFromPoint: () => elsAtPoint as never
        })
    );

    // 1. HTML target with an SVG <use> (SVGAnimatedString href) stacked above a link at (x, y)
    const container = new FakeHTMLElement("div");
    let cur = container;
    for (let i = 0; i < 4; i++) {
        const parent = new FakeHTMLElement("div");
        cur.parentNode = parent;
        cur = parent;
    }
    const svgUse = new FakeSVGElement("use", "#icon-spec");
    const underlyingLink = new FakeHTMLElement("a", "https://feed.example/post/gamma");
    elsAtPoint = [svgUse, underlyingLink];
    assert.equal(find(container as never, 12, 12), "https://cdn.example/gamma.jpg");

    // 2. SVG <use> target with SVGAnimatedString href and no xlink:href must not throw
    let svgCur: FakeSVGElement | FakeHTMLElement = svgUse;
    for (let i = 0; i < 4; i++) {
        const parent = new FakeHTMLElement("div");
        svgCur.parentNode = parent;
        svgCur = parent;
    }
    elsAtPoint = [svgUse];
    assert.equal(find(svgUse as never, 12, 12), false);
});
