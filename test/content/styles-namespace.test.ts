import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CSS_CLASSES, DOM_IDS } from "../../src/content/ui/dom-tokens.ts";
import { testGlobals } from "../helpers/globals.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const stylesPath = path.resolve(__dirname, "../../src/content/styles.css");
const defaultsPath = path.resolve(__dirname, "../../src/data/defaults.json");

function extractCssSelectors(rawCss: string): { classes: string[]; ids: string[] } {
    const withoutComments = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectorsOnly = withoutComments.replace(/\{[^{}]*\}/g, "\n");
    const classes = [
        ...new Set([...selectorsOnly.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)].map((m) => m[1]))
    ];
    const ids = [
        ...new Set([...selectorsOnly.matchAll(/#([a-zA-Z_-][a-zA-Z0-9_-]*)/g)].map((m) => m[1]))
    ];
    return { classes, ids };
}

test("styles.css classes and IDs stay in 1:1 sync with dom-tokens.ts and avoid unprefixed classes", () => {
    const { classes, ids } = extractCssSelectors(fs.readFileSync(stylesPath, "utf8"));
    const internalClasses = classes.filter(
        (name) => name !== "video-js" && !name.startsWith("vjs-")
    );
    const unprefixed = internalClasses.filter((name) => !name.startsWith("imagus-"));
    assert.deepEqual(
        unprefixed,
        [],
        `Unexpected unprefixed classes in styles.css: ${unprefixed.join(", ")}`
    );

    const knownClasses = new Set<string>(Object.values(CSS_CLASSES));
    const unknownClasses = internalClasses.filter((name) => !knownClasses.has(name));
    assert.deepEqual(
        unknownClasses,
        [],
        `Classes in styles.css missing from CSS_CLASSES: ${unknownClasses.join(", ")}`
    );

    const knownIds = new Set<string>(Object.values(DOM_IDS));
    const unknownIds = ids.filter((name) => !knownIds.has(name));
    assert.deepEqual(
        unknownIds,
        [],
        `IDs in styles.css missing from DOM_IDS: ${unknownIds.join(", ")}`
    );
});

test("defaults.json customCss selectors match dom-tokens.ts", () => {
    const defaults = JSON.parse(fs.readFileSync(defaultsPath, "utf8")) as {
        hz: { customCss: string };
    };
    const { classes, ids } = extractCssSelectors(defaults.hz.customCss);
    const knownClasses = new Set<string>(Object.values(CSS_CLASSES));
    const knownIds = new Set<string>(Object.values(DOM_IDS));

    assert.deepEqual(
        classes.filter((name) => !knownClasses.has(name)),
        []
    );
    assert.deepEqual(
        ids.filter((name) => !knownIds.has(name)),
        []
    );
});

test("mediaLoader.reset() clears stale inline transition/animation styles and namespaced classes", async () => {
    testGlobals.window ??= testGlobals;
    testGlobals.chrome ??= { runtime: {} };
    const { setCfg } = await import("../../src/common/app.ts");
    setCfg({
        hz: {
            autoplay: false,
            hideControlsDelay: 0,
            mediaLoop: "none",
            mediaVolume: 100,
            waitHide: false,
            debugRules: false,
            history: false
        },
        tls: { opzoom: false },
        sieve: {}
    } as never);

    const { createMediaLoader } = await import("../../src/content/media/media-loader.ts");
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");

    const makeClassList = (initial: string[] = []) => {
        const set = new Set(initial);
        return {
            add: (...cls: string[]) => cls.forEach((c) => set.add(c)),
            remove: (...cls: string[]) => cls.forEach((c) => set.delete(c)),
            toggle: (c: string, force?: boolean) => {
                const next = force ?? !set.has(c);
                if (next) set.add(c);
                else set.delete(c);
                return next;
            },
            contains: (c: string) => set.has(c),
            values: () => [...set]
        };
    };

    const popup = {
        style: {
            transform: "rotate(90deg)",
            transition: "all 0s",
            animation: "none",
            left: "100px",
            top: "200px"
        },
        dataset: { rotate: "90" },
        rotationDeg: 90,
        classList: makeClassList([
            CSS_CLASSES.show,
            CSS_CLASSES.fz,
            CSS_CLASSES.fz1,
            CSS_CLASSES.dragging,
            CSS_CLASSES.video1,
            CSS_CLASSES.album
        ])
    };
    const loaderEl = { classList: makeClassList([CSS_CLASSES.show]) };
    const cursorEl = { classList: makeClassList([CSS_CLASSES.show]) };
    const docElClasses = makeClassList([CSS_CLASSES.fz]);
    const img = { style: {}, removeAttribute() {}, referrerPolicy: "no-referrer" };

    const slices = {
        dom: {
            popup,
            loader: loaderEl,
            cursorIndicator: cursorEl,
            image: img,
            media: img,
            video: null,
            videojs: null
        },
        hover: { target: null, node: null },
        input: { pauseIsDown: 1 },
        media: { player: null, source: "https://media.example/a.jpg", altM2: "x" },
        popup: {
            state: 4,
            iFrame: false,
            anim: {},
            fullZoomMode: "follow",
            isFullZoomDragging: true,
            hideTime: 123,
            fullZoomDefaultSuspended: true,
            loaderMessage: "load"
        }
    };

    const loader = createMediaLoader(
        slices as never,
        {} as never,
        { documentElement: { classList: docElClasses } } as never,
        createTestViewerContext()
    );

    loader.reset();

    assert.equal(popup.style.transition, "");
    assert.equal(popup.style.animation, "");
    assert.equal(popup.style.transform, "");
    assert.deepEqual(popup.classList.values(), []);
    assert.equal(loaderEl.classList.contains(CSS_CLASSES.show), false);
    assert.equal(cursorEl.classList.contains(CSS_CLASSES.show), false);
    assert.equal(docElClasses.contains(CSS_CLASSES.fz), false);
});
