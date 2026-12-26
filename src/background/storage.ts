"use strict";

import type { GrantRule, HzConfig, RawSieveRule } from "../types/config.ts";

export interface ServicePrefs {
    hz?: HzConfig;
    tls?: {
        autoUpdateSieve?: boolean;
        [key: string]: unknown;
    };
    sieve?: RawSieveRule[];
    grants?: GrantRule[];
    grantUrls?: GrantRule[];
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
    async get(
        keys?: string | string[] | Record<string, unknown> | null,
        callback?: (items: Record<string, unknown>) => void
    ): Promise<Record<string, unknown>> {
        const items: Record<string, unknown> = await chrome.storage.local.get(keys);
        for (const key in items) {
            const raw = items[key];
            if (!raw) {
                delete items[key];
                continue;
            }
            try {
                items[key] = JSON.parse(raw as string);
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
