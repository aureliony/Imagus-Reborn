import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import path from "node:path";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { Grants } from "../src/common/grants.mjs";

const defaults = JSON.parse(
    fs.readFileSync(new URL("../src/data/defaults.json", import.meta.url), "utf8")
);
const plain = (value) => JSON.parse(JSON.stringify(value));

test("plain grant rules match host boundaries instead of URL substrings (#164)", () => {
    const blockX = { op: "!", url: "x.com/" };
    assert.equal(Grants.matches("https://x.com/home", blockX), true);
    assert.equal(Grants.matches("https://mobile.x.com/search?q=test", blockX), true);
    assert.equal(Grants.matches("http://x.com", blockX), true);
    assert.equal(Grants.matches("https://yandex.com/images", blockX), false);
    assert.equal(Grants.matches("https://notx.com/", blockX), false);
    assert.equal(Grants.matches("https://x.com.evil.example/", blockX), false);
    assert.equal(Grants.matches("https://example.com/?next=https://x.com/", blockX), false);
});

test("grant rules can include an explicit scheme and path prefix", () => {
    const httpsRule = { op: "!", url: "https://x.com/" };
    assert.equal(Grants.matches("https://x.com/home", httpsRule), true);
    assert.equal(Grants.matches("http://x.com/home", httpsRule), false);

    const pathRule = { op: "!", url: "example.com/private" };
    assert.equal(Grants.matches("https://www.example.com/private", pathRule), true);
    assert.equal(Grants.matches("https://www.example.com/private/photo.jpg", pathRule), true);
    assert.equal(Grants.matches("https://www.example.com/privateer", pathRule), false);
    assert.equal(Grants.matches("https://www.example.com/public/private", pathRule), false);

    const slashPathRule = { op: "!", url: "example.com/private/" };
    assert.equal(Grants.matches("https://example.com/private/a", slashPathRule), true);
    assert.equal(Grants.matches("https://example.com/private", slashPathRule), false);
});

test("wildcards, regex rules, and malformed rules keep working safely", () => {
    assert.equal(Grants.matches("https://anything.example/", { op: "!", url: "*" }), true);
    assert.equal(
        Grants.matches("https://www.example.com/a", {
            op: "!!",
            url: "^https?://www\\.example\\.com/"
        }),
        true
    );
    assert.equal(
        Grants.matches("https://www.example.com/a", { op: "!!", url: /^https?:\/\/other\./i }),
        false
    );
    assert.equal(Grants.matches("not a url", { op: "!", url: "example.com/" }), false);
    assert.equal(Grants.matches("https://example.com/", { op: "!", url: "not a host" }), false);
    assert.equal(Grants.matches("https://example.com/", { op: "!!", url: "(" }), false);
});

test("commented-out grant rules (op ';') are ignored", () => {
    assert.equal(Grants.matches("https://example.com/", { op: ";", url: "*" }), false);
    assert.equal(
        Grants.isBlocked("https://example.com/page", [
            { op: "!", url: "example.com/" },
            { op: ";", url: "*" }
        ]),
        true
    );
});

test("service worker grants block only matching hosts and preserve rule order", async () => {
    const context = await loadServiceWorker();
    context.cachedPrefs = { grants: [{ op: "!", url: "x.com/" }] };
    assert.equal(context.grantsIsBlocked("https://x.com/home"), true);
    assert.equal(context.grantsIsBlocked("https://mobile.x.com/home"), true);
    assert.equal(context.grantsIsBlocked("https://yandex.com/images"), false);

    context.cachedPrefs = {
        grants: [
            { op: "!", url: "*" },
            { op: "~", url: "https://imgur.com/" }
        ]
    };
    assert.equal(context.grantsIsBlocked("https://example.com/"), true);
    assert.equal(context.grantsIsBlocked("https://imgur.com/a/abc"), false);
    assert.equal(context.grantsIsBlocked("https://yandex.com/images"), true);

    context.cachedPrefs = {
        grants: [
            { op: "~", url: "example.com/" },
            { op: "!", url: "example.com/private" }
        ]
    };
    assert.equal(context.grantsIsBlocked("https://example.com/public"), false);
    assert.equal(context.grantsIsBlocked("https://example.com/private/a"), true);

    context.cachedPrefs = {
        grants: [
            { op: "!", url: "https://x.com/" },
            { op: "!!", url: /^https?:\/\/www\.example\.com\/private/i }
        ]
    };
    assert.equal(context.grantsIsBlocked("http://x.com/home"), false);
    assert.equal(context.grantsIsBlocked("https://www.example.com/private/1"), true);
    assert.equal(context.grantsIsBlocked("https://www.example.com/public"), false);
});

async function loadServiceWorker() {
    const noop = () => {};
    const event = { addListener: noop, removeListener: noop, hasListener: () => false };
    const chrome = {
        runtime: {
            getManifest: () => ({ name: "Imagus Reborn", version: "test" }),
            getURL: (path) => `chrome-extension://test/${path}`,
            getPlatformInfo: async () => ({ os: "linux" }),
            onMessage: event,
            onMessageExternal: event,
            onUserScriptConnect: event,
            onUserScriptMessage: event,
            onInstalled: event,
            onStartup: event,
            onConnect: event,
            onSuspend: event,
            sendMessage: async () => ({}),
            openOptionsPage: async () => {}
        },
        storage: {
            local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
            session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
            onChanged: event
        },
        tabs: {
            onRemoved: event,
            onUpdated: event,
            onActivated: event,
            query: async () => [],
            sendMessage: async () => {},
            create: async () => ({}),
            get: async () => ({ url: "https://example.com" }),
            update: async () => {}
        },
        action: {
            setTitle: noop,
            setBadgeText: noop,
            setBadgeBackgroundColor: noop,
            setBadgeTextColor: noop,
            onClicked: event
        },
        contextMenus: { create: async () => {}, remove: async () => {}, onClicked: event },
        i18n: { getMessage: (key) => key },
        extension: {},
        userScripts: {
            register: async () => {},
            unregister: async () => {},
            configureWorld: async () => {}
        },
        alarms: { onAlarm: event, get: async () => null, create: async () => {} },
        downloads: {
            onChanged: event,
            onDeterminingFilename: event,
            download: async () => {},
            cancel: async () => {},
            erase: async () => {}
        },
        history: { addUrl: async () => {}, getVisits: async () => [] },
        windows: { create: async () => ({}) }
    };
    const context = vm.createContext({
        chrome,
        console,
        URL,
        RegExp,
        navigator: { userAgent: "Chrome" },
        setTimeout: () => 0,
        clearTimeout: noop,
        setInterval: () => 0,
        clearInterval: noop,
        fetch: async () => ({
            text: async () => JSON.stringify(defaults),
            json: async () => plain(defaults)
        })
    });
    const entryPath = fileURLToPath(new URL("../src/background/service.mjs", import.meta.url));
    const serviceSource = fs.readFileSync(entryPath, "utf8");
    const bundle = buildSync({
        stdin: {
            contents: `${serviceSource}\nglobalThis.grantsIsBlocked = grantsIsBlocked; Object.defineProperty(globalThis, "cachedPrefs", { get: () => cachedPrefs, set: v => { cachedPrefs = v; } });\n`,
            resolveDir: path.dirname(entryPath),
            loader: "js"
        },
        bundle: true,
        write: false,
        format: "iife",
        target: ["es2020"]
    });
    vm.runInContext(bundle.outputFiles[0].text, context, {
        filename: "src/background/service.mjs"
    });
    await new Promise((resolve) => setImmediate(resolve));
    return context;
}
