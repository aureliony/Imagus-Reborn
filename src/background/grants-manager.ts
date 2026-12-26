"use strict";

import { isBlocked as isGrantBlocked } from "../common/grants.ts";
import type { GrantRule } from "../types/config.ts";
import { cfg } from "./storage.ts";
import type { ServiceRuntimeState } from "./storage.ts";

export function normalizeStoredGrants(
    rawGrants: unknown,
    onInvalid?: (url: string | RegExp, error: unknown) => void
): GrantRule[] {
    if (!Array.isArray(rawGrants) || rawGrants.length === 0) return [];
    const processed: GrantRule[] = [];
    for (let index = 0; index < rawGrants.length; ++index) {
        const entry = rawGrants[index] as GrantRule;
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
    updatePrefs,
    deinitTabs
}: {
    state: ServiceRuntimeState;
    updatePrefs: (prefs?: Record<string, unknown> | null) => Promise<void>;
    deinitTabs: () => Promise<void>;
}) {
    function isBlocked(url?: string): boolean {
        return isGrantBlocked(url || "", state.cachedPrefs.grants);
    }

    async function addGrantUrl(str: string | null | undefined): Promise<void> {
        if (!str) return;
        const stored = (await cfg.get("grantUrls")) as { grantUrls?: GrantRule[] };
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
        const stored = (await cfg.get("grants")) as { grants?: GrantRule[] };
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
        const stored = (await cfg.get("grants")) as { grants?: GrantRule[] };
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
