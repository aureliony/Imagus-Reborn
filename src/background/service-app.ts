"use strict";

import { Keybindings } from "../common/keybindings.ts";
import { LegacyKeys } from "../common/keybindings-legacy.ts";
import type { BackgroundRequest, ContentMessage, HelloContentMessage } from "../types/messages.ts";
import { transformToAsync } from "./async_transform.ts";
import { createDownloadManager } from "./downloads.ts";
import { createGrantsManager, normalizeStoredGrants } from "./grants-manager.ts";
import { handleResolve } from "./resolve.ts";
import { cacheSieve, createAutoUpdateSieve, updateSieve } from "./sieve-store.ts";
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
    const platform: "firefox" | "chrome" = navigator.userAgent.includes("Firefox")
        ? "firefox"
        : "chrome";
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
        message: ContentMessage,
        options?: chrome.tabs.MessageSendOptions
    ) {
        if (platform === "firefox" || userScriptPorts.size) {
            if (typeof options?.frameId === "number") {
                const port = userScriptPorts.get(`${tabId}:${options.frameId}`);
                try {
                    port?.postMessage(message);
                } catch {
                    userScriptPorts.delete(`${tabId}:${options.frameId}`);
                }
            } else {
                for (const [key, port] of userScriptPorts.entries()) {
                    if (key.startsWith(`${tabId}:`)) {
                        try {
                            port.postMessage(message);
                        } catch {
                            userScriptPorts.delete(key);
                        }
                    }
                }
            }
        } else {
            chrome.tabs.sendMessage(tabId, message, options)?.catch?.(() => {});
        }
    }

    const _ = function (msg: string): string {
        try {
            return chrome.i18n.getMessage(msg) || msg;
        } catch {
            return msg;
        }
    };

    const scriptMessages: Record<string, string> = {
        INVALID_URL: "",
        DOWNLOAD_FAILED: "",
        HIDE_TOOLBAR: "",
        SAVE: "",
        OPEN_IN_NEW_TAB: "",
        GALLERY: "",
        GOTO_SEARCH: "",
        ROTATE_RIGHT: "",
        PREFERENCES: "",
        CANNOT_FIND_URL: "",
        ADD_TO_IGNORE_LIST: "",
        COPY_URL: "",
        COPY_CAPTION: "",
        DOWNLOAD_START: "",
        DOWNLOAD_DONE: "",
        COPY_IMG: "",
        COPY_IMG_START: "",
        COPY_IMG_DONE: "",
        COPY_IMG_FAIL: "",
        COPY_URL_DONE: "",
        COPY_URLS_DONE: "",
        COPY_CAPTION_DONE: "",
        FULLSCREEN: "",
        SC_FULLSCREEN: ""
    };
    for (const key in scriptMessages) {
        scriptMessages[key] = _(key) || key;
    }

    async function deinitTabs() {
        const tabs = await chrome.tabs.query({ url: "<all_urls>" });
        for (const tab of tabs) {
            if (tab.id !== undefined) sendTabMessage(tab.id, { cmd: "reinit" });
        }
    }

    const registerContentScripts = createUserScriptRegistrar();
    const downloads = createDownloadManager({
        state,
        manifestName: manifest.name,
        platform,
        sendTabMessage
    });

    async function toggleIgnoreElementMenu(enabled?: boolean) {
        if (!chrome.contextMenus) return;

        enabled ??= state.cachedPrefs?.hz?.grantUrlsEnabled !== false;

        try {
            await chrome.contextMenus.remove("ignore-element");
        } catch {
            // It's fine if the menu doesn't exist yet.
        }

        if (enabled) {
            chrome.contextMenus.create({
                id: "ignore-element",
                title: _("IGNORE_ELEMENT"),
                contexts: ["page", "link", "image", "video", "audio", "editable"]
            });
        }
    }

    async function openEditSiteRule(tabUrl?: string) {
        let domain = "";
        try {
            const hostname = new URL(tabUrl || "").hostname.toLowerCase().replace(/\.+$/, "");
            domain = hostname.replace(/^www\./, "").split(".")[0];
        } catch {
            // Invalid tab URL; fall back to opening the sieve tab without a filter.
        }

        let url = `${chrome.runtime.getURL("options/options.html")}#sieve`;
        if (domain) {
            url += `?filter=${encodeURIComponent(domain)}&expand=1`;
        }
        const { screen } = (await chrome.storage.local.get("screen")) as {
            screen?: {
                availLeft: number;
                availTop: number;
                availWidth: number;
                availHeight: number;
            };
        };
        const pos = screen
            ? {
                  left: screen.availLeft + Math.round(screen.availWidth / 2),
                  top: screen.availTop,
                  width: Math.round(screen.availWidth / 2),
                  height: screen.availHeight
              }
            : {};
        chrome.windows.create({ type: "popup", url, ...pos });
    }

    const runUpdateSieve = (local?: boolean, updateState?: boolean) =>
        updateSieve(
            {
                cfg,
                manifestName: manifest.name,
                updatePrefs: (prefs) => updatePrefs(prefs),
                deinitTabs
            },
            local,
            updateState
        );

    async function applyPrefs(prefs?: Record<string, unknown> | null): Promise<boolean> {
        prefs = prefs || {};

        const defaults: Record<string, unknown> = await (await fetch("/data/defaults.json")).json();
        const storedPrefs: Record<string, unknown> = await cfg.get(Object.keys(defaults));
        const newPrefs: Record<string, unknown> = {};
        const changes: Record<string, unknown> = {};

        // LEGACY-KEYS: Shortcuts used to be stored as single keys in `keys`. Convert them to
        // keybinding overrides when settings exported before the change are imported, and once
        // for stored settings. The `keys` values themselves are kept as they were, so a
        // downgrade still finds them.
        if (prefs.keys && typeof prefs.keys === "object") {
            changes.keys = prefs.keys;
            if (prefs.keybindings === undefined) {
                prefs.keybindings = LegacyKeys.toOverrides(prefs.keys as Record<string, string>);
            }
        } else if (prefs.keybindings === undefined && storedPrefs.keybindings === undefined) {
            const { keys: storedKeys } = await cfg.get("keys");
            if (storedKeys) {
                prefs.keybindings = LegacyKeys.toOverrides(storedKeys as Record<string, string>);
            }
        }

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
        await toggleIgnoreElementMenu(state.cachedPrefs?.hz?.grantUrlsEnabled);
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
                await runUpdateSieve(false);
            }
            if (typeof callback === "function") {
                callback();
            }
        });
    }

    const grants = createGrantsManager({ state, cfg, updatePrefs, deinitTabs });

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

    function openUrl(
        msg: { url?: string | string[]; tab?: Record<string, unknown>; [key: string]: unknown },
        sender: chrome.runtime.MessageSender | null
    ) {
        const urls = Array.isArray(msg.url) ? msg.url : [msg.url];
        const active = msg.active !== undefined ? Boolean(msg.active) : !msg.nf;
        for (const url of urls) {
            if (!url || typeof url !== "string") continue;
            if (msg.inWindow) {
                chrome.windows
                    .create({
                        type: "popup",
                        url,
                        top: msg.top as number | undefined,
                        left: msg.left as number | undefined,
                        width: msg.width as number | undefined,
                        height: msg.height as number | undefined
                    })
                    .catch(() => {
                        chrome.windows.create({
                            type: "popup",
                            url
                        });
                    });
            } else {
                const tabOptions: chrome.tabs.CreateProperties = { url, active };
                if (sender?.tab?.id) {
                    tabOptions.openerTabId = sender.tab.id;
                    tabOptions.index = sender.tab.index + 1;
                }
                chrome.tabs.create(tabOptions).catch(() => {
                    delete tabOptions.openerTabId;
                    chrome.tabs.create(tabOptions);
                });
            }
        }
    }

    function onMessage(
        message: unknown,
        sender: chrome.runtime.MessageSender | null,
        sendResponse: (response?: unknown) => void
    ) {
        let msg: BackgroundRequest;
        let context:
            | { msg: BackgroundRequest; origin?: string; postMessage: (r?: unknown) => void }
            | undefined;
        if (sender === null) {
            msg = message as BackgroundRequest;
        } else {
            context = {
                msg: message as BackgroundRequest,
                origin: sender.url,
                postMessage: sendResponse
            };
            msg = context.msg;
        }
        if (!msg?.cmd) return;

        switch (msg.cmd) {
            case "hello":
                if (sender) {
                    if (prefsReadyDone) initTab(sender, sendResponse);
                    else prefsReady.finally(() => initTab(sender, sendResponse));
                }
                return true;
            case "toggle":
                if (sender?.tab) toggleTab(sender.tab);
                break;
            case "get_status":
                if (sender) sendStatus(sender, sendResponse);
                return true;
            case "ignore_url":
                grants.addGrantUrl(msg.grantString as string | undefined);
                break;
            case "deinit_tabs":
                deinitTabs();
                break;
            case "cfg_get":
                if (!Array.isArray(msg.keys)) {
                    msg.keys = [msg.keys];
                }
                cfg.get(msg.keys as string[], function (data) {
                    context?.postMessage({ cfg: data });
                });
                return true;
            case "cfg_del":
                if (!Array.isArray(msg.keys)) {
                    msg.keys = [msg.keys];
                }
                cfg.remove(msg.keys as string[]);
                break;
            case "getLocaleList":
                fetch("/data/locales.json")
                    .then((resp) => resp.text())
                    .then(function (resp) {
                        context?.postMessage(resp);
                    });
                return true;
            case "savePrefs":
                updatePrefs(msg.prefs as Record<string, unknown> | undefined)
                    .then((res) => context?.postMessage(res))
                    .catch((error) => context?.postMessage({ error: errMsg(error) }));
                return true;
            case "update_sieve":
                runUpdateSieve(msg.local as boolean | undefined).then((res) =>
                    context?.postMessage(res)
                );
                return true;
            case "loadScripts":
                registerContentScripts();
                break;
            case "download":
                downloads.download(msg, sender?.tab, sendResponse, sender?.frameId);
                return true;
            case "history":
                if (chrome.extension?.inIncognitoContext || sender?.tab?.incognito) break;
                if (msg.manual) {
                    chrome.history.getVisits({ url: msg.url ?? "" }, function (hv) {
                        if (hv.length) chrome.history.deleteUrl({ url: msg.url ?? "" });
                        else chrome.history.addUrl({ url: msg.url ?? "" });
                    });
                } else {
                    chrome.history.addUrl({ url: msg.url ?? "" });
                }
                break;
            case "options":
                chrome.runtime.openOptionsPage();
                break;
            case "edit_site_rule":
                openEditSiteRule(sender?.tab?.url);
                break;
            case "get_file":
                fetch(`${chrome.runtime.getURL(msg.file ?? "")}`)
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
            case "open":
                openUrl(msg, sender);
                break;
            case "resolve":
                if (!prefsReadyDone) {
                    prefsReady.finally(() => handleResolve(msg, context?.postMessage, state));
                    return true;
                }
                return handleResolve(msg, context?.postMessage, state);
        }
        return false;
    }

    chrome.downloads.onChanged.addListener(downloads.handleDownloadChanged);

    // Sieve auto update once a week.
    const autoUpdateSieve = createAutoUpdateSieve({
        cfg,
        state,
        updateSieve: (local) => runUpdateSieve(local)
    });
    chrome.alarms.onAlarm.addListener(autoUpdateSieve);
    setTimeout(autoUpdateSieve, 20_000);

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
            if (event.previousVersion === "2026.11.29") {
                cfg.get(["keys", "hz"], async (res) => {
                    const { keys, hz } = res as {
                        keys?: Record<string, unknown>;
                        hz?: Record<string, unknown>;
                    };
                    const patch: Record<string, unknown> = {};
                    if (keys) {
                        keys.hz_fullSpace = "";
                        patch.keys = keys;
                    }
                    // Update hz.toolbarButtons to new default.
                    if (hz?.toolbarButtons === "XSOCGIRP" || hz?.toolbarButtons === "XSOCTIG#RP") {
                        hz.toolbarButtons = "XSOCFTIG#RP";
                        patch.hz = hz;
                    }
                    if (Object.keys(patch).length) {
                        await updatePrefs(patch);
                    }
                });
            }
        } else if (event.reason === "install") {
            chrome.runtime.openOptionsPage();
        }
    });
    chrome.runtime.onMessage?.addListener(onMessage);
    chrome.runtime.onUserScriptMessage?.addListener(onMessage);

    // Keep the service worker alive.
    setInterval(chrome.runtime.getPlatformInfo, 25_000);

    if (chrome.contextMenus) {
        let toolbarMenuSetup = Promise.resolve();

        async function setupToolbarMenus() {
            toolbarMenuSetup = toolbarMenuSetup.then(async () => {
                for (const id of ["open-options", "edit-site-rule"]) {
                    try {
                        await chrome.contextMenus.remove(id);
                    } catch {
                        // It's fine if the menu item doesn't exist yet.
                    }
                }

                chrome.contextMenus.create({
                    id: "open-options",
                    title: _("OPTIONS"),
                    contexts: ["action"]
                });
                chrome.contextMenus.create({
                    id: "edit-site-rule",
                    title: _("EDIT_SITE_RULE"),
                    contexts: ["action"]
                });
            });
            return toolbarMenuSetup;
        }

        chrome.runtime.onInstalled.addListener(() => {
            setupToolbarMenus();
            // Add on-page context menu to ignore elements (if enabled in settings).
            toggleIgnoreElementMenu();
        });
        setupToolbarMenus();

        chrome.contextMenus.onClicked.addListener((info, tab) => {
            if (info.menuItemId === "open-options") {
                chrome.runtime.openOptionsPage();
            } else if (info.menuItemId === "edit-site-rule") {
                openEditSiteRule(tab?.url);
            } else if (info.menuItemId === "ignore-element" && tab?.id) {
                sendTabMessage(tab.id, { cmd: "ignore_element" }, { frameId: info.frameId });
            }
        });
    }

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
        download: downloads.download,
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
