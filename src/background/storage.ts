"use strict";

export interface ServiceGrant {
    op: string;
    url: string | RegExp;
}

export interface ServiceSieveRule {
    link?: string | RegExp;
    img?: string | RegExp;
    to?: string | string[];
    res?: string | number | boolean | RegExp | RegExp[];
    off?: boolean;
    dc?: number;
    note?: string;
    [key: string]: unknown;
}

export interface ServicePrefs {
    hz?: {
        grantUrlsEnabled?: boolean;
        saveDir?: string;
        toolbarButtons?: string;
        [key: string]: unknown;
    };
    tls?: {
        autoUpdateSieve?: boolean;
        [key: string]: unknown;
    };
    sieve?: ServiceSieveRule[];
    grants?: ServiceGrant[];
    grantUrls?: ServiceGrant[];
    keybindings?: unknown;
    [key: string]: unknown;
}

export interface ServiceRuntimeState {
    cachedSieveRes: unknown[];
    cachedPrefs: ServicePrefs;
    asyncRequest: string;
}

export function createRuntimeState(): ServiceRuntimeState {
    return {
        cachedSieveRes: [],
        cachedPrefs: {},
        asyncRequest: ""
    };
}

export function errMsg(error: unknown): string {
    return error instanceof Error
        ? error.message
        : String((error as { message?: unknown })?.message ?? error);
}

export const cfg = {
    sessionGet: (
        keys?: string | string[] | Record<string, unknown> | null,
        callback?: (items: Record<string, unknown>) => void
    ) => {
        return callback
            ? chrome.storage.session.get(keys, callback)
            : chrome.storage.session.get(keys);
    },
    sessionSet: (items: Record<string, unknown>) => {
        return chrome.storage.session.set(items);
    },
    sessionRemove: (keys: string | string[]) => {
        return chrome.storage.session.remove(keys);
    },
    async get(
        keys?: string | string[] | Record<string, unknown> | null,
        callback?: (items: Record<string, unknown>) => void
    ): Promise<Record<string, unknown>> {
        const items: Record<string, unknown> = await chrome.storage.local.get(keys);
        for (const key in items) {
            try {
                if (!items[key]) throw new Error();
                items[key] = JSON.parse(items[key] as string);
            } catch {
                delete items[key];
            }
        }
        callback?.(items);
        return items;
    },
    async set(items: Record<string, unknown>, callback?: () => void): Promise<void> {
        for (const key in items) {
            items[key] = JSON.stringify(items[key]);
        }
        await chrome.storage.local.set(items);
        callback?.();
    },
    async remove(keys: string | string[]): Promise<void> {
        return chrome.storage.local.remove(keys);
    }
};
