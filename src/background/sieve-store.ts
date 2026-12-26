"use strict";

import { errMsg } from "./storage.ts";
import type { ServiceRuntimeState, ServiceSieveRule, cfg as StorageCfg } from "./storage.ts";

export function mergeSieveRules(
    curSieve: Record<string, ServiceSieveRule> | undefined,
    newSieve: Record<string, ServiceSieveRule>,
    updateState?: boolean
): Record<string, ServiceSieveRule> {
    if (!curSieve) return newSieve;
    const merged: Record<string, ServiceSieveRule> = {};
    // Keep custom rules starting with "_".
    for (const key in curSieve) {
        if (key.startsWith("_")) {
            merged[key] = curSieve[key];
        }
    }
    // Add new and updated rules.
    for (const key in newSieve) {
        merged[key] ||= newSieve[key];
    }
    // Copy disabled state for existing rules; drop all other removed rules.
    for (const key in curSieve) {
        if (merged[key] && !updateState) {
            merged[key].off = curSieve[key].off;
        }
    }
    return merged;
}

export interface CompiledSieveResult {
    cachedSieve: ServiceSieveRule[];
    cachedSieveRes: unknown[];
    disabledRules: string[];
    errors: Array<{ ruleName: string; rule: ServiceSieveRule; error: unknown }>;
}

export function compileSieveRules(newSieve: unknown): CompiledSieveResult {
    const sieveMap = (
        typeof newSieve === "string" ? JSON.parse(newSieve) : JSON.parse(JSON.stringify(newSieve))
    ) as Record<string, ServiceSieveRule>;
    const cachedSieve: ServiceSieveRule[] = [];
    const cachedSieveRes: unknown[] = [];
    const disabledRules: string[] = [];
    const errors: Array<{ ruleName: string; rule: ServiceSieveRule; error: unknown }> = [];

    for (const ruleName in sieveMap) {
        const rule = sieveMap[ruleName];
        if ((!rule.link && !rule.img) || (rule.img && !rule.to && !rule.res)) continue;
        if (rule.off) {
            disabledRules.push(ruleName);
            continue;
        }
        try {
            if (typeof rule.res === "string" && rule.res) {
                if (rule.res.startsWith(":\n")) {
                    cachedSieveRes[cachedSieve.length] = rule.res.slice(2);
                    rule.res = 1;
                } else {
                    if (rule.res.indexOf("\n") > -1) {
                        const lines = rule.res.split(/\n+/);
                        rule.res = RegExp(lines[0], "i");
                        if (lines[1]) rule.res = [rule.res, RegExp(lines[1], "i")];
                    } else {
                        rule.res = RegExp(rule.res, "i");
                    }
                    cachedSieveRes[cachedSieve.length] = rule.res;
                    rule.res = true;
                }
            }
        } catch (error) {
            errors.push({ ruleName, rule, error });
            continue;
        }
        if (
            typeof rule.to === "string" &&
            rule.to.indexOf("\n") > 0 &&
            rule.to.indexOf(":\n") !== 0
        ) {
            rule.to = rule.to.split("\n");
        }
        delete rule.note;
        cachedSieve.push(rule);
    }

    return { cachedSieve, cachedSieveRes, disabledRules, errors };
}

export function cacheSieve(state: ServiceRuntimeState, newSieve: unknown): void {
    const compiled = compileSieveRules(newSieve);
    for (const ruleName of compiled.disabledRules) {
        console.info(ruleName + " is off");
    }
    for (const entry of compiled.errors) {
        if (typeof entry.error === "object") console.error(entry.ruleName, entry.rule, entry.error);
        else console.info(entry.error);
    }
    state.cachedSieveRes = compiled.cachedSieveRes;
    state.cachedPrefs.sieve = compiled.cachedSieve;
}

export async function updateSieve(
    deps: {
        cfg: typeof StorageCfg;
        manifestName: string;
        updatePrefs: (prefs?: Record<string, unknown> | null) => Promise<void>;
        deinitTabs: () => Promise<void>;
    },
    local?: boolean,
    updateState?: boolean
): Promise<{ updated_sieve?: Record<string, ServiceSieveRule>; error?: string }> {
    const { sieve: curSieve, sieveRepository: sieveRepoUrl } = (await deps.cfg.get([
        "sieveRepository",
        "sieve"
    ])) as { sieve?: Record<string, ServiceSieveRule>; sieveRepository?: string };
    local = local || !sieveRepoUrl;

    try {
        const response = await fetch(local ? "/data/sieve.json" : sieveRepoUrl!);
        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }

        const fetched = (await response.json()) as Record<string, ServiceSieveRule>;
        const newSieve = mergeSieveRules(curSieve, fetched, updateState);
        await deps.updatePrefs({ sieve: newSieve });
        if (!local) {
            await deps.cfg.set({ sieveUpdateLast: Date.now() });
        }
        deps.deinitTabs();
        console.info(
            deps.manifestName +
                ": Sieve updated from " +
                (local ? "local" : "remote") +
                " repository."
        );
        return { updated_sieve: newSieve };
    } catch (error: unknown) {
        console.warn(
            deps.manifestName +
                ": Sieve failed to update from " +
                (local ? "local" : "remote") +
                " repository! | ",
            errMsg(error)
        );

        if (!local) {
            const data = await deps.cfg.get("sieve");
            if (!data.sieve) {
                return updateSieve(deps, true);
            }
        }

        return { error: "Error. " + errMsg(error) };
    }
}

export function createAutoUpdateSieve(deps: {
    cfg: typeof StorageCfg;
    state: ServiceRuntimeState;
    updateSieve: (local?: boolean) => Promise<{ error?: string }>;
}) {
    return async function autoUpdateSieve(alarm?: chrome.alarms.Alarm) {
        const alarmId = "alarm-sieve-update";
        if (alarm?.name && alarm.name !== alarmId) return;

        alarm = await chrome.alarms.get(alarmId);
        if (!alarm) {
            await chrome.alarms.create(alarmId, { periodInMinutes: 60 });
        }

        let { sieveUpdateNext } = ((await deps.cfg.get("sieveUpdateNext")) || {}) as {
            sieveUpdateNext?: number;
        };
        const now = Date.now();

        if (sieveUpdateNext && sieveUpdateNext <= now) {
            if (deps.state.cachedPrefs.tls?.autoUpdateSieve) {
                const res = await deps.updateSieve(false);
                if (res?.error) return;
            }
            sieveUpdateNext = 0;
        }

        if (!sieveUpdateNext) {
            deps.cfg.set({ sieveUpdateNext: now + 7 * 24 * 60 * 60 * 1000 });
        }
    };
}
