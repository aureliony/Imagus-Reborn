"use strict";

import { Grants } from "../common/grants.ts";
import { Keybindings } from "../common/keybindings.ts";
import { LegacyKeys } from "../common/keybindings-legacy.ts";
import { transformToAsync } from "./async_transform.ts";

var manifest = chrome.runtime.getManifest();
var cachedSieveRes: any[] = [],
    cachedPrefs: Record<string, any> = {},
    asyncRequest = "";

const platform = navigator.userAgent.includes("Firefox") ? "firefox" : "chrome";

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

function sendTabMessage(tabId: number, message: any, options?: chrome.tabs.MessageSendOptions) {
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
for (let key in scriptMessages) {
    scriptMessages[key] = _(key) || key;
}

var cfg = {
    sessionGet: (keys?: any, callback?: (items: Record<string, any>) => void) => {
        return callback
            ? chrome.storage.session.get(keys, callback)
            : chrome.storage.session.get(keys);
    },
    sessionSet: (items: Record<string, any>) => {
        return chrome.storage.session.set(items);
    },
    sessionRemove: (keys: string | string[]) => {
        return chrome.storage.session.remove(keys);
    },
    async get(
        keys?: any,
        callback?: (items: Record<string, any>) => void
    ): Promise<Record<string, any>> {
        const items: Record<string, any> = await chrome.storage.local.get(keys);
        for (var key in items) {
            try {
                if (!items[key]) throw new Error();
                items[key] = JSON.parse(items[key]);
            } catch {
                delete items[key];
            }
        }
        callback?.(items);
        return items;
    },
    async set(items: Record<string, any>, callback?: () => void): Promise<void> {
        for (var key in items) {
            items[key] = JSON.stringify(items[key]);
        }
        await chrome.storage.local.set(items);
        callback?.();
    },
    async remove(keys: string | string[]): Promise<void> {
        return chrome.storage.local.remove(keys);
    }
};

function withBaseURI(base: string, relative: string, secure?: boolean): string {
    if (relative[0] === "/" && relative[1] === "/") {
        return secure ? base.slice(0, base.indexOf(":") + 1) + relative : relative;
    } else if (/^[\w-]{2,20}:/i.test(relative)) {
        return relative;
    } else {
        if (/^[\w-]{2,20}:\/\/[^/]+$/i.test(base)) {
            base += "/";
        }
        const regex = relative[0] === "/" ? /(\/\/[^/]+)\/.*/ : /(\/)[^/]*(?:[?#].*)?$/;
        return base.replace(regex, "$1") + relative;
    }
}

async function updateSieve(local?: boolean, updateState?: boolean): Promise<any> {
    const { sieve: curSieve, sieveRepository: sieveRepoUrl } = await cfg.get([
        "sieveRepository",
        "sieve"
    ]);
    local = local || !sieveRepoUrl;

    try {
        const response = await fetch(local ? "/data/sieve.json" : sieveRepoUrl);
        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }

        let newSieve = await response.json();
        if (curSieve) {
            const merged: Record<string, any> = {};
            // keep rules that starts with "_"
            for (let key in curSieve) {
                if (key.startsWith("_")) {
                    merged[key] = curSieve[key];
                }
            }
            // add new and updated rules
            for (let key in newSieve) {
                merged[key] ||= newSieve[key];
            }
            // copy disabled state for existing rules
            // remove all other rules
            for (let key in curSieve) {
                if (merged[key] && !updateState) {
                    merged[key].off = curSieve[key].off;
                }
            }
            newSieve = merged;
        }
        await updatePrefs({ sieve: newSieve });
        if (!local) {
            await cfg.set({ sieveUpdateLast: Date.now() });
        }
        deinitTabs();
        console.info(
            manifest.name + ": Sieve updated from " + (local ? "local" : "remote") + " repository."
        );
        return { updated_sieve: newSieve };
    } catch (error: any) {
        console.warn(
            manifest.name +
                ": Sieve failed to update from " +
                (local ? "local" : "remote") +
                " repository! | ",
            error.message
        );

        if (!local) {
            const data = await cfg.get("sieve");
            if (!data.sieve) {
                return updateSieve(true);
            }
        }

        return { error: "Error. " + error.message };
    }
}

function cacheSieve(newSieve: any) {
    if (typeof newSieve === "string") newSieve = JSON.parse(newSieve);
    else newSieve = JSON.parse(JSON.stringify(newSieve));
    const cachedSieve: any[] = [];
    cachedSieveRes = [];

    for (var ruleName in newSieve) {
        var rule = newSieve[ruleName];
        if ((!rule.link && !rule.img) || (rule.img && !rule.to && !rule.res)) continue;
        if (rule.off) {
            console.info(ruleName + " is off");
            continue;
        }
        try {
            if (rule.res)
                if (/^:\n/.test(rule.res)) {
                    cachedSieveRes[cachedSieve.length] = rule.res.slice(2);
                    rule.res = 1;
                } else {
                    if (rule.res.indexOf("\n") > -1) {
                        var lines = rule.res.split(/\n+/);
                        rule.res = RegExp(lines[0], "i");
                        if (lines[1]) rule.res = [rule.res, RegExp(lines[1], "i")];
                    } else rule.res = RegExp(rule.res, "i");
                    cachedSieveRes[cachedSieve.length] = rule.res;
                    rule.res = true;
                }
        } catch (ex) {
            if (typeof ex === "object") console.error(ruleName, rule, ex);
            else console.info(ex);
            continue;
        }
        if (rule.to && rule.to.indexOf("\n") > 0 && rule.to.indexOf(":\n") !== 0)
            rule.to = rule.to.split("\n");
        delete rule.note;
        cachedSieve.push(rule);
    }
    cachedPrefs.sieve = cachedSieve;
}

async function toggleIgnoreElementMenu(enabled?: boolean) {
    if (!chrome.contextMenus) return;

    enabled ??= cachedPrefs?.hz?.grantUrlsEnabled !== false;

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
    const { screen }: Record<string, any> = await chrome.storage.local.get("screen");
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

async function updatePrefs(prefs?: Record<string, any> | null, callback?: () => void) {
    prefs = prefs || {};

    const defaults: Record<string, any> = await (await fetch("/data/defaults.json")).json();
    const storedPrefs: Record<string, any> = await cfg.get(Object.keys(defaults));
    const newPrefs: Record<string, any> = {};
    const changes: Record<string, any> = {};

    // LEGACY-KEYS: Shortcuts used to be stored as single keys in `keys`.  Convert them to
    // keybinding overrides when settings exported before the change are imported, and once
    // for stored settings.  The `keys` values themselves are kept as they were, so a
    // downgrade still finds them.
    if (prefs.keys && typeof prefs.keys === "object") {
        changes.keys = prefs.keys;
        if (prefs.keybindings === undefined) {
            prefs.keybindings = LegacyKeys.toOverrides(prefs.keys);
        }
    } else if (prefs.keybindings === undefined && storedPrefs.keybindings === undefined) {
        const { keys: storedKeys } = await cfg.get("keys");
        if (storedKeys) {
            prefs.keybindings = LegacyKeys.toOverrides(storedKeys);
        }
    }

    for (let key in defaults) {
        let isChanged = false;
        if (key === "keybindings") {
            // replaced as a whole, so removing an action's override restores its defaults
            newPrefs[key] = Keybindings.sanitizeOverrides(
                prefs[key] ?? storedPrefs[key] ?? defaults[key]
            );
            isChanged = true;
        } else if (typeof defaults[key] === "object") {
            isChanged = true;
            if (Array.isArray(defaults[key])) {
                newPrefs[key] = prefs[key] || storedPrefs[key] || defaults[key];
            } else {
                newPrefs[key] = Object.assign({}, defaults[key], storedPrefs[key], prefs[key]);
                for (let subKey in defaults[key]) {
                    if (
                        newPrefs[key][subKey] === undefined ||
                        typeof newPrefs[key][subKey] !== typeof defaults[key][subKey]
                    ) {
                        newPrefs[key][subKey] =
                            cachedPrefs?.[key]?.[subKey] !== undefined
                                ? cachedPrefs[key][subKey]
                                : defaults[key][subKey];
                    }
                }
            }
        } else {
            let value = prefs[key] ?? storedPrefs[key] ?? defaults[key];
            if (typeof value !== typeof defaults[key]) {
                value = defaults[key];
            }
            if (!cachedPrefs || cachedPrefs[key] !== value) {
                isChanged = true;
            }
            newPrefs[key] = value;
        }
        if (isChanged || storedPrefs[key] === undefined) {
            changes[key] = newPrefs[key];
        }
    }

    if (newPrefs.grants?.length > 0) {
        let grants = newPrefs.grants || [];
        let processedGrants = [];
        for (let i = 0; i < grants.length; ++i) {
            if (grants[i].op && grants[i].op !== ";") {
                let url = grants[i].url;
                if (grants[i].op.length === 2) {
                    try {
                        url = RegExp(url, "i");
                    } catch (err: any) {
                        console.warn(
                            manifest.name + ": invalid grant RegExp skipped:",
                            url,
                            err?.message || err
                        );
                        continue;
                    }
                }
                processedGrants.push({ op: grants[i].op, url });
            }
        }
        if (processedGrants.length) {
            newPrefs.grants = processedGrants;
        } else {
            delete newPrefs.grants;
        }
    } else {
        delete newPrefs.grants;
    }

    if (!prefs.sieve && cachedPrefs?.sieve) {
        newPrefs.sieve = cachedPrefs.sieve;
    }
    cachedPrefs = newPrefs;
    if (prefs.sieve) {
        changes.sieve = typeof prefs.sieve === "string" ? JSON.parse(prefs.sieve) : prefs.sieve;
        cacheSieve(changes.sieve);
    }
    await cfg.set(changes);
    await toggleIgnoreElementMenu(newPrefs?.hz?.grantUrlsEnabled);
    if (!prefs.sieve) {
        const data = await cfg.get("sieve");
        if (!data?.sieve) {
            await updateSieve(false);
        } else {
            cacheSieve(data.sieve);
        }
    }
    if (typeof callback === "function") {
        callback();
    }
}

function onMessage(
    message: any,
    sender: chrome.runtime.MessageSender | null,
    sendResponse: (response?: any) => void
) {
    let msg: any, context: any;
    if (sender === null) {
        msg = message;
    } else {
        context = { msg: message, origin: sender.url, postMessage: sendResponse };
        msg = context.msg;
    }
    if (!msg.cmd) return;

    switch (msg.cmd) {
        case "hello": {
            if (sender) initTab(sender, sendResponse);
            return true;
        }
        case "toggle":
            if (sender?.tab) toggleTab(sender.tab);
            break;

        case "get_status":
            if (sender) sendStatus(sender, sendResponse);
            return true;

        case "ignore_url":
            grantUrlAdd(msg.grantString);
            break;

        case "deinit_tabs":
            deinitTabs();
            break;

        case "cfg_get":
            if (!Array.isArray(msg.keys)) {
                msg.keys = [msg.keys];
            }
            cfg.get(msg.keys, function (data) {
                context.postMessage({ cfg: data });
            });
            return true;
        case "cfg_del":
            if (!Array.isArray(msg.keys)) {
                msg.keys = [msg.keys];
            }
            cfg.remove(msg.keys);
            break;
        case "getLocaleList":
            fetch("/data/locales.json")
                .then((resp) => resp.text())
                .then(function (resp) {
                    context.postMessage(resp);
                });
            return true;
        case "savePrefs":
            updatePrefs(msg.prefs)
                .then(context.postMessage)
                .catch((error) =>
                    context.postMessage({ error: error.message || error.toString() })
                );
            return true;
        case "update_sieve":
            updateSieve(msg.local).then(context.postMessage);
            return true;
        case "loadScripts":
            registerContentScripts();
            break;
        case "download":
            download(msg, sender?.tab, sendResponse);
            return true;
        case "history":
            if (chrome.extension?.inIncognitoContext || sender?.tab?.incognito) break;
            if (msg.manual) {
                chrome.history.getVisits({ url: msg.url }, function (hv) {
                    if (hv.length) chrome.history.deleteUrl({ url: msg.url });
                    else chrome.history.addUrl({ url: msg.url });
                });
            } else {
                chrome.history.addUrl({ url: msg.url });
            }
            break;
        case "options":
            chrome.runtime.openOptionsPage();
            break;
        case "edit_site_rule":
            openEditSiteRule(sender?.tab?.url);
            break;

        case "get_file":
            fetch(`${chrome.runtime.getURL(message.file)}`)
                .then((r) => r.text())
                .then((text) => sendResponse(text))
                .catch(() => sendResponse(null));
            return true;

        case "transform_to_async":
            try {
                if (!asyncRequest) throw new Error("Async request code not loaded");
                let code = transformToAsync(msg.code);
                sendResponse({ code: asyncRequest + code });
            } catch (error: any) {
                sendResponse({ error: error.message });
            }
            break;

        case "from_frame":
            // send to parent document (top-level frame)
            msg.frameId = sender?.frameId;
            if (sender?.tab?.id !== undefined) sendTabMessage(sender.tab.id, msg, { frameId: 0 });
            break;

        case "to_frame":
            if (sender?.tab?.id !== undefined)
                sendTabMessage(sender.tab.id, msg, { frameId: msg.frameId });
            break;

        case "open":
            openUrl(msg, sender);
            break;
        case "resolve": {
            const data: any = {
                cmd: "resolved",
                id: msg.id,
                m: null,
                params: msg.params
            };
            const rule = cachedPrefs.sieve?.[data.params.rule.id];
            if (!rule) {
                context.postMessage(data);
                return;
            }

            if (data.params.rule.req_res) {
                data.params.rule.req_res = cachedSieveRes[data.params.rule.id];
            }
            if (data.params.rule.skip_resolve) {
                data.params.url = [""];
                context.postMessage(data);
                return;
            }

            const urlParts = /([^\s]+)(?: +:(.+)?)?/.exec(msg.url);
            if (!urlParts) {
                context.postMessage(data);
                return;
            }
            msg.url = urlParts[1];
            let postData = urlParts[2] || null;

            if (rule.res === 1) {
                data.m = true;
                data.params._ = "";
                data.params.url = [urlParts[1], postData];
            }

            fetch(msg.url, {
                method: postData ? "POST" : "GET",
                body: postData,
                headers: postData ? { "Content-Type": "application/x-www-form-urlencoded" } : {}
            })
                .then((fetchResp) => {
                    const contentType = fetchResp.headers.get("Content-Type");
                    if (/^(image|video|audio)\//i.test(contentType || "")) {
                        data.m = msg.url;
                        data.noloop = true;
                        console.warn(
                            chrome.runtime.getManifest().name +
                                ": rule " +
                                data.params.rule.id +
                                " matched against an image file"
                        );
                        context.postMessage(data);
                        return null;
                    }
                    return fetchResp.text();
                })
                .then((body) => {
                    if (body === null) return;
                    let base = body.slice(0, 4096);
                    const baseHrefMatch = /<base\s+href\s*=\s*("[^"]+"|'[^']+')/.exec(base);
                    base = baseHrefMatch
                        ? withBaseURI(
                              msg.url,
                              baseHrefMatch[1].slice(1, -1).replace(/&amp;/g, "&"),
                              true
                          )
                        : msg.url;

                    if (rule.res === 1) {
                        data.params._ = body;
                        data.params.base = base.replace(/(\/)[^/]*(?:[?#].*)*$/, "$1");
                        context.postMessage(data);
                        return;
                    }

                    let patterns = cachedSieveRes[data.params.rule.id];
                    patterns = Array.isArray(patterns) ? patterns : [patterns];
                    patterns = patterns.map((pattern: any) => {
                        const source = pattern.source || pattern;
                        if (!source.includes("$")) return pattern;
                        let group = data.params.length;
                        group = Array.from({ length: group }, (_, i) => i).join("|");
                        group = RegExp("([^\\\\]?)\\$(" + group + ")", "gi");
                        group = group.test(source)
                            ? source.replace(group, (match: string, pre: string, idx: any) => {
                                  return idx < data.params.length && pre !== "\\"
                                      ? pre +
                                            (data.params[idx]
                                                ? data.params[idx].replace(
                                                      /[/\\^$.+*?|(){}[\]-]/g,
                                                      "\\$&"
                                                  )
                                                : "")
                                      : match;
                              })
                            : source;
                        return typeof pattern === "string" ? group : RegExp(group, "i");
                    });

                    let match = patterns[0].exec(body);
                    if (match) {
                        const loopParam = data.params.rule.loop_param;
                        let matchedUrl = match[1] ?? match[0];
                        if (
                            rule.dc &&
                            (("link" === loopParam && rule.dc !== 2) ||
                                ("img" === loopParam && rule.dc > 1))
                        ) {
                            try {
                                matchedUrl = decodeURIComponent(decodeURIComponent(matchedUrl));
                            } catch {
                                // keep original value if percent-encoding is malformed
                            }
                        }
                        data.m = withBaseURI(base, matchedUrl.replace(/&amp;/g, "&"));
                        if (
                            (match[2] && (match = match.slice(1))) ||
                            (patterns[1] && (match = patterns[1].exec(body)))
                        ) {
                            data.m = [
                                data.m,
                                match.filter((val: any, idx: number) => idx && val).join(" - ")
                            ];
                        }
                    } else {
                        console.info(
                            chrome.runtime.getManifest().name +
                                ": no match for " +
                                data.params.rule.id
                        );
                    }
                    context.postMessage(data);
                })
                .catch((err) => {
                    console.warn(
                        chrome.runtime.getManifest().name + ": resolve failed for " + msg.url,
                        err
                    );
                    context.postMessage(data);
                });
            return true;
        }
    }
    return false;
}

async function deinitTabs() {
    const tabs = await chrome.tabs.query({ url: "<all_urls>" });
    for (const tab of tabs) {
        if (tab.id !== undefined) sendTabMessage(tab.id, { cmd: "reinit" });
    }
}

// Produces a filename that passes both browsers' downloads API validation, which rejects
// (rather than fixes) names that their own sanitizers would change.
function sanitizeFilename(filename: string): string {
    return (
        filename
            // invisible format characters (e.g., the zero-width joiner in emoji sequences)
            .replace(/\p{Cf}/gu, "")
            // invalid chars (\ / : * ? " < > |), control chars, and line/paragraph separators
            .replace(/[\\/:*?"<>|\p{Cc}\p{Zl}\p{Zp}]/gu, "_")
            // Firefox normalizes other space separators (e.g., no-break space) to a plain space
            .replace(/\p{Zs}/gu, " ")
            // leading/trailing whitespace, periods, and tildes
            .replace(/^[\s.~]+|[\s.~]+$/gu, "")
    );
}

function getDownloadDirectory(msg: any): string {
    let dir = (cachedPrefs?.hz?.saveDir ?? "").trim();
    if (!dir) return "";

    if (msg.pageDomain) {
        dir = dir.replace(/\{page_domain\}/gi, msg.pageDomain);
    }
    if (msg.linkDomain) {
        dir = dir.replace(/\{link_domain\}/gi, msg.linkDomain);
    }
    if (msg.fileDomain) {
        dir = dir.replace(/\{file_domain\}/gi, msg.fileDomain);
    }

    const now = new Date();
    dir = dir.replace(/\{Y\}/gi, now.getFullYear());
    dir = dir.replace(/\{M\}/gi, String(now.getMonth() + 1).padStart(2, "0"));
    dir = dir.replace(/\{D\}/gi, String(now.getDate()).padStart(2, "0"));

    dir = dir.replace(/^[/.]+/, "").replace(/\/+$/, "");
    dir = dir.replace(/\{[^}]+\}/g, "unknown");

    return dir;
}

// Media extensions that a sieve-supplied filename may already end with.  Any other trailing
// ".something" (e.g., "Mr. Bean") is treated as part of the name.
const mediaFileExtension =
    /\.(?:jpe?g|jfif|png|apng|gif|webp|avif|heic|heif|bmp|svg|tiff?|ico|mp4|m4v|webm|mov|mkv|ogv|avi|mp3|m4a|aac|ogg|oga|opus|flac|wav)$/i;

const downloadItems: Record<number, any> = {};
const pendingDownloads: any[] = [];
async function download(msg: any, tab: any, sendResponse?: (response?: any) => void) {
    if (!msg.url) return;

    const ext = msg.priorityExt ?? msg.ext;
    const filenameHasExtension = mediaFileExtension.test(msg.filename?.trim() ?? "");

    let filename =
        msg.filename && ext && !filenameHasExtension
            ? `${msg.filename}.${ext}`
            : msg.filename || msg.urlName;

    const dir = getDownloadDirectory(msg);
    if (dir && platform === "firefox") {
        if (!filename) {
            filename = (await getFilenameFromHeaders(msg.url)) || getFilenameFromUrl(msg.url);
        }

        filename = filename && sanitizeFilename(filename);
        if (filename) {
            filename = `${dir}/${filename}`;
        }
    } else if (filename) {
        filename = sanitizeFilename(filename);
    }

    const blobUrl =
        msg.blob && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(msg.blob)
            : null;
    const params: any = {
        url: blobUrl || msg.url,
        filename: filename || undefined,
        conflictAction: "uniquify"
    };

    if (platform === "firefox") {
        params.incognito = tab.incognito;
    }

    msg.tabId = tab.id;
    msg.filename = filename;
    msg.ext = undefined;
    const pending = { msg, sendResponse, suggested: false, url: params.url, blobUrl };
    pendingDownloads.push(pending);

    if (cachedPrefs?.hz?.saveDir) {
        enableRenaming();
    }
    let id;
    try {
        id = await chrome.downloads.download(params);
    } catch (error: any) {
        const idx = pendingDownloads.indexOf(pending);
        if (idx !== -1) pendingDownloads.splice(idx, 1);
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        console.warn(manifest.name + ": download failed:", error?.message || error);
        sendResponse?.({ cmd: "download_failed" });
        disableRenaming();
        return;
    }

    const idx = pendingDownloads.indexOf(pending);
    if (idx !== -1) pendingDownloads.splice(idx, 1);
    downloadItems[id] ||= pending;
}

function getFilenameFromUrl(url: string): string | undefined {
    try {
        const urlObj = new URL(url);
        const pathname = urlObj.pathname;
        const lastSegment = pathname.substring(pathname.lastIndexOf("/") + 1);
        return lastSegment || undefined;
    } catch {
        return undefined;
    }
}

async function getFilenameFromHeaders(url: string): Promise<string | undefined> {
    try {
        const resp = await fetch(url, { method: "HEAD" });
        const disposition = resp.headers.get("Content-Disposition") || "";
        const match = /filename[^;=\n]*=["']?([^"';\n]*)/.exec(disposition);
        return match?.[1];
    } catch {
        return undefined;
    }
}

function enableRenaming() {
    // onDeterminingFilename exists only in Chrome
    if (platform === "firefox") return;
    chrome.downloads.onDeterminingFilename?.addListener(suggestName);
}

function disableRenaming() {
    if (platform === "firefox") return;
    if (!pendingDownloads.length && !Object.values(downloadItems).some((i) => !i.suggested)) {
        chrome.downloads.onDeterminingFilename?.removeListener(suggestName);
    }
}

function suggestName(
    item: chrome.downloads.DownloadItem,
    suggest: (suggestion?: chrome.downloads.FilenameSuggestion) => void
) {
    let entry = downloadItems[item.id];
    if (!entry) {
        const pendingIdx = pendingDownloads.findIndex(
            (p) => p.url === item.url || (item.finalUrl && p.url === item.finalUrl)
        );
        if (pendingIdx === -1) return;
        entry = pendingDownloads.splice(pendingIdx, 1)[0];
        downloadItems[item.id] = entry;
    }
    const { msg } = entry;

    if (!msg.alterDownload && item.mime === "text/html") {
        // canceling download of HTML files, most probably an error page
        chrome.downloads.cancel(item.id);
        chrome.downloads.erase({ id: item.id });

        // request alternative download method
        msg.alterDownload = true;
        sendTabMessage(msg.tabId, msg);
        if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
        delete downloadItems[item.id];
        disableRenaming();
        return;
    }

    const dir = getDownloadDirectory(msg);
    const fn = msg.filename || item.filename;
    suggest({
        filename: fn ? (dir ? `${dir}/${fn}` : fn) : undefined,
        conflictAction: "uniquify"
    });
    entry.suggested = true;
    disableRenaming();
}

chrome.downloads.onChanged.addListener(function (delta) {
    const entry = downloadItems[delta.id];
    if (!entry) return;
    const { msg, sendResponse } = entry;

    if (
        !msg.alterDownload &&
        ((delta.error && !delta.error.current?.startsWith("USER_")) ||
            /\.html?$/i.exec(delta.filename?.current || ""))
    ) {
        // calceling download of HTML files, most probably an error page
        chrome.downloads.cancel(delta.id);
        chrome.downloads.erase({ id: delta.id });

        // request alternative download method
        msg.alterDownload = true;
        sendResponse(msg);
        if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
        delete downloadItems[delta.id];
        disableRenaming();
        // chrome.tabs.sendMessage(msg.tabId, msg);
    } else if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
        if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
        delete downloadItems[delta.id];
        disableRenaming();
        sendResponse({
            cmd: delta.state?.current === "complete" ? "download_done" : "download_failed"
        });
    }
});

function keepAlive() {
    // keep the service worker alive
    setInterval(chrome.runtime.getPlatformInfo, 25_000);
}

let optionsOpened = false;
let registering = null;
function registerContentScripts() {
    // overlapping unregister/register calls fail with a duplicate script ID
    registering ??= doRegisterContentScripts().finally(() => {
        registering = null;
    });
    return registering;
}

async function doRegisterContentScripts() {
    try {
        await chrome.userScripts.configureWorld({
            csp: "script-src 'self' 'unsafe-eval'",
            messaging: true
        });

        await chrome.userScripts.unregister();
        await chrome.userScripts.register([
            {
                id: "main_world.js",
                allFrames: true,
                matches: ["<all_urls>"],
                runAt: "document_start",
                world: "MAIN",
                js: [{ file: "content/main_world.js" }]
            },
            {
                id: "content.js",
                allFrames: true,
                matches: ["<all_urls>"],
                runAt: "document_idle",
                world: "USER_SCRIPT",
                js: [{ file: "content/content.js" }]
            }
        ]);
    } catch (error: any) {
        if (/is already registered|Duplicate script ID/.test(error?.message)) {
            return;
        }
        console.error("Failed to register user scripts:", error);
        if (!optionsOpened) {
            chrome.runtime.openOptionsPage();
            optionsOpened = true;
        }
    }
}

// Sieve auto update once a week
chrome.alarms.onAlarm.addListener(autoUpdateSieve);
setTimeout(autoUpdateSieve, 20_000);
async function autoUpdateSieve(alarm?: chrome.alarms.Alarm) {
    const ALARM_ID = "alarm-sieve-update";
    if (alarm?.name && alarm.name !== ALARM_ID) return;

    alarm = await chrome.alarms.get(ALARM_ID);
    if (!alarm) {
        await chrome.alarms.create(ALARM_ID, { periodInMinutes: 60 });
    }

    let { sieveUpdateNext } = (await cfg.get("sieveUpdateNext")) || {};
    const now = Date.now();

    if (sieveUpdateNext && sieveUpdateNext <= now) {
        if (cachedPrefs.tls?.autoUpdateSieve) {
            let res = await updateSieve(false);
            if (res?.error) return;
        }
        sieveUpdateNext = 0;
    }

    if (!sieveUpdateNext) {
        cfg.set({ sieveUpdateNext: now + 7 * 24 * 60 * 60 * 1000 });
    }
}

function initTab(sender: chrome.runtime.MessageSender, sendResponse?: (response?: any) => void) {
    const resp = {
        cmd: "hello",
        isIframe: !!sender.frameId,
        disabled: grantsIsBlocked(sender.tab?.url),
        prefs: {
            hz: cachedPrefs.hz,
            sieve: cachedPrefs.sieve,
            tls: cachedPrefs.tls,
            keybindings: cachedPrefs.keybindings,
            grantUrls: cachedPrefs.grantUrls,
            app: { name: manifest.name, version: manifest.version },
            messages: scriptMessages
        }
    };

    if (typeof sendResponse === "function") {
        sendResponse(resp);
    } else if (sender.tab?.id !== undefined) {
        sendTabMessage(sender.tab.id, resp, { frameId: sender.frameId });
    }

    if (sender.frameId && sender.tab?.id !== undefined) {
        sendTabMessage(
            sender.tab.id,
            { cmd: "new_frame", frameId: sender.frameId }, // message to the parent frame
            { frameId: 0 } // target the top-level frame (parent)
        );
    }
}

async function sendStatus(
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void
) {
    const resp = {
        cmd: grantsIsBlocked(sender.tab?.url) ? "disable" : "enable",
        isIframe: !!sender.frameId
    };
    if (typeof sendResponse === "function") {
        sendResponse(resp);
    }
}

async function toggleTab(tab: chrome.tabs.Tab) {
    if (!tab.url) return;
    const toAllow = grantsIsBlocked(tab.url);
    if (toAllow) {
        await grantsRemove(tab.url);
        if (grantsIsBlocked(tab.url)) {
            // still blocked, most probably RegEx is used - should be handled manually
            chrome.tabs.create({ url: "options/options.html#grants" });
            return;
        }
    } else {
        await grantsAdd(tab.url);
    }

    if (tab.id !== undefined) updateBadge(tab.id, tab.url);

    // init/deinit tabs with the same origin
    let origin;
    try {
        origin = new URL(tab.url).origin;
    } catch {
        origin = null;
    }
    if (!origin || origin === "null") return;
    let tabs = (await chrome.tabs.query({ url: origin + "/*" })) || [];
    tabs.forEach((t) => {
        if (t.id !== undefined) {
            sendTabMessage(t.id, {
                cmd: toAllow ? "enable" : "disable"
            });
        }
    });
}

function openUrl(msg: any, sender: chrome.runtime.MessageSender | null) {
    const urls = Array.isArray(msg.url) ? msg.url : [msg.url];
    const active = msg.active !== undefined ? msg.active : !msg.nf;
    for (const url of urls) {
        if (!url || typeof url !== "string") continue;
        if (msg.inWindow) {
            chrome.windows
                .create({
                    type: "popup",
                    url: url,
                    top: msg.top,
                    left: msg.left,
                    width: msg.width,
                    height: msg.height
                })
                .catch(() => {
                    chrome.windows.create({
                        type: "popup",
                        url: url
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

// check if Imagus is disabled on the given URL
function grantsIsBlocked(url?: string): boolean {
    return Grants.isBlocked(url || "", cachedPrefs.grants);
}

// disable Imagus on an elements with the given URL
async function grantUrlAdd(str: any) {
    if (!str) return;
    let { grantUrls } = await cfg.get("grantUrls");
    grantUrls ||= [];

    str = /(!{1,2}):(.+)/.exec(str);
    if (!str) return;
    grantUrls.push({ op: str[1], url: str[2] });
    await updatePrefs({ grantUrls: grantUrls });
    deinitTabs();
}

// disable Imagus on the given URL
async function grantsAdd(url?: string) {
    if (!url) return;
    let origin;
    try {
        origin = new URL(url).origin;
    } catch {
        return;
    }
    if (!origin || origin === "null") return;
    let { grants } = await cfg.get("grants");
    grants ||= [];

    grants.push({ op: "!", url: origin + "/" });
    await updatePrefs({ grants: grants });
}

// enable Imagus on the given URL
async function grantsRemove(url: any) {
    if (!url) return;
    try {
        url = new URL(url);
    } catch {
        return;
    }
    if (!url.host || url.origin === "null") return;
    let { grants } = await cfg.get("grants");
    grants ||= [];

    grants = grants.filter(
        (grant: any) =>
            (grant.url !== url.host + "/" && grant.url !== url.origin + "/") ||
            grant.op.length > 1 ||
            grant.op[0] !== "!"
    );
    await updatePrefs({ grants: grants });
}

function updateBadge(tabId: number, tabUrl?: string) {
    if (!tabUrl) return;
    if (grantsIsBlocked(tabUrl)) {
        chrome.action.setBadgeText({ text: "X", tabId: tabId });
        chrome.action.setBadgeBackgroundColor({ color: "#ff8080ff", tabId: tabId });
        chrome.action.setBadgeTextColor({ color: "#FFF", tabId: tabId });
    } else {
        chrome.action.setBadgeText({ text: "", tabId: tabId });
    }
}

// disable/enable Imagus on icon click
chrome.action.onClicked.addListener(toggleTab);

// update badge on tab update
chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
    if (changeInfo.url) {
        sendTabMessage(tabId, { cmd: grantsIsBlocked(changeInfo.url) ? "disable" : "enable" });
    }

    if (!tab.active) return;
    updateBadge(tabId, tab.url);
});

// update badge on tab activation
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
updatePrefs(null, registerContentScripts);
chrome.runtime.onStartup.addListener(updatePrefs);
chrome.runtime.onInstalled.addListener(function (e) {
    if (e.reason === "update") {
        registerContentScripts();
        if (e.previousVersion === "2026.11.29") {
            cfg.get(["keys", "hz"], async ({ keys, hz }: Record<string, any>) => {
                const patch: Record<string, any> = {};
                if (keys) {
                    keys.hz_fullSpace = "";
                    patch.keys = keys;
                }
                // update hz.toolbarButtons to new default
                if (hz?.toolbarButtons === "XSOCGIRP" || hz?.toolbarButtons === "XSOCTIG#RP") {
                    hz.toolbarButtons = "XSOCFTIG#RP";
                    patch.hz = hz;
                }
                if (Object.keys(patch).length) {
                    await updatePrefs(patch);
                }
            });
        }
    } else if (e.reason === "install") {
        chrome.runtime.openOptionsPage();
    }
});
chrome.runtime.onMessage?.addListener(onMessage);
chrome.runtime.onUserScriptMessage?.addListener(onMessage);

keepAlive();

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

        // Add on-page context menu to ignore elements (if enabled in settings)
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

// this will be used as substitution for XMLHttpRequest
fetch(`${chrome.runtime.getURL("/content/async_request.js")}`)
    .then((r) => r.text())
    .then((text) => {
        asyncRequest = text;
    });
