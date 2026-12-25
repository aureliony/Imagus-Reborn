import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const defaults = JSON.parse(
    fs.readFileSync(new URL("../../src/data/defaults.json", import.meta.url), "utf8")
);
const plain = (v) => JSON.parse(JSON.stringify(v));

function makeEvent() {
    const listeners = [];
    return {
        addListener(fn) {
            listeners.push(fn);
        },
        removeListener(fn) {
            const i = listeners.indexOf(fn);
            if (i >= 0) listeners.splice(i, 1);
        },
        hasListener(fn) {
            return listeners.includes(fn);
        },
        listenerCount() {
            return listeners.length;
        },
        fire(...args) {
            return listeners.map((fn) => fn(...args));
        }
    };
}

export async function loadServiceWorker({
    fetchImpl,
    downloadImpl,
    tabsGetImpl,
    consoleImpl,
    storageData = {},
    configureWorldImpl
} = {}) {
    const noop = () => {};
    const onMessage = makeEvent();
    const onUserScriptMessage = makeEvent();
    const onInstalled = makeEvent();
    const onChanged = makeEvent();
    const onDeterminingFilename = makeEvent();
    const onActivated = makeEvent();
    const stored = { ...storageData };

    const chrome = {
        runtime: {
            getManifest: () => ({ name: "Imagus Reborn", version: "test" }),
            getURL: (p) => `chrome-extension://test/${p}`,
            getPlatformInfo: async () => ({ os: "linux" }),
            onMessage,
            onMessageExternal: makeEvent(),
            onUserScriptConnect: makeEvent(),
            onUserScriptMessage,
            onInstalled,
            onStartup: makeEvent(),
            onConnect: makeEvent(),
            onSuspend: makeEvent(),
            sendMessage: async () => ({}),
            openOptionsPage: async () => {}
        },
        storage: {
            local: {
                get: async (keys) => {
                    if (keys == null) return { ...stored };
                    const arr = Array.isArray(keys) ? keys : [keys];
                    const out = {};
                    for (const k of arr) if (k in stored) out[k] = stored[k];
                    return out;
                },
                set: async (items) => Object.assign(stored, items),
                remove: async (keys) => {
                    for (const k of Array.isArray(keys) ? keys : [keys]) delete stored[k];
                }
            },
            session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
            onChanged: makeEvent()
        },
        tabs: {
            onRemoved: makeEvent(),
            onUpdated: makeEvent(),
            onActivated,
            query: async () => [],
            sendMessage: async () => {},
            create: async () => ({}),
            get: tabsGetImpl || (async () => ({ url: "https://example.com" })),
            update: async () => {}
        },
        action: {
            setTitle: noop,
            setBadgeText: noop,
            setBadgeBackgroundColor: noop,
            setBadgeTextColor: noop,
            onClicked: makeEvent()
        },
        contextMenus: { create: async () => {}, remove: async () => {}, onClicked: makeEvent() },
        i18n: { getMessage: (k) => k },
        extension: {},
        userScripts: {
            register: async () => {},
            unregister: async () => {},
            configureWorld: configureWorldImpl || (async () => {})
        },
        alarms: { onAlarm: makeEvent(), get: async () => null, create: async () => {} },
        downloads: {
            onChanged,
            onDeterminingFilename,
            download: downloadImpl || (async () => 101),
            cancel: noop,
            erase: noop
        },
        history: { addUrl: async () => {}, getVisits: async () => [] },
        windows: { create: async () => ({}) }
    };

    const defaultFetch = async () => ({
        ok: true,
        headers: { get: () => "application/json" },
        text: async () => JSON.stringify(defaults),
        json: async () => plain(defaults)
    });

    const context = vm.createContext({
        chrome,
        console: consoleImpl || { info: noop, warn: noop, error: noop, log: noop },
        URL,
        RegExp,
        Date,
        Map,
        Set,
        navigator: { userAgent: "Chrome" },
        setTimeout: () => 0,
        clearTimeout: noop,
        setInterval: () => 0,
        clearInterval: noop,
        fetch: fetchImpl || defaultFetch,
        structuredClone
    });

    const entryPath = fileURLToPath(new URL("../../src/background/service.ts", import.meta.url));
    const serviceSource = fs.readFileSync(entryPath, "utf8");
    const bundle = buildSync({
        stdin: {
            contents: `${serviceSource}
globalThis.__sw = {
    onMessage, updatePrefs, download, sendStatus, toggleTab, cacheSieve,
    get cachedPrefs() { return cachedPrefs; },
    set cachedPrefs(v) { cachedPrefs = v; },
    get cachedSieveRes() { return cachedSieveRes; },
    set cachedSieveRes(v) { cachedSieveRes = v; },
};`,
            resolveDir: path.dirname(entryPath),
            loader: "ts"
        },
        bundle: true,
        write: false,
        format: "iife",
        target: ["es2020"]
    });
    vm.runInContext(bundle.outputFiles[0].text, context, {
        filename: "src/background/service.ts"
    });
    await new Promise((r) => setImmediate(r));
    return {
        sw: context.__sw,
        events: {
            onMessage,
            onUserScriptMessage,
            onInstalled,
            onChanged,
            onDeterminingFilename,
            onActivated
        },
        defaults
    };
}

export async function captureUnhandledRejections(fn) {
    const rejections = [];
    const handler = (err) => rejections.push(err);
    process.on("unhandledRejection", handler);
    try {
        await fn();
        await new Promise((r) => setTimeout(r, 20));
    } finally {
        process.off("unhandledRejection", handler);
    }
    return rejections;
}
