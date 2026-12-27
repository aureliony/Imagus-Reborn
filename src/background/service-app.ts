"use strict";

import { platform } from "../common/app.ts";
import * as Keybindings from "../common/keybindings.ts";
import type { BackgroundRequest, HelloContentMessage, TabPushMessage } from "../types/messages.ts";
import { transformToAsync } from "./async_transform.ts";
import { createGrantsManager, normalizeStoredGrants } from "./grants-manager.ts";
import { handleResolve } from "./resolve.ts";
import { cacheSieve, updateSieve } from "./sieve-store.ts";
import { cfg, createRuntimeState, errMsg } from "./storage.ts";
import type { ServicePrefs } from "./storage.ts";
import { createUserScriptRegistrar } from "./user-scripts.ts";

export function createServiceWorker() {
    const manifest = chrome.runtime.getManifest();
    const state = createRuntimeState();
    let prefsReadyDone = false;
    let prefsReady: Promise<void> = Promise.resolve();
    let asyncRequestReady: Promise<void> = Promise.resolve();
    let updatePrefsQueue: Promise<void> = Promise.resolve();
    const userScriptPorts = new Map<string, chrome.runtime.Port>();

    function onPortConnect(port: chrome.runtime.Port) {
        if (port.name !== "imagus") return;
        const tabId = port.sender?.tab?.id;
        const frameId = port.sender?.frameId ?? 0;
        if (!tabId) return;

        const key = `${tabId}:${frameId}`;
        userScriptPorts.set(key, port);

        port.onDisconnect.addListener(() => {
            if (userScriptPorts.get(key) === port) {
                userScriptPorts.delete(key);
            }
        });
    }

    chrome.runtime.onUserScriptConnect?.addListener(onPortConnect);

    chrome.tabs.onRemoved?.addListener((tabId) => {
        for (const key of userScriptPorts.keys()) {
            if (key.startsWith(`${tabId}:`)) {
                userScriptPorts.delete(key);
            }
        }
    });

    function sendTabMessage(
        tabId: number,
        message: TabPushMessage,
        options?: chrome.tabs.MessageSendOptions
    ) {
        if (platform === "firefox" || userScriptPorts.size) {
            const postToPort = (key: string, port: chrome.runtime.Port | undefined) => {
                try {
                    port?.postMessage(message);
                } catch {
                    userScriptPorts.delete(key);
                }
            };
            if (typeof options?.frameId === "number") {
                const key = `${tabId}:${options.frameId}`;
                postToPort(key, userScriptPorts.get(key));
            } else {
                for (const [key, port] of userScriptPorts.entries()) {
                    if (key.startsWith(`${tabId}:`)) postToPort(key, port);
                }
            }
        } else {
            chrome.tabs.sendMessage(tabId, message, options)?.catch?.(() => {});
        }
    }

    const ALLOWED_GET_FILES = new Set(["lib/videojs_mod.js"]);

    function isExtensionPageSender(sender: chrome.runtime.MessageSender | null): boolean {
        if (!sender?.url) return false;
        if (chrome.runtime?.id && sender.id !== chrome.runtime.id) return false;
        return sender.url.startsWith(chrome.runtime.getURL(""));
    }

    function isHttpUrl(raw: unknown): raw is string {
        if (typeof raw !== "string" || !raw) return false;
        try {
            const protocol = new URL(raw).protocol;
            return protocol === "http:" || protocol === "https:";
        } catch {
            return false;
        }
    }

    const _ = function (msg: string): string {
        try {
            return chrome.i18n.getMessage(msg) || msg;
        } catch {
            return msg;
        }
    };

    const SCRIPT_MESSAGE_KEYS = [
        "HIDE_TOOLBAR",
        "GALLERY",
        "GOTO_SEARCH",
        "ROTATE_RIGHT",
        "COPY_URL",
        "COPY_CAPTION",
        "COPY_IMG",
        "COPY_IMG_START",
        "COPY_IMG_DONE",
        "COPY_IMG_FAIL",
        "COPY_URL_DONE",
        "COPY_URLS_DONE",
        "COPY_CAPTION_DONE",
        "FULLSCREEN",
        "SC_FULLSCREEN"
    ];
    const scriptMessages: Record<string, string> = Object.fromEntries(
        SCRIPT_MESSAGE_KEYS.map((key) => [key, _(key)])
    );

    async function deinitTabs() {
        const tabs = await chrome.tabs.query({ url: "<all_urls>" });
        for (const tab of tabs) {
            if (tab.id !== undefined) sendTabMessage(tab.id, { cmd: "reinit" });
        }
    }

    const registerContentScripts = createUserScriptRegistrar();

    const runUpdateSieve = (updateState?: boolean) =>
        updateSieve(
            {
                manifestName: manifest.name,
                updatePrefs: (prefs) => updatePrefs(prefs),
                deinitTabs
            },
            updateState
        );

    async function applyPrefs(prefs?: Record<string, unknown> | null): Promise<boolean> {
        prefs = prefs || {};

        const defaults: Record<string, unknown> = await (await fetch("/data/defaults.json")).json();
        const storedPrefs: Record<string, unknown> = await cfg.get(Object.keys(defaults));
        const newPrefs: Record<string, unknown> = {};
        const changes: Record<string, unknown> = {};

        for (const key in defaults) {
            let isChanged = false;
            if (key === "keybindings") {
                // Replaced as a whole, so removing an action's override restores its defaults.
                newPrefs[key] = Keybindings.sanitizeOverrides(
                    prefs[key] ?? storedPrefs[key] ?? defaults[key]
                );
                isChanged = true;
            } else if (typeof defaults[key] === "object") {
                isChanged = true;
                if (Array.isArray(defaults[key])) {
                    newPrefs[key] = prefs[key] || storedPrefs[key] || defaults[key];
                } else {
                    const defObj = defaults[key] as Record<string, unknown>;
                    const mergedObj = Object.assign(
                        {},
                        defObj,
                        storedPrefs[key] as Record<string, unknown> | undefined,
                        prefs[key] as Record<string, unknown> | undefined
                    );
                    const cachedObj = state.cachedPrefs?.[key] as
                        | Record<string, unknown>
                        | undefined;
                    for (const subKey in defObj) {
                        if (
                            mergedObj[subKey] === undefined ||
                            typeof mergedObj[subKey] !== typeof defObj[subKey]
                        ) {
                            mergedObj[subKey] =
                                cachedObj?.[subKey] !== undefined
                                    ? cachedObj[subKey]
                                    : defObj[subKey];
                        }
                    }
                    newPrefs[key] = mergedObj;
                }
            } else {
                let value = prefs[key] ?? storedPrefs[key] ?? defaults[key];
                if (typeof value !== typeof defaults[key]) {
                    value = defaults[key];
                }
                if (!state.cachedPrefs || state.cachedPrefs[key] !== value) {
                    isChanged = true;
                }
                newPrefs[key] = value;
            }
            if (isChanged || storedPrefs[key] === undefined) {
                changes[key] = newPrefs[key];
            }
        }

        const processedGrants = normalizeStoredGrants(newPrefs.grants, (url, err) => {
            console.warn(manifest.name + ": invalid grant RegExp skipped:", url, errMsg(err));
        });
        if (processedGrants.length) {
            newPrefs.grants = processedGrants;
        } else {
            delete newPrefs.grants;
        }

        if (!prefs.sieve && state.cachedPrefs?.sieve) {
            newPrefs.sieve = state.cachedPrefs.sieve;
        }
        state.cachedPrefs = newPrefs as ServicePrefs;
        if (prefs.sieve) {
            changes.sieve = typeof prefs.sieve === "string" ? JSON.parse(prefs.sieve) : prefs.sieve;
            cacheSieve(state, changes.sieve);
        }
        await cfg.set(changes);
        let needsSieveUpdate = false;
        if (!prefs.sieve) {
            const data = await cfg.get("sieve");
            if (!data?.sieve) {
                needsSieveUpdate = true;
            } else {
                cacheSieve(state, data.sieve);
            }
        }
        return needsSieveUpdate;
    }

    function updatePrefs(prefs?: Record<string, unknown> | null, callback?: () => void) {
        let needsSieveUpdate = false;
        const run = async () => {
            needsSieveUpdate = await applyPrefs(prefs);
        };
        const next = updatePrefsQueue.then(run, run);
        updatePrefsQueue = next.catch(() => {});
        return next.then(async () => {
            if (needsSieveUpdate) {
                await runUpdateSieve();
            }
            if (typeof callback === "function") {
                callback();
            }
        });
    }

    const grants = createGrantsManager({ state, updatePrefs, deinitTabs });

    function initTab(
        sender: chrome.runtime.MessageSender,
        sendResponse?: (response?: unknown) => void
    ) {
        const resp: HelloContentMessage = {
            cmd: "hello",
            isIframe: !!sender.frameId,
            disabled: grants.isBlocked(sender.tab?.url),
            prefs: {
                hz: state.cachedPrefs.hz,
                sieve: state.cachedPrefs.sieve,
                tls: state.cachedPrefs.tls,
                keybindings: state.cachedPrefs.keybindings,
                grantUrls: state.cachedPrefs.grantUrls,
                app: { name: manifest.name, version: manifest.version },
                messages: scriptMessages
            } as HelloContentMessage["prefs"]
        };

        if (typeof sendResponse === "function") {
            sendResponse(resp);
        } else if (sender.tab?.id !== undefined) {
            sendTabMessage(sender.tab.id, resp, { frameId: sender.frameId });
        }

        if (sender.frameId && sender.tab?.id !== undefined) {
            sendTabMessage(
                sender.tab.id,
                { cmd: "new_frame", frameId: sender.frameId },
                { frameId: 0 }
            );
        }
    }

    async function sendStatus(
        sender: chrome.runtime.MessageSender,
        sendResponse: (response?: unknown) => void
    ) {
        if (!prefsReadyDone) await prefsReady;
        const resp = {
            cmd: grants.isBlocked(sender.tab?.url) ? "disable" : "enable",
            isIframe: !!sender.frameId
        };
        if (typeof sendResponse === "function") {
            sendResponse(resp);
        }
    }

    function updateBadge(tabId: number, tabUrl?: string) {
        if (!tabUrl) return;
        if (grants.isBlocked(tabUrl)) {
            chrome.action.setBadgeText({ text: "X", tabId });
            chrome.action.setBadgeBackgroundColor({ color: "#ff8080ff", tabId });
            chrome.action.setBadgeTextColor({ color: "#FFF", tabId });
        } else {
            chrome.action.setBadgeText({ text: "", tabId });
        }
    }

    async function toggleTab(tab: chrome.tabs.Tab) {
        if (!tab.url) return;
        const toAllow = grants.isBlocked(tab.url);
        if (toAllow) {
            await grants.removeOriginGrant(tab.url);
            if (grants.isBlocked(tab.url)) {
                // Still blocked, most probably RegEx is used - should be handled manually.
                chrome.tabs.create({ url: "options/options.html#grants" });
                return;
            }
        } else {
            await grants.addOriginGrant(tab.url);
        }

        if (tab.id !== undefined) updateBadge(tab.id, tab.url);

        // Init/deinit tabs with the same origin.
        let origin: string | null;
        try {
            origin = new URL(tab.url).origin;
        } catch {
            origin = null;
        }
        if (!origin || origin === "null") return;
        const tabs = (await chrome.tabs.query({ url: origin + "/*" })) || [];
        tabs.forEach((entry) => {
            if (entry.id !== undefined) {
                sendTabMessage(entry.id, {
                    cmd: toAllow ? "enable" : "disable"
                });
            }
        });
    }

    function onMessage(
        message: unknown,
        sender: chrome.runtime.MessageSender | null,
        sendResponse: (response?: unknown) => void
    ) {
        const msg = message as BackgroundRequest;
        if (!msg?.cmd) return;

        switch (msg.cmd) {
            case "hello":
                if (sender) {
                    if (prefsReadyDone) initTab(sender, sendResponse);
                    else prefsReady.finally(() => initTab(sender, sendResponse));
                }
                return true;
            case "get_status":
                if (sender) sendStatus(sender, sendResponse);
                return true;
            case "deinit_tabs":
                deinitTabs();
                break;
            case "cfg_get": {
                const keys = Array.isArray(msg.keys) ? msg.keys : [msg.keys];
                cfg.get(keys as string[], function (data) {
                    sendResponse({ cfg: data });
                });
                return true;
            }
            case "cfg_del": {
                const keys = Array.isArray(msg.keys) ? msg.keys : [msg.keys];
                cfg.remove(keys as string[]);
                break;
            }
            case "getLocaleList":
                fetch("/data/locales.json")
                    .then((resp) => resp.text())
                    .then((resp) => sendResponse(resp));
                return true;
            case "savePrefs":
                if (!isExtensionPageSender(sender)) return false;
                updatePrefs(msg.prefs as Record<string, unknown> | undefined)
                    .then((res) => sendResponse(res))
                    .catch((error) => sendResponse({ error: errMsg(error) }));
                return true;
            case "update_sieve":
                if (!isExtensionPageSender(sender)) return false;
                runUpdateSieve().then((res) => sendResponse(res));
                return true;
            case "loadScripts":
                registerContentScripts();
                break;
            case "history":
                if (chrome.extension?.inIncognitoContext || sender?.tab?.incognito) break;
                if (!isHttpUrl(msg.url)) break;
                chrome.history.addUrl({ url: msg.url });
                break;
            case "get_file":
                if (!msg.file || !ALLOWED_GET_FILES.has(msg.file)) {
                    sendResponse(null);
                    return false;
                }
                fetch(`${chrome.runtime.getURL(msg.file)}`)
                    .then((resp) => resp.text())
                    .then((text) => sendResponse(text))
                    .catch(() => sendResponse(null));
                return true;
            case "transform_to_async": {
                const replyTransform = () => {
                    try {
                        if (!state.asyncRequest) throw new Error("Async request code not loaded");
                        const code = transformToAsync(msg.code ?? "");
                        sendResponse({ code: state.asyncRequest + code });
                    } catch (error: unknown) {
                        sendResponse({ error: errMsg(error) });
                    }
                };
                if (state.asyncRequest) {
                    replyTransform();
                    break;
                }
                asyncRequestReady.then(replyTransform);
                return true;
            }
            case "from_frame":
                msg.frameId = sender?.frameId;
                if (sender?.tab?.id !== undefined) {
                    sendTabMessage(sender.tab.id, msg, { frameId: 0 });
                }
                break;
            case "to_frame":
                if (sender?.tab?.id !== undefined) {
                    sendTabMessage(sender.tab.id, msg, {
                        frameId: msg.frameId as number | undefined
                    });
                }
                break;
            case "resolve":
                if (!prefsReadyDone) {
                    prefsReady.finally(() => handleResolve(msg, sendResponse, state));
                    return true;
                }
                return handleResolve(msg, sendResponse, state);
        }
        return false;
    }

    // Disable/enable Imagus on icon click.
    chrome.action.onClicked.addListener(toggleTab);

    // Update badge on tab update.
    chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
        if (changeInfo.url) {
            sendTabMessage(tabId, { cmd: grants.isBlocked(changeInfo.url) ? "disable" : "enable" });
        }

        if (!tab.active) return;
        updateBadge(tabId, tab.url);
    });

    // Update badge on tab activation.
    chrome.tabs.onActivated.addListener(async function (info) {
        try {
            const tab = await chrome.tabs.get(info.tabId);
            updateBadge(info.tabId, tab?.url);
        } catch {
            // Tab may have closed before tabs.get resolved.
        }
    });

    chrome.action.setTitle({
        title: `${manifest.name} v${manifest.version}\nClick to toggle on this site`
    });
    prefsReady = updatePrefs(null, registerContentScripts).finally(() => {
        prefsReadyDone = true;
    });
    chrome.runtime.onStartup.addListener(updatePrefs);
    chrome.runtime.onInstalled.addListener(function (event) {
        if (event.reason === "update") {
            registerContentScripts();
            prefsReady.finally(() => runUpdateSieve());
        } else if (event.reason === "install") {
            chrome.runtime.openOptionsPage();
        }
    });
    chrome.runtime.onMessage?.addListener(onMessage);
    chrome.runtime.onUserScriptMessage?.addListener(onMessage);

    // Keep the service worker alive.
    setInterval(chrome.runtime.getPlatformInfo, 25_000);

    cfg.get("open_settings", ({ open_settings }) => {
        if (open_settings) {
            cfg.remove("open_settings");
            chrome.runtime.openOptionsPage();
        }
    });

    // This will be used as substitution for XMLHttpRequest.
    asyncRequestReady = fetch(`${chrome.runtime.getURL("/content/async_request.js")}`)
        .then((resp) => resp.text())
        .then((text) => {
            state.asyncRequest = text;
        })
        .catch(() => {
            // Leave state.asyncRequest empty so transform_to_async reports the error cleanly.
        });

    return {
        onMessage,
        updatePrefs,
        sendStatus,
        toggleTab,
        cacheSieve: (newSieve: unknown) => cacheSieve(state, newSieve),
        grantsIsBlocked: grants.isBlocked,
        get cachedPrefs() {
            return state.cachedPrefs;
        },
        set cachedPrefs(val: ServicePrefs) {
            state.cachedPrefs = val;
        },
        get cachedSieveRes() {
            return state.cachedSieveRes;
        },
        set cachedSieveRes(val: unknown[]) {
            state.cachedSieveRes = val;
        }
    };
}
