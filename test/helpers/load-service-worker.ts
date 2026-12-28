import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const defaults = JSON.parse(
    fs.readFileSync(new URL("../../src/data/defaults.json", import.meta.url), "utf8")
) as Record<string, unknown>;
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

export interface FakeEvent {
    addListener(fn: (...args: unknown[]) => unknown): void;
    removeListener(fn: (...args: unknown[]) => unknown): void;
    hasListener(fn: (...args: unknown[]) => unknown): boolean;
    listenerCount(): number;
    fire(...args: unknown[]): unknown[];
}

function makeEvent(): FakeEvent {
    const listeners: Array<(...args: unknown[]) => unknown> = [];
    return {
        addListener(fn) {
            listeners.push(fn);
        },
        removeListener(fn) {
            const index = listeners.indexOf(fn);
            if (index >= 0) listeners.splice(index, 1);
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

export interface LoadServiceWorkerOptions {
    fetchImpl?: (url: string, init?: unknown) => Promise<unknown>;
    tabsSendMessageImpl?: (...args: unknown[]) => Promise<unknown>;
    tabsGetImpl?: (tabId: number) => Promise<unknown>;
    actionSetBadgeTextImpl?: (details: Record<string, unknown>) => Promise<unknown>;
    actionSetBadgeBackgroundColorImpl?: (details: Record<string, unknown>) => Promise<unknown>;
    actionSetBadgeTextColorImpl?: (details: Record<string, unknown>) => Promise<unknown>;
    historyAddUrlImpl?: (details: Record<string, unknown>) => Promise<unknown>;
    consoleImpl?: Partial<Console>;
    storageData?: Record<string, unknown>;
    configureWorldImpl?: (options: unknown) => Promise<void>;
    declarativeNetRequest?: {
        getEnabledRulesets: () => Promise<string[]>;
        updateEnabledRulesets: (options: {
            enableRulesetIds?: string[];
            disableRulesetIds?: string[];
        }) => Promise<void>;
    };
    waitForInit?: boolean;
}

export interface LoadedServiceWorker {
    sw: {
        onMessage(
            msg: Record<string, unknown>,
            sender: Record<string, unknown>,
            sendResponse: (response?: unknown) => void
        ): boolean | undefined;
        updatePrefs(prefs?: Record<string, unknown>, cb?: () => void, override?: boolean): unknown;
        download(
            url: string,
            filename?: string,
            tabId?: number,
            incognito?: boolean,
            headers?: unknown,
            cb?: (res?: unknown) => void
        ): unknown;
        onUserScriptMessage(
            msg: unknown,
            sender?: unknown,
            sendResponse?: (res?: unknown) => void
        ): boolean | undefined;
        toggleTab(tab: Record<string, unknown>): void;
        cacheSieve(newSieve: unknown): unknown;
        grantsIsBlocked(url: string): boolean;
        cachedPrefs: Record<string, unknown>;
        cachedSieveRes: unknown[];
        [key: string]: unknown;
    };
    events: {
        onMessage: FakeEvent;
        onUserScriptMessage: FakeEvent;
        onInstalled: FakeEvent;
        onStartup: FakeEvent;
        storageOnChanged: FakeEvent;
        onChanged: FakeEvent;
        onDeterminingFilename: FakeEvent;
        onUpdated: FakeEvent;
        onActivated: FakeEvent;
    };
    defaults: Record<string, unknown>;
}

export async function loadServiceWorker({
    fetchImpl,
    tabsSendMessageImpl,
    tabsGetImpl,
    actionSetBadgeTextImpl,
    actionSetBadgeBackgroundColorImpl,
    actionSetBadgeTextColorImpl,
    historyAddUrlImpl,
    consoleImpl,
    storageData = {},
    configureWorldImpl,
    declarativeNetRequest,
    waitForInit = true
}: LoadServiceWorkerOptions = {}): Promise<LoadedServiceWorker> {
    const noop = () => {};
    const onMessage = makeEvent();
    const onUserScriptMessage = makeEvent();
    const onInstalled = makeEvent();
    const onStartup = makeEvent();
    const storageOnChanged = makeEvent();
    const onChanged = makeEvent();
    const onDeterminingFilename = makeEvent();
    const onUpdated = makeEvent();
    const onActivated = makeEvent();
    const stored: Record<string, unknown> = { ...storageData };

    const chrome = {
        runtime: {
            getManifest: () => ({ name: "Imagus Reborn", version: "test" }),
            getURL: (relPath: string) => `chrome-extension://test/${relPath}`,
            getPlatformInfo: async () => ({ os: "linux" }),
            onMessage,
            onMessageExternal: makeEvent(),
            onUserScriptConnect: makeEvent(),
            onUserScriptMessage,
            onInstalled,
            onStartup,
            onConnect: makeEvent(),
            onSuspend: makeEvent(),
            sendMessage: async () => ({}),
            openOptionsPage: async () => {}
        },
        storage: {
            local: {
                get: async (keys: string | string[] | null | undefined) => {
                    if (keys == null) return { ...stored };
                    const arr = Array.isArray(keys) ? keys : [keys];
                    const out: Record<string, unknown> = {};
                    for (const key of arr) if (key in stored) out[key] = stored[key];
                    return out;
                },
                set: async (items: Record<string, unknown>) => Object.assign(stored, items),
                remove: async (keys: string | string[]) => {
                    for (const key of Array.isArray(keys) ? keys : [keys]) delete stored[key];
                }
            },
            session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
            onChanged: storageOnChanged
        },
        tabs: {
            onRemoved: makeEvent(),
            onUpdated,
            onActivated,
            query: async () => [],
            sendMessage: tabsSendMessageImpl || (async () => {}),
            create: async () => ({}),
            get: tabsGetImpl || (async () => ({ url: "https://example.com" })),
            update: async () => {}
        },
        action: {
            setTitle: noop,
            setBadgeText: actionSetBadgeTextImpl || noop,
            setBadgeBackgroundColor: actionSetBadgeBackgroundColorImpl || noop,
            setBadgeTextColor: actionSetBadgeTextColorImpl || noop,
            onClicked: makeEvent()
        },
        contextMenus: { create: async () => {}, remove: async () => {}, onClicked: makeEvent() },
        i18n: { getMessage: (key: string) => key },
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
            download: async () => 101,
            cancel: noop,
            erase: noop
        },
        history: { addUrl: historyAddUrlImpl || (async () => {}), getVisits: async () => [] },
        windows: { create: async () => ({}) },
        ...(declarativeNetRequest ? { declarativeNetRequest } : {})
    };

    const defaultFetch = async (url: string) => {
        if (url.endsWith("/data/sieve-async.json")) {
            return {
                ok: true,
                headers: { get: () => "application/json" },
                text: async () => "{}",
                json: async () => ({})
            };
        }
        return {
            ok: true,
            headers: { get: () => "application/json" },
            text: async () => JSON.stringify(defaults),
            json: async () => plain(defaults)
        };
    };

    const context = vm.createContext({
        chrome,
        console: consoleImpl || { info: noop, warn: noop, error: noop, log: noop },
        URL,
        RegExp,
        Date,
        Map,
        Set,
        AbortController,
        AbortSignal,
        TextDecoder,
        TextEncoder,
        crypto: globalThis.crypto,
        atob,
        navigator: { userAgent: "Chrome" },
        setTimeout: () => 0,
        clearTimeout: noop,
        setInterval: () => 0,
        clearInterval: noop,
        fetch: fetchImpl || defaultFetch,
        structuredClone
    });

    const bgDir = fileURLToPath(new URL("../../src/background", import.meta.url));
    const bundle = buildSync({
        stdin: {
            contents: `import { createServiceWorker } from "./service-app.ts";
globalThis.__sw = createServiceWorker();`,
            resolveDir: bgDir,
            loader: "ts"
        },
        bundle: true,
        write: false,
        format: "iife",
        target: ["es2020"]
    });
    vm.runInContext(bundle.outputFiles[0].text, context, {
        filename: "src/background/service-app.ts"
    });
    if (waitForInit) {
        await new Promise((resolve) => setImmediate(resolve));
    }
    return {
        sw: context.__sw as LoadedServiceWorker["sw"],
        events: {
            onMessage,
            onUserScriptMessage,
            onInstalled,
            onStartup,
            storageOnChanged,
            onChanged,
            onDeterminingFilename,
            onUpdated,
            onActivated
        },
        defaults
    };
}

export async function captureUnhandledRejections(fn: () => Promise<unknown>): Promise<unknown[]> {
    const rejections: unknown[] = [];
    const handler = (err: unknown) => rejections.push(err);
    process.on("unhandledRejection", handler);
    try {
        await fn();
        await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
        process.off("unhandledRejection", handler);
    }
    return rejections;
}
