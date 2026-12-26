"use strict";

import type { AppConfig, BuildNodeSpec, KeyboardLikeEvent } from "../types/config.ts";
import type {
    BackgroundCommand,
    BackgroundRequest,
    BackgroundResponseMap
} from "../types/messages.ts";

// Function-compiled sieve rules resolve these bindings in the isolated global scope.
export let cfg: AppConfig;
export function setCfg(val: AppConfig): void {
    cfg = val;
    globalThis.cfg = val;
}

window.catchEvent = {};
export const app: Record<string, unknown> = {};
export const platform: "firefox" | "chrome" = navigator.userAgent.includes("Firefox")
    ? "firefox"
    : "chrome";
const isExtensionPage =
    typeof location !== "undefined" && location.protocol.endsWith("-extension:");

export function getMainWorldVar(path: string | Array<string | number>): unknown {
    if (typeof document === "undefined") return undefined;
    const isValidString = typeof path === "string" && path.length > 0;
    const isValidArray =
        Array.isArray(path) &&
        path.length > 0 &&
        path.every((segment) => typeof segment === "string" || typeof segment === "number");
    if (!isValidString && !isValidArray) return undefined;

    const root = document.documentElement;
    if (!root) return undefined;

    const EVENT_NAME = "imagus-get-main-var";
    const REQ_ATTR = "data-imagus-var-req";
    const RES_ATTR = "data-imagus-var-res";

    root.removeAttribute(RES_ATTR);
    root.setAttribute(REQ_ATTR, JSON.stringify(path));
    try {
        document.dispatchEvent(new Event(EVENT_NAME));
        const raw = root.getAttribute(RES_ATTR);
        return raw !== null ? JSON.parse(raw) : undefined;
    } catch {
        return undefined;
    } finally {
        root.removeAttribute(REQ_ATTR);
        root.removeAttribute(RES_ATTR);
    }
}

export function buildNodes(
    element: Element | null | undefined,
    nodes: Array<BuildNodeSpec | string | null | undefined | false>
): Element | undefined {
    if (!element || !Array.isArray(nodes)) {
        return;
    }

    if (!nodes.length) {
        return element;
    }

    const doc = element.ownerDocument;
    const fragment = doc.createDocumentFragment();

    for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index];
        if (!node) continue;

        if (typeof node !== "string") {
            const element = doc.createElement(node.tag);

            if (node.attrs) {
                for (const attr in node.attrs) {
                    if (attr === "style") {
                        element.style.cssText = String(node.attrs[attr] ?? "");
                    } else if (node.attrs[attr] !== undefined) {
                        element.setAttribute(attr, String(node.attrs[attr]));
                    }
                }
            }

            if (node.nodes) {
                buildNodes(element, node.nodes);
            } else if (node.text) {
                element.textContent = node.text;
            }

            fragment.appendChild(element);
        } else {
            fragment.appendChild(doc.createTextNode(node));
        }
    }

    if (fragment.childNodes.length) {
        element.appendChild(fragment);
    }

    return element;
}

function isContextInvalidatedError(err: unknown): boolean {
    return (
        typeof err === "object" &&
        err !== null &&
        "message" in err &&
        typeof (err as { message?: unknown }).message === "string" &&
        (err as { message: string }).message.includes("Extension context invalidated")
    );
}

export function sendRuntimeMessage(
    message: unknown,
    callback?: (response: unknown) => void
): Promise<unknown> | void {
    if (!chrome.runtime?.sendMessage) return undefined;
    try {
        const res =
            callback !== undefined
                ? chrome.runtime.sendMessage(message, callback)
                : chrome.runtime.sendMessage(message);
        if (res && typeof res.catch === "function") {
            return res.catch((err) => {
                if (isContextInvalidatedError(err)) return undefined;
                throw err;
            });
        }
        return res;
    } catch (err) {
        if (isContextInvalidatedError(err)) return undefined;
        throw err;
    }
}

export function sendCommand<K extends BackgroundCommand>(
    message: Extract<BackgroundRequest, { cmd: K }>,
    callback?: (response: BackgroundResponseMap[K]) => void
): Promise<BackgroundResponseMap[K] | undefined> | void {
    return sendRuntimeMessage(
        message,
        callback as ((response: unknown) => void) | undefined
    ) as Promise<BackgroundResponseMap[K] | undefined> | void;
}

const useUserScriptPort = !isExtensionPage && (platform === "firefox" || !chrome.runtime.onMessage);

// Port handling
export const Port: {
    port: chrome.runtime.Port | null;
    listener: ((message: unknown) => void) | null;
    connect(): void;
    listen(callback?: ((message: unknown) => void) | null): void;
    send(message: unknown, callback?: (response: unknown) => void): Promise<unknown>;
} = {
    port: null,
    listener: null,

    connect: function () {
        if (this.port || !chrome.runtime?.connect) return;
        try {
            this.port = chrome.runtime.connect({ name: "imagus" });
            this.port.onDisconnect.addListener(() => {
                this.port = null;
                if (this.listener && chrome.runtime?.id) {
                    setTimeout(() => {
                        if (this.listener && !this.port && chrome.runtime?.id) {
                            Port.connect();
                        }
                    }, 500);
                }
            });
            if (this.listener) {
                this.port.onMessage.addListener(this.listener);
            }
        } catch {
            this.port = null;
        }
    },

    listen: function (callback?: ((message: unknown) => void) | null) {
        try {
            if (this.listener) {
                chrome.runtime.onMessage?.removeListener(this.listener);
                this.port?.onMessage?.removeListener(this.listener);
            }

            if (typeof callback === "function") {
                this.listener = callback;
                if (useUserScriptPort) {
                    if (!this.port) {
                        this.connect();
                    } else {
                        this.port.onMessage.addListener(this.listener);
                    }
                } else {
                    chrome.runtime.onMessage?.addListener(this.listener);
                }
            } else {
                this.listener = null;
            }
        } catch (err) {
            if (!isContextInvalidatedError(err)) throw err;
            this.listener = null;
        }
    },

    // Note: when Port.listener (content scripts) or callback is provided, Chrome MV3
    // routes the response to that callback and sendMessage returns undefined instead of a Promise.
    send: async function (message: unknown, callback?: (response: unknown) => void) {
        if (Port.listener || callback) {
            return sendRuntimeMessage(message, callback || Port.listener || undefined);
        } else {
            return sendRuntimeMessage(message);
        }
    }
};

if (useUserScriptPort) {
    Port.connect();
}

export async function readCfg() {
    const resp = await sendCommand({
        cmd: "cfg_get",
        keys: [
            "hz",
            "keybindings",
            "keys",
            "tls",
            "grants",
            "grantUrls",
            "sieve",
            "sieveUpdateLast",
            "sieveRepository"
        ]
    });

    if (!resp?.cfg) return;
    setCfg(resp.cfg as AppConfig);
}

export const shortcut: {
    keys1: Record<number, string>;
    keys2: Record<number, string>;
    isModifier(e: KeyboardLikeEvent): boolean;
    chord(e: KeyboardLikeEvent): string;
    key(e: KeyboardLikeEvent, simple?: boolean): string[];
} = {
    keys1: {
        8: "BS",
        9: "Tab",
        13: "Enter",
        27: "Esc",
        32: "Space",
        45: "Ins",
        46: "Del",
        96: "0",
        97: "1",
        98: "2",
        99: "3",
        100: "4",
        101: "5",
        102: "6",
        103: "7",
        104: "8",
        105: "9",
        106: "*",
        107: "+",
        109: "-",
        110: ".",
        111: "/",
        173: "-",
        186: ";",
        187: "=",
        188: ",",
        189: "-",
        190: ".",
        191: "/",
        192: "`",
        219: "[",
        220: "\\",
        221: "]",
        222: "'",
        112: "F1",
        113: "F2",
        114: "F3",
        115: "F4",
        116: "F5",
        117: "F6",
        118: "F7",
        119: "F8",
        120: "F9",
        121: "F10",
        122: "F11",
        123: "F12"
    },
    keys2: {
        16: "shift",
        17: "ctrl",
        18: "alt",
        33: "PgUp",
        34: "PgDn",
        35: "End",
        36: "Home",
        37: "Left",
        38: "Up",
        39: "Right",
        40: "Down"
    },
    isModifier: function (event: KeyboardLikeEvent) {
        return event.which > 15 && event.which < 19;
    },
    // Returns the event's chord in the canonical form used by common/keybindings.js
    // (e.g., "ctrl+shift+O"), or "" for a press of a modifier or Meta key by itself.
    chord: function (event: KeyboardLikeEvent) {
        if (this.isModifier(event) || [91, 92, 93, 224].includes(event.which)) return "";
        const [keyName] = this.key(event);
        if (!keyName) return "";
        return (
            (event.ctrlKey ? "ctrl+" : "") +
            (event.shiftKey ? "shift+" : "") +
            (event.altKey ? "alt+" : "") +
            (event.metaKey ? "meta+" : "") +
            keyName
        );
    },
    key: function (event: KeyboardLikeEvent, simple?: boolean) {
        const mod =
            (event.ctrlKey && event.keyCode !== 17 ? "ctrl+" : "") +
            (event.shiftKey && event.keyCode !== 16 ? "shift+" : "") +
            (event.altKey && event.keyCode !== 18 ? "alt+" : "");

        if (event.button !== undefined && [1, 3, 4].includes(event.button)) {
            const buttonKey = "M" + event.button;
            return [buttonKey, mod + buttonKey];
        }

        if (simple && event.which < 47 && !this.keys1[event.which]) {
            return [];
        }

        const keyName =
            this.keys1[event.which] ||
            (!simple && this.keys2[event.which]) ||
            String.fromCharCode(event.which).toUpperCase();
        return [keyName, mod + keyName];
    }
};
