import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CSS_CLASSES, DOM_IDS } from "../../src/content/ui/dom-tokens.ts";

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
