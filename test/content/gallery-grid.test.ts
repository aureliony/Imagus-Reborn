import assert from "node:assert/strict";
import test from "node:test";
import { testGlobals } from "../helpers/globals.ts";

test("gallery() keeps finite dimensions on very narrow viewports", async () => {
    const prevWindow = testGlobals.window;
    const prevChrome = testGlobals.chrome;
    testGlobals.window = { innerWidth: 100, innerHeight: 1200 };
    testGlobals.chrome = { runtime: {} };

    try {
        const { setCfg } = await import("../../src/common/app.ts");
        setCfg({ hz: { galleryGridSize: 150 } } as never);
        const { createGalleryMethods } = await import("../../src/content/media/gallery.ts");
        const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
        const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
        const cache = createMediaCache();
        cache.setAlbum("a1", [
            1,
            ["https://example.com/1.jpg"],
            ["https://example.com/2.jpg"],
            ["https://example.com/3.jpg"]
        ]);

        const glr: {
            style: Record<string, unknown>;
            childElementCount: number;
            _width?: number;
            _height?: number;
        } = {
            style: {},
            childElementCount: 1
        };
        const slices = {
            dom: {
                gallery: glr,
                popup: { style: { setProperty() {} } }
            },
            hover: {
                target: { IMGS_album: "a1" }
            },
            media: {},
            popup: {}
        };
        const { gallery } = createGalleryMethods(
            slices as never,
            createTestViewerContext({ cache })
        );
        gallery(2);

        assert.ok(Number.isFinite(glr._width) && (glr._width ?? 0) > 0);
        assert.ok(Number.isFinite(glr._height) && (glr._height ?? 0) > 0);
    } finally {
        testGlobals.window = prevWindow;
        testGlobals.chrome = prevChrome;
    }
});

test("gallery() detects video source objects without rendering [object Object]", async () => {
    const prevWindow = testGlobals.window;
    const prevChrome = testGlobals.chrome;
    const prevDocument = testGlobals.document;
    testGlobals.window = { innerWidth: 1280, innerHeight: 720 };
    testGlobals.chrome = { runtime: {} };

    const created: Array<{
        tag: string;
        attrs: Record<string, unknown>;
        children: unknown[];
        setAttribute(k: string, v: unknown): void;
        appendChild(c: unknown): void;
    }> = [];
    testGlobals.document = {
        createElement(tag: string) {
            const el = {
                ownerDocument: testGlobals.document,
                tag: tag.toUpperCase(),
                attrs: {} as Record<string, unknown>,
                children: [] as unknown[],
                setAttribute(k: string, v: unknown) {
                    el.attrs[k] = String(v);
                },
                appendChild(c: unknown) {
                    el.children.push(c);
                }
            };
            created.push(el);
            return el;
        },
        createDocumentFragment() {
            const frag = {
                childNodes: [] as unknown[],
                appendChild(c: unknown) {
                    frag.childNodes.push(c);
                }
            };
            return frag;
        }
    };

    try {
        const { setCfg } = await import("../../src/common/app.ts");
        setCfg({ hz: { galleryGridSize: 150 } } as never);
        const { createGalleryMethods } = await import("../../src/content/media/gallery.ts");
        const { createMediaCache } = await import("../../src/content/runtime/cache.ts");
        const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
        const cache = createMediaCache();
        cache.setAlbum("v1", [
            1,
            [
                [
                    { src: "#https://cdn.example/clip-1080.mp4#mp4", label: "1080p" },
                    { src: "https://cdn.example/clip-480.mp4#mp4", label: "480p" }
                ]
            ]
        ]);

        const glr = {
            ownerDocument: testGlobals.document,
            style: {},
            childElementCount: 0,
            scrollTop: 0,
            textContent: "",
            appendChild() {}
        };
        const slices = {
            dom: {
                gallery: glr,
                popup: { style: { setProperty() {} } }
            },
            hover: {
                target: { IMGS_album: "v1" }
            },
            media: {},
            popup: {}
        };
        const { gallery } = createGalleryMethods(
            slices as never,
            createTestViewerContext({
                cache,
                modules: {
                    resolver: {
                        httpPrepend: (u: string) => (u.startsWith("//") ? "https:" + u : u)
                    }
                }
            })
        );
        gallery(2);

        const div = created.find((el) => el.tag === "DIV");
        const vid = created.find((el) => el.tag === "VIDEO");
        assert.equal(div?.attrs.class, "imagus-vid");
        assert.equal(vid?.attrs.src, "https://cdn.example/clip-1080.mp4#mp4");
    } finally {
        testGlobals.window = prevWindow;
        testGlobals.chrome = prevChrome;
        testGlobals.document = prevDocument;
    }
});
