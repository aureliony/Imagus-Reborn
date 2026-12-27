import assert from "node:assert/strict";
import test from "node:test";
import { SMH_RULESET_ID, createSmhRulesManager } from "../../src/background/smh-rules.ts";
import { loadServiceWorker } from "../helpers/load-service-worker.ts";

test("createSmhRulesManager toggles ruleset only when state differs and coalesces concurrent syncs", async () => {
    const origChrome = (globalThis as Record<string, unknown>).chrome;
    const enabled = new Set<string>();
    const calls: Array<{ enableRulesetIds?: string[]; disableRulesetIds?: string[] }> = [];
    let releaseGet: () => void = () => {};
    const getGate = new Promise<void>((resolve) => {
        releaseGet = resolve;
    });

    (globalThis as Record<string, unknown>).chrome = {
        declarativeNetRequest: {
            getEnabledRulesets: async () => {
                await getGate;
                return [...enabled];
            },
            updateEnabledRulesets: async (opts: {
                enableRulesetIds?: string[];
                disableRulesetIds?: string[];
            }) => {
                calls.push(opts);
                for (const id of opts.enableRulesetIds ?? []) enabled.add(id);
                for (const id of opts.disableRulesetIds ?? []) enabled.delete(id);
            }
        }
    };

    try {
        const manager = createSmhRulesManager();
        const p1 = manager.sync(true);
        const p2 = manager.sync(false);
        const p3 = manager.sync(true);
        releaseGet();
        await Promise.all([p1, p2, p3]);

        assert.deepEqual(calls, [{ enableRulesetIds: [SMH_RULESET_ID] }]);
        assert.equal(enabled.has(SMH_RULESET_ID), true);

        await manager.sync(true);
        assert.equal(calls.length, 1);

        await manager.sync(false);
        assert.deepEqual(calls, [
            { enableRulesetIds: [SMH_RULESET_ID] },
            { disableRulesetIds: [SMH_RULESET_ID] }
        ]);
        assert.equal(enabled.has(SMH_RULESET_ID), false);
    } finally {
        if (origChrome === undefined) {
            delete (globalThis as Record<string, unknown>).chrome;
        } else {
            (globalThis as Record<string, unknown>).chrome = origChrome;
        }
    }
});

test("createSmhRulesManager handles missing API and rejected promises without throwing", async () => {
    const origChrome = (globalThis as Record<string, unknown>).chrome;
    const origError = console.error;
    const logged: unknown[][] = [];
    console.error = (...args: unknown[]) => logged.push(args);

    try {
        (globalThis as Record<string, unknown>).chrome = {};
        const manager = createSmhRulesManager();
        await manager.sync(true);

        (globalThis as Record<string, unknown>).chrome = {
            declarativeNetRequest: {
                getEnabledRulesets: async () => {
                    throw new Error("boom");
                },
                updateEnabledRulesets: async () => {}
            }
        };
        await manager.sync(true);
        assert.equal(logged.length, 1);
    } finally {
        console.error = origError;
        if (origChrome === undefined) {
            delete (globalThis as Record<string, unknown>).chrome;
        } else {
            (globalThis as Record<string, unknown>).chrome = origChrome;
        }
    }
});

test("service worker syncs smh_rules on startup, update, and hz storage changes (not grants-only)", async () => {
    const enabled = new Set<string>();
    const updates: Array<{ enableRulesetIds?: string[]; disableRulesetIds?: string[] }> = [];
    const { sw, events, defaults } = await loadServiceWorker({
        declarativeNetRequest: {
            getEnabledRulesets: async () => [...enabled],
            updateEnabledRulesets: async (opts) => {
                updates.push(opts);
                for (const id of opts.enableRulesetIds ?? []) enabled.add(id);
                for (const id of opts.disableRulesetIds ?? []) enabled.delete(id);
            }
        }
    });

    const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(plain(updates), [{ enableRulesetIds: [SMH_RULESET_ID] }]);

    // Grants-only storage change must not churn DNR rules.
    events.storageOnChanged.fire({ grants: { newValue: "[]" } }, "local");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(updates.length, 1);

    // Turning nativeSmhRules off via updatePrefs disables the ruleset.
    await sw.updatePrefs({
        hz: { ...(defaults.hz as Record<string, unknown>), nativeSmhRules: false }
    });
    assert.deepEqual(plain(updates), [
        { enableRulesetIds: [SMH_RULESET_ID] },
        { disableRulesetIds: [SMH_RULESET_ID] }
    ]);

    // Simulate extension update resetting manifest ruleset state back to enabled.
    enabled.add(SMH_RULESET_ID);
    events.onInstalled.fire({ reason: "update" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(enabled.has(SMH_RULESET_ID), false);
    assert.equal(updates.length, 3);
});
