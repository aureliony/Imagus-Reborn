import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
    DEFAULT_EXT_SVG_PLACEHOLDER,
    createExtSvgPlaceholder,
    hasExtensionTags,
    isExtensionUrl,
    normalizeIframeUrl,
    parseExtensionTags,
    resolveExtensionEntry,
    sanitizeInlineStyle,
    sanitizeSafeUrl,
    sanitizeSidebarCss,
    sanitizeSidebarDom,
    splitBannerTextLines
} from "../../src/content/extension/extension-tags.ts";
import { TEST_DOMAINS } from "../helpers/domains.ts";

test("isExtensionUrl and hasExtensionTags detect extension triggers", () => {
    assert.equal(isExtensionUrl("imagus://extension"), true);
    assert.equal(isExtensionUrl("  IMAGUS://EXTENSION  "), true);
    assert.equal(isExtensionUrl("https://example.com"), false);
    assert.equal(isExtensionUrl(null), false);

    assert.equal(hasExtensionTags('<imagus-extension type="sidebar">hi</imagus-extension>'), true);
    assert.equal(hasExtensionTags("plain caption"), false);
});

test("sanitizeSafeUrl upgrades protocol-relative URLs and blocks unsafe schemes", () => {
    assert.equal(sanitizeSafeUrl("https://example.com/a?b=1&c=2"), "https://example.com/a?b=1&c=2");
    assert.equal(sanitizeSafeUrl("http://example.com/v.m3u8"), "http://example.com/v.m3u8");
    assert.equal(
        sanitizeSafeUrl("//www.site-a.example/channel/UC123"),
        `${TEST_DOMAINS.SITE}/channel/UC123`
    );
    assert.equal(sanitizeSafeUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeSafeUrl("vbscript:msgbox(1)"), null);
    assert.equal(sanitizeSafeUrl("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(sanitizeSafeUrl("file:///etc/passwd"), null);
    assert.equal(sanitizeSafeUrl("1234567890"), null); // bare numeric ID
    assert.equal(sanitizeSafeUrl("  \nhttps://example.com/ok\r\n "), "https://example.com/ok");
});

const TEST_IFRAME_REWRITES = [
    {
        hostPattern: "^https?://(?:www\\.)?(?:site-b\\.example|alt-b\\.example)/",
        idPattern: "(?:v=|embed/|short/|alt-b\\.example/)([a-zA-Z0-9_-]{11})",
        startPattern: "[?&]t=([\\d,]+)",
        defaultStart: "0",
        embedTemplate:
            "https://www.site-b.example/embed/{id}?autoplay=1&loop=1&playlist={id}&start={start}",
        redirectVideojs: true
    }
];

test("normalizeIframeUrl applies configured iframe rewrite rules", () => {
    const watch = normalizeIframeUrl(
        "https://www.site-b.example/watch?v=abcDEF12345&t=42",
        TEST_IFRAME_REWRITES
    );
    assert.ok(watch?.startsWith("https://www.site-b.example/embed/abcDEF12345?"));
    assert.ok(watch?.includes("start=42"));

    const shortUrl = normalizeIframeUrl("https://alt-b.example/abcDEF12345", TEST_IFRAME_REWRITES);
    assert.ok(shortUrl?.startsWith("https://www.site-b.example/embed/abcDEF12345?"));
    assert.ok(shortUrl?.includes("start=0"));

    // Without rewrite rules, safe URLs pass through unchanged.
    assert.equal(normalizeIframeUrl(TEST_DOMAINS.PDF_VIEWER_URL), TEST_DOMAINS.PDF_VIEWER_URL);
    assert.equal(normalizeIframeUrl("javascript:alert(1)"), null);
});

test("parseExtensionTags preserves raw unescaped ampersands in url attributes", () => {
    const hlsUrl = TEST_DOMAINS.HLS_URL;
    const parsed = parseExtensionTags(
        `<imagus-extension type="videojs" url="${hlsUrl}"></imagus-extension>Live`
    );
    assert.ok(parsed);
    assert.equal(parsed.videojsUrl, hlsUrl);
    assert.equal(parsed.caption, "Live");
});

test("parseExtensionTags supports multi-tag captions", () => {
    const raw =
        '<imagus-extension type="sidebar"><div class="valuation">4.9</div></imagus-extension>' +
        `<imagus-extension type="videojs" url="${TEST_DOMAINS.VOD_URL}"></imagus-extension>` +
        "Great product";
    const parsed = parseExtensionTags(raw);
    assert.ok(parsed);
    assert.equal(parsed.tags.length, 2);
    assert.equal(parsed.sidebar, '<div class="valuation">4.9</div>');
    assert.equal(parsed.videojsUrl, TEST_DOMAINS.VOD_URL);
    assert.equal(parsed.caption, "Great product");
});

test("parseExtensionTags routes matching videojs URLs to iframe embeds via rewrite rules", () => {
    const parsed = parseExtensionTags(
        '<imagus-extension type="videojs" url="https://www.site-b.example/watch?v=abcDEF12345"></imagus-extension>Title',
        TEST_IFRAME_REWRITES
    );
    assert.ok(parsed);
    assert.equal(parsed.videojsUrl, undefined);
    assert.ok(parsed.iframeUrl?.startsWith("https://www.site-b.example/embed/abcDEF12345?"));
    assert.equal(parsed.caption, "Title");
});

test("parseExtensionTags handles empty type and banner tags", () => {
    const empty = parseExtensionTags('<imagus-extension type=""></imagus-extension>');
    assert.ok(empty);
    assert.deepEqual(empty.tags, [{ type: "" }]);
    assert.equal(empty.caption, "");

    const banner = parseExtensionTags(
        `<imagus-extension type="banner" text="The other 5 images are available<br>in the gallery" url="${TEST_DOMAINS.GALLERY_URL}"></imagus-extension>`
    );
    assert.ok(banner);
    assert.deepEqual(banner.banner, {
        url: TEST_DOMAINS.GALLERY_URL,
        text: "The other 5 images are available<br>in the gallery"
    });
    assert.deepEqual(splitBannerTextLines(banner.banner.text), [
        "The other 5 images are available",
        "in the gallery"
    ]);
});

test("resolveExtensionEntry normalizes videojs, iframe, sidebar, and thumb tuples", () => {
    const vid = resolveExtensionEntry([
        "",
        `<imagus-extension type="videojs" url="${TEST_DOMAINS.CDN}/hls/master.m3u8"></imagus-extension>Clip`,
        `${TEST_DOMAINS.CDN}/thumb.webp`
    ]);
    assert.ok(vid);
    assert.deepEqual(vid.entry, [
        `${TEST_DOMAINS.CDN}/hls/master.m3u8`,
        "Clip",
        `${TEST_DOMAINS.CDN}/thumb.webp`
    ]);

    const iframe = resolveExtensionEntry([
        "",
        `<imagus-extension type="iframe" url="${TEST_DOMAINS.EMBED_DOC_URL}"></imagus-extension>Doc`
    ]);
    assert.ok(iframe);
    assert.equal(iframe.entry[0], DEFAULT_EXT_SVG_PLACEHOLDER);

    const iframe1080 = resolveExtensionEntry(
        ["", '<imagus-extension type="iframe" url="https://example.com/embed"></imagus-extension>'],
        1080
    );
    assert.ok(iframe1080);
    assert.equal(iframe1080.entry[0], createExtSvgPlaceholder(1080));
    assert.equal(
        iframe1080.entry[0],
        'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"></svg>'
    );
    assert.equal(
        createExtSvgPlaceholder(900),
        'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"></svg>'
    );
    assert.equal(
        createExtSvgPlaceholder(1600),
        'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="2560" height="1440"></svg>'
    );
    assert.equal(createExtSvgPlaceholder(500), DEFAULT_EXT_SVG_PLACEHOLDER);
    assert.equal(iframe.entry[1], "Doc");

    const sidebarItem = resolveExtensionEntry([
        [`${TEST_DOMAINS.CDN}/hi.jpg`, `${TEST_DOMAINS.CDN}/lo.jpg`],
        '<imagus-extension type="sidebar"><h1>Game</h1></imagus-extension>'
    ]);
    assert.ok(sidebarItem);
    assert.deepEqual(sidebarItem.entry[0], [
        `${TEST_DOMAINS.CDN}/hi.jpg`,
        `${TEST_DOMAINS.CDN}/lo.jpg`
    ]);
    assert.equal(sidebarItem.ext?.sidebar, "<h1>Game</h1>");
});

test("isVideoUrl and getVideoMimeType recognize #.m3u8 and #.mpd hash hints", async () => {
    const prevChrome = (globalThis as { chrome?: unknown }).chrome;
    (globalThis as { chrome?: unknown }).chrome = { runtime: {} };
    try {
        const { getVideoMimeType, isVideoUrl } = await import("../../src/content/media/video.ts");
        assert.equal(isVideoUrl("https://cdn.example.com/stream#.m3u8"), true);
        assert.equal(isVideoUrl("https://cdn.example.com/stream#.mpd"), true);
        assert.equal(
            getVideoMimeType("https://cdn.example.com/stream#.m3u8"),
            "application/x-mpegURL"
        );
        assert.equal(
            getVideoMimeType("https://cdn.example.com/stream#.mpd"),
            "application/dash+xml"
        );
    } finally {
        if (prevChrome === undefined) delete (globalThis as { chrome?: unknown }).chrome;
        else (globalThis as { chrome?: unknown }).chrome = prevChrome;
    }
});

test("sanitizeSidebarDom enforces tag/attribute allowlist and scopes styles", () => {
    interface FakeNode {
        nodeType: number;
        localName?: string;
        textContent: string;
        attrs: Record<string, string>;
        childNodes: FakeNode[];
        getAttribute(name: string): string | null;
        setAttribute(name: string, val: string): void;
        appendChild(child: FakeNode): FakeNode;
    }
    const makeEl = (tag: string, attrs: Record<string, string> = {}, children: FakeNode[] = []) => {
        const el: FakeNode = {
            nodeType: 1,
            localName: tag,
            textContent: children.map((c) => c.textContent).join(""),
            attrs: { ...attrs },
            childNodes: [...children],
            getAttribute: (n) => (n in el.attrs ? el.attrs[n] : null),
            setAttribute: (n, v) => {
                el.attrs[n] = v;
            },
            appendChild: (c) => {
                el.childNodes.push(c);
                return c;
            }
        };
        return el;
    };
    const makeText = (text: string): FakeNode => ({
        nodeType: 3,
        textContent: text,
        attrs: {},
        childNodes: [],
        getAttribute: () => null,
        setAttribute: () => {},
        appendChild: (c) => c
    });

    const parsedBody = makeEl("body", {}, [
        makeEl("script", {}, [makeText("alert(1)")]),
        makeEl("iframe", { src: "https://evil.test" }),
        makeEl("style", {}, [makeText("td { color: red; }")]),
        makeEl("a", { href: "javascript:alert(1)", onclick: "alert(2)", class: "bad-link" }, [
            makeText("bad")
        ]),
        makeEl("a", { href: "//www.site-a.example/channel/UC123", onclick: "alert(3)" }, [
            makeText("channel")
        ]),
        makeEl("span", { id: "ds_abc123", style: "color: white; background: url(https://evil)" }, [
            makeText("likes")
        ]),
        makeEl("span", { id: "imagus-popup" }, [makeText("clobber")]),
        makeEl("progress", { max: "100", value: "75", onclick: "x" }),
        makeEl("img", { src: "javascript:x" }),
        makeEl("img", { src: "https://cdn.example.com/a.png", alt: "pic", width: "10" })
    ]);

    const fakeDoc = {
        createTextNode: (t: string) => makeText(t),
        createElement: (tag: string) => makeEl(tag),
        createDocumentFragment: () => makeEl("#fragment")
    } as unknown as Document;

    const parsedHead = {
        querySelectorAll: (sel: string) =>
            sel === "style" ? [makeEl("style", {}, [makeText("h1 { color: cyan; }")])] : []
    };
    const fakeParser = {
        parseFromString: () => ({ head: parsedHead, body: parsedBody })
    } as unknown as DOMParser;

    const { fragment, styles } = sanitizeSidebarDom("", fakeDoc, fakeParser);
    const out = (fragment as unknown as FakeNode).childNodes;

    assert.deepEqual(styles, [
        "#imagus-extension h1 { color: cyan; }",
        "#imagus-extension td { color: red; }"
    ]);
    // script, iframe, style, and javascript: img are dropped
    assert.deepEqual(
        out.map((n) => n.localName),
        ["a", "a", "span", "span", "progress", "img"]
    );
    // bad <a> loses href & onclick
    assert.equal(out[0].attrs.href, undefined);
    assert.equal(out[0].attrs.onclick, undefined);
    assert.equal(out[0].attrs.class, "bad-link");
    // good <a> upgrades // to https:// and adds target/rel
    assert.equal(out[1].attrs.href, `${TEST_DOMAINS.SITE}/channel/UC123`);
    assert.equal(out[1].attrs.target, "_blank");
    assert.equal(out[1].attrs.rel, "noopener noreferrer");
    assert.equal(out[1].attrs.onclick, undefined);
    // ds_* id preserved, unsafe style dropped
    assert.equal(out[2].attrs.id, "ds_abc123");
    assert.equal(out[2].attrs.style, "color: white");
    // non-ds_* id dropped
    assert.equal(out[3].attrs.id, undefined);
    // progress keeps numeric max/value only
    assert.deepEqual(out[4].attrs, { max: "100", value: "75" });
    // safe img keeps safe attrs and sets loading=lazy
    assert.deepEqual(out[5].attrs, {
        src: "https://cdn.example.com/a.png",
        loading: "lazy",
        alt: "pic",
        width: "10"
    });
});

test("sanitizeInlineStyle drops unsafe CSS declarations", () => {
    assert.equal(
        sanitizeInlineStyle(
            "color: silver; background: url(https://evil.test/x); position: fixed; z-index: 9999; font-size: 12px"
        ),
        "color: silver; font-size: 12px"
    );
});

test("sanitizeSidebarCss scopes bare selectors, preserves nested CSS, and strips unsafe rules", () => {
    const scoped = sanitizeSidebarCss("td { padding: 0 10px 2px 0; }");
    assert.equal(scoped, "#imagus-extension td { padding: 0 10px 2px 0; }");

    const evil = sanitizeSidebarCss(`
        @import url("https://evil.test/a.css");
        #imagus-extension.imagus-sidebar {
            background-image: url(https://evil.test/bg.png) !important;
            color: white;
            h1 { font-size: 16px; behavior: url(evil.htc); }
        }
    `);
    assert.ok(!evil.includes("@import"));
    assert.ok(!evil.includes("url("));
    assert.ok(!evil.includes("behavior"));
    assert.ok(evil.includes("#imagus-extension.imagus-sidebar"));
    assert.ok(evil.includes("color: white;"));
    assert.ok(evil.includes("h1 { font-size: 16px; }"));

    const hardened = sanitizeSidebarCss(`
        @property --x { syntax: "<color>"; inherits: false; initial-value: red; }
        @layer base { td { color: black; } }
        @page { margin: 0; }
        @media (min-width: 0) {
            body { color: lime; position: fixed; z-index: 9999; }
            .card { position: sticky; content: "a{b;c}"; }
        }
    `);
    assert.ok(!hardened.includes("@property"));
    assert.ok(!hardened.includes("@layer"));
    assert.ok(!hardened.includes("@page"));
    assert.ok(!hardened.includes("position:"));
    assert.ok(!hardened.includes("z-index"));
    assert.ok(hardened.includes("#imagus-extension body { color: lime; }"));
    assert.ok(hardened.includes('#imagus-extension .card { content: "a{b;c}"; }'));
});

test("parseExtensionTags handles literal extension tags extracted from Imagus-Sieve-RuBoard", () => {
    const sieveDir = path.resolve("Imagus-Sieve-RuBoard");
    if (!fs.existsSync(sieveDir)) return;
    const match = fs
        .readdirSync(sieveDir)
        .filter((name) => /^Imagus_sieve_.*\.json$/.test(name))
        .sort()[0];
    if (!match) return;
    const data = JSON.parse(fs.readFileSync(path.join(sieveDir, match), "utf8")) as Record<
        string,
        Record<string, unknown>
    >;
    let seen = 0;
    for (const [name, rule] of Object.entries(data)) {
        if (name === "[EXT]") continue;
        const res = typeof rule.res === "string" ? rule.res : "";
        if (!res.includes("<imagus-extension")) continue;
        // Smoke-check every literal <imagus-extension ...> tag syntax matches our parser without throwing.
        const matches =
            res.match(/<imagus-extension\s+type="[^"]*"[^>]*>[\s\S]*?<\/imagus-extension>/gi) ?? [];
        for (const snippet of matches) {
            seen++;
            const parsed = parseExtensionTags(snippet);
            if (/type="(?:sidebar)?"/i.test(snippet)) {
                assert.ok(parsed, `Failed to parse snippet in ${name}: ${snippet.slice(0, 80)}`);
            }
        }
    }
    assert.ok(seen > 0);
});
