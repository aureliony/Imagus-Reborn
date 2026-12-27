"use strict";

import * as Keybindings from "./keybindings.ts";

export interface MergePrefsResult {
    newPrefs: Record<string, unknown>;
    changes: Record<string, unknown>;
}

/**
 * Merges incoming preferences with stored values and defaults, enforcing types
 * and replacing keybinding overrides wholesale.
 */
export function mergePrefs(
    defaults: Record<string, unknown>,
    storedPrefs: Record<string, unknown>,
    incomingPrefs?: Record<string, unknown> | null,
    cachedPrefs?: Record<string, unknown> | null
): MergePrefsResult {
    const prefs = incomingPrefs || {};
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
                for (const subKey in defObj) {
                    if (
                        mergedObj[subKey] === undefined ||
                        typeof mergedObj[subKey] !== typeof defObj[subKey]
                    ) {
                        mergedObj[subKey] =
                            cachedPrefs?.[key] &&
                            (cachedPrefs[key] as Record<string, unknown>)[subKey] !== undefined
                                ? (cachedPrefs[key] as Record<string, unknown>)[subKey]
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
            if (!cachedPrefs || cachedPrefs[key] !== value) {
                isChanged = true;
            }
            newPrefs[key] = value;
        }
        if (isChanged || storedPrefs[key] === undefined) {
            changes[key] = newPrefs[key];
        }
    }

    return { newPrefs, changes };
}

/**
 * Merges and writes preferences directly to chrome.storage.local from an
 * extension page (Options / SieveUI), without routing through a background RPC.
 */
export async function savePrefsToStorage(incomingPrefs?: Record<string, unknown> | null) {
    const defaults: Record<string, unknown> = await (await fetch("/data/defaults.json")).json();
    const rawStored: Record<string, unknown> = await chrome.storage.local.get(
        Object.keys(defaults)
    );
    const storedPrefs: Record<string, unknown> = {};
    for (const key in rawStored) {
        const raw = rawStored[key];
        if (!raw) continue;
        try {
            storedPrefs[key] = JSON.parse(raw as string);
        } catch {
            // Skip malformed storage entries.
        }
    }
    const { changes } = mergePrefs(defaults, storedPrefs, incomingPrefs);
    if (incomingPrefs?.sieve !== undefined) {
        changes.sieve =
            typeof incomingPrefs.sieve === "string"
                ? JSON.parse(incomingPrefs.sieve)
                : incomingPrefs.sieve;
    }
    const serialized: Record<string, string> = {};
    for (const key in changes) {
        serialized[key] = JSON.stringify(changes[key]);
    }
    await chrome.storage.local.set(serialized);
}
