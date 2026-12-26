"use strict";

import { Grants } from "../common/grants.ts";
import type { ServiceGrant, ServiceRuntimeState, cfg as StorageCfg } from "./storage.ts";

export function normalizeStoredGrants(
    rawGrants: unknown,
    onInvalid?: (url: string | RegExp, error: unknown) => void
): ServiceGrant[] {
    if (!Array.isArray(rawGrants) || rawGrants.length === 0) return [];
    const processed: ServiceGrant[] = [];
    for (let index = 0; index < rawGrants.length; ++index) {
        const entry = rawGrants[index] as ServiceGrant;
        if (entry.op && entry.op !== ";") {
            let url = entry.url;
            if (entry.op.length === 2) {
                try {
                    url = RegExp(String(url), "i");
                } catch (error: unknown) {
                    onInvalid?.(url, error);
                    continue;
                }
            }
            processed.push({ op: entry.op, url });
        }
    }
    return processed;
}

export function createGrantsManager({
    state,
    cfg,
    updatePrefs,
    deinitTabs
}: {
    state: ServiceRuntimeState;
    cfg: typeof StorageCfg;
    updatePrefs: (prefs?: Record<string, unknown> | null) => Promise<void>;
    deinitTabs: () => Promise<void>;
}) {
    function isBlocked(url?: string): boolean {
        return Grants.isBlocked(url || "", state.cachedPrefs.grants);
    }

    async function addGrantUrl(str: string | null | undefined): Promise<void> {
        if (!str) return;
        const stored = (await cfg.get("grantUrls")) as { grantUrls?: ServiceGrant[] };
        const grantUrls = stored.grantUrls ?? [];

        const match = /(!{1,2}):(.+)/.exec(str);
        if (!match) return;
        grantUrls.push({ op: match[1], url: match[2] });
        await updatePrefs({ grantUrls });
        deinitTabs();
    }

    async function addOriginGrant(url?: string): Promise<void> {
        if (!url) return;
        let origin: string;
        try {
            origin = new URL(url).origin;
        } catch {
            return;
        }
        if (!origin || origin === "null") return;
        const stored = (await cfg.get("grants")) as { grants?: ServiceGrant[] };
        const grants = stored.grants ?? [];

        grants.push({ op: "!", url: origin + "/" });
        await updatePrefs({ grants });
    }

    async function removeOriginGrant(url: string | URL | null | undefined): Promise<void> {
        if (!url) return;
        let parsed: URL;
        try {
            parsed = new URL(url);
        } catch {
            return;
        }
        if (!parsed.host || parsed.origin === "null") return;
        const stored = (await cfg.get("grants")) as { grants?: ServiceGrant[] };
        let grants = stored.grants ?? [];

        grants = grants.filter(
            (grant) =>
                (grant.url !== parsed.host + "/" && grant.url !== parsed.origin + "/") ||
                grant.op.length > 1 ||
                grant.op[0] !== "!"
        );
        await updatePrefs({ grants });
    }

    return {
        isBlocked,
        addGrantUrl,
        addOriginGrant,
        removeOriginGrant
    };
}
