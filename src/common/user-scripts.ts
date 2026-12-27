"use strict";

import { errMsg } from "./storage.ts";

export function createUserScriptRegistrar(options?: { openOptionsOnError?: boolean }) {
    const openOptionsOnError = options?.openOptionsOnError ?? true;
    let optionsOpened = false;
    let registering: Promise<void> | null = null;

    async function doRegisterContentScripts(): Promise<void> {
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
        } catch (error: unknown) {
            if (/is already registered|Duplicate script ID/.test(errMsg(error))) {
                return;
            }
            console.error("Failed to register user scripts:", error);
            if (openOptionsOnError && !optionsOpened) {
                chrome.runtime.openOptionsPage();
                optionsOpened = true;
            }
        }
    }

    return function registerContentScripts(): Promise<void> {
        // Overlapping unregister/register calls fail with a duplicate script ID.
        registering ??= doRegisterContentScripts().finally(() => {
            registering = null;
        });
        return registering;
    };
}
