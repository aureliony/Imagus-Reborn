"use strict";

import { errMsg } from "../common/storage.ts";

export const SMH_RULESET_ID = "smh_rules";

export function createSmhRulesManager() {
    let syncing: Promise<void> | null = null;
    let latestEnabled: boolean | null = null;

    async function applySync(enabled: boolean): Promise<void> {
        const dnr = chrome.declarativeNetRequest;
        if (!dnr?.getEnabledRulesets || !dnr?.updateEnabledRulesets) {
            return;
        }
        try {
            const current = await dnr.getEnabledRulesets();
            const isEnabled = current.includes(SMH_RULESET_ID);
            if (enabled === isEnabled) return;
            await dnr.updateEnabledRulesets(
                enabled
                    ? { enableRulesetIds: [SMH_RULESET_ID] }
                    : { disableRulesetIds: [SMH_RULESET_ID] }
            );
        } catch (error: unknown) {
            console.error("Failed to sync SMH ruleset:", errMsg(error));
        }
    }

    function drain(): Promise<void> {
        const target = latestEnabled;
        if (target === null) return Promise.resolve();
        latestEnabled = null;
        return applySync(target).then(() => {
            if (latestEnabled !== null) return drain();
        });
    }

    return {
        sync(enabled: boolean): Promise<void> {
            // Coalesce overlapping updates while always honoring the latest requested state.
            latestEnabled = enabled;
            syncing ??= drain().finally(() => {
                syncing = null;
            });
            return syncing;
        }
    };
}
