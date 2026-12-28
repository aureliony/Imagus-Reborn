import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { loadServiceWorker, captureUnhandledRejections } from "../helpers/load-service-worker.ts";
import { hashSieveSource } from "../../src/common/sieve-hash.ts";

const defaults = JSON.parse(
    fs.readFileSync(new URL("../../src/data/defaults.json", import.meta.url), "utf8")
) as Record<string, Record<string, unknown>>;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

interface SwReply {
    m?: unknown;
    isIframe?: boolean;
    disabled?: boolean;
    prefs?: { sieve?: unknown[] };
    params?: { rule?: { req_res?: unknown; req_res_async?: boolean } };
    cmd?: string;
    error?: string;
    code?: string;
}

test("resolve() handles direct image Content-Type without unhandled rejection", async () => {
    const { sw } = await loadServiceWorker({
        fetchImpl: async (url) => {
            if (url.endsWith("/defaults.json")) {
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            return { ok: true, headers: { get: () => "image/jpeg" }, text: async () => "" };
        }
    });
    sw.cachedPrefs.sieve = [{ res: true }];
    const replies: SwReply[] = [];
    const rejections = await captureUnhandledRejections(async () => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "https://example.com/photo.jpg",
                params: {
                    rule: { id: 0, loop_param: "link" },
                    length: 1,
                    0: "https://example.com/photo.jpg"
                }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp as SwReply)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, "https://example.com/photo.jpg");
    assert.equal(
        rejections.length,
        0,
        `Unexpected unhandled rejection: ${rejections.map((e) => (e as Error)?.message).join("; ")}`
    );
});

test("resolve() preserves literal $ anchor in sieve res regex", async () => {
    const { sw } = await loadServiceWorker({
        fetchImpl: async (url) => {
            if (url.endsWith("/defaults.json")) {
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            return {
                ok: true,
                headers: { get: () => "text/html" },
                text: async () => "https://cdn.example.com/img/abc123.jpg"
            };
        }
    });
    sw.cachedPrefs.sieve = [{ res: true }];
    sw.cachedSieveRes[0] = [/(https:\/\/cdn\.example\.com\/img\/[a-z0-9]+\.jpg$)/i];
    const replies: SwReply[] = [];
    await captureUnhandledRejections(async () => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "https://example.com/page",
                params: {
                    rule: { id: 0, loop_param: "link" },
                    length: 2,
                    0: "https://example.com/page",
                    1: "abc123"
                }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp as SwReply)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, "https://cdn.example.com/img/abc123.jpg");
});

test("updatePrefs preserves falsy primitive top-level prefs", async () => {
    const { sw } = await loadServiceWorker({
        storageData: { tls: JSON.stringify({ opzoom: true }) }
    });
    await sw.updatePrefs({ tls: { opzoom: false } });
    assert.equal((sw.cachedPrefs.tls as { opzoom?: boolean }).opzoom, false);
});

test("resolve() handles empty or whitespace-only URL without throwing", async () => {
    const { sw } = await loadServiceWorker();
    sw.cachedPrefs.sieve = [{ res: true }];
    const replies: SwReply[] = [];
    assert.doesNotThrow(() => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "   ",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "   " }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp as SwReply)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, null);
});

test("resolve() tolerates malformed percent-encoding when rule.dc is enabled", async () => {
    const { sw } = await loadServiceWorker({
        fetchImpl: async (url) => {
            if (url.endsWith("/defaults.json")) {
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            return {
                ok: true,
                headers: { get: () => "text/html" },
                text: async () => `<a href="https://example.com/100%">img</a>`
            };
        }
    });
    sw.cachedPrefs.sieve = [{ res: true, dc: 1 }];
    sw.cachedSieveRes[0] = /href="([^"]+)"/i;
    const replies: SwReply[] = [];
    await captureUnhandledRejections(async () => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "https://example.com/page",
                params: {
                    rule: { id: 0, loop_param: "link" },
                    length: 1,
                    0: "https://example.com/page"
                }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp as SwReply)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, "https://example.com/100%");
});

test("resolve() handles sieve res regex without a capturing group", async () => {
    const { sw } = await loadServiceWorker({
        fetchImpl: async (url) => {
            if (url.endsWith("/defaults.json")) {
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            return {
                ok: true,
                headers: { get: () => "text/html" },
                text: async () => `<img src="https://example.com/a.jpg">`
            };
        }
    });
    sw.cachedPrefs.sieve = [{ res: true }];
    sw.cachedSieveRes[0] = /https:\/\/example\.com\/a\.jpg/i;
    const replies: SwReply[] = [];
    await captureUnhandledRejections(async () => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "https://example.com/page",
                params: {
                    rule: { id: 0, loop_param: "link" },
                    length: 1,
                    0: "https://example.com/page"
                }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp as SwReply)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, "https://example.com/a.jpg");
});

test("resolve() preserves origin when base URL has no trailing slash", async () => {
    const { sw } = await loadServiceWorker({
        fetchImpl: async (url) => {
            if (url.endsWith("/defaults.json")) {
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            return {
                ok: true,
                headers: { get: () => "text/html" },
                text: async () => `<img src="foo/bar.jpg">`
            };
        }
    });
    sw.cachedPrefs.sieve = [{ res: true }];
    sw.cachedSieveRes[0] = /src="([^"]+)"/i;
    const replies: SwReply[] = [];
    await captureUnhandledRejections(async () => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "https://example.com",
                params: {
                    rule: { id: 0, loop_param: "link" },
                    length: 1,
                    0: "https://example.com"
                }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp as SwReply)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, "https://example.com/foo/bar.jpg");
});

test("onMessage returns false for fire-and-forget commands and allowlists get_file", async () => {
    const { sw } = await loadServiceWorker({
        fetchImpl: async (url) => {
            if (url.endsWith("/lib/videojs_mod.js")) {
                throw new Error("missing file");
            }
            if (url.endsWith("/defaults.json")) {
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            return {
                ok: true,
                text: async () => "",
                json: async () => ({}),
                headers: { get: () => "text/plain" }
            };
        }
    });

    assert.equal(
        sw.onMessage(
            { cmd: "history", url: "https://example.com" },
            { url: "https://example.com", tab: { id: 1 } },
            () => {}
        ),
        false
    );
    for (const cmd of ["deinit_tabs", "loadScripts", "savePrefs", "update_sieve"]) {
        assert.equal(
            sw.onMessage({ cmd }, { url: "https://example.com", tab: { id: 1 } }, () => {}),
            false
        );
        assert.equal(
            sw.onUserScriptMessage(
                { cmd },
                { url: "https://example.com", tab: { id: 1 } },
                () => {}
            ),
            false
        );
    }
    for (const cmd of ["get_status", "cfg_get", "cfg_del", "getLocaleList"]) {
        assert.equal(
            sw.onUserScriptMessage(
                { cmd },
                { url: "chrome-extension://test-id/options/options.html", id: "test-id" },
                () => {}
            ),
            false
        );
    }
    assert.equal(
        sw.onMessage(
            { cmd: "get_file", file: "content/styles.css" },
            { url: "https://example.com", tab: { id: 1 } },
            () => {}
        ),
        false
    );

    const replies: unknown[] = [];
    let ret: boolean | undefined;
    const rejections = await captureUnhandledRejections(async () => {
        ret = sw.onMessage(
            { cmd: "get_file", file: "lib/videojs_mod.js" },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp)
        );
    });
    assert.equal(ret, true);
    assert.equal(rejections.length, 0);
    assert.deepEqual(replies, [null]);
});

test("cacheSieve() logs disabled rules with console.info instead of console.error", async () => {
    const infoCalls: unknown[][] = [];
    const errorCalls: unknown[][] = [];
    const { sw } = await loadServiceWorker({
        consoleImpl: {
            info: (...args: unknown[]) => infoCalls.push(args),
            warn: () => {},
            error: (...args: unknown[]) => errorCalls.push(args),
            log: () => {}
        }
    });

    infoCalls.length = 0;
    errorCalls.length = 0;

    sw.cacheSieve({
        DISABLED_rule: {
            link: "^site-a\\.example/",
            off: 1
        },
        ENABLED_rule: {
            link: "^example\\.com/",
            to: "https://example.com/$1"
        }
    });

    assert.equal(errorCalls.length, 0);
    assert.deepEqual(infoCalls, [["DISABLED_rule is off"]]);
    const sieve = sw.cachedPrefs.sieve as Array<{ link: string }>;
    assert.equal(sieve.length, 1);
    assert.equal(sieve[0].link, "^example\\.com/");
});

test("onUserScriptMessage listener is registered synchronously at startup", async () => {
    let releaseConfigure: (() => void) | undefined;
    const { events } = await loadServiceWorker({
        configureWorldImpl: () =>
            new Promise<void>((resolve) => {
                releaseConfigure = resolve;
            })
    });
    assert.equal(events.onUserScriptMessage.listenerCount(), 1);
    releaseConfigure?.();
});

test("updatePrefs() preserves cachedPrefs.sieve while awaiting storage and resolve() handles missing sieve", async () => {
    const { sw } = await loadServiceWorker({
        storageData: {
            hz: JSON.stringify(plain(defaults.hz)),
            tls: JSON.stringify(plain(defaults.tls)),
            sieve: JSON.stringify({ r1: { link: "^example\\.com/", res: "" } })
        }
    });
    assert.ok(Array.isArray(sw.cachedPrefs.sieve));
    assert.equal((sw.cachedPrefs.sieve as unknown[]).length, 1);

    const pending = sw.updatePrefs({ hz: { ...plain(defaults.hz), delay: 200 } });
    // Immediately after calling updatePrefs (before awaited storage resolves), sieve must still exist
    assert.ok(Array.isArray(sw.cachedPrefs.sieve));
    await pending;
    assert.ok(Array.isArray(sw.cachedPrefs.sieve));

    // Early resolve before sieve is populated must respond instead of throwing
    sw.cachedPrefs.sieve = undefined;
    const replies: SwReply[] = [];
    assert.doesNotThrow(() => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "https://example.com/a",
                params: { rule: { id: 0, loop_param: "link" } }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp as SwReply)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, null);
});

test("hello and resolve wait for startup readiness and attach precompiled async sieve sidecar", async () => {
    const rawRes = "const x = 1;";
    const precompiled = "/*PRECOMPILED*/\nconst x = 1;";
    const sidecar = { [await hashSieveSource(rawRes)]: precompiled };
    let releaseDefaults!: () => void;
    let releaseSidecar!: () => void;
    const { sw } = await loadServiceWorker({
        waitForInit: false,
        storageData: {
            hz: JSON.stringify({ ...plain(defaults.hz), asyncRules: true }),
            tls: JSON.stringify(defaults.tls),
            grants: JSON.stringify([{ op: "!", url: "blocked.example/" }]),
            sieve: JSON.stringify({
                r1: { link: "^example\\.com/", res: `:\n${rawRes}` }
            })
        },
        fetchImpl: async (url) => {
            if (url.endsWith("/defaults.json")) {
                await new Promise<void>((resolve) => {
                    releaseDefaults = resolve;
                });
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            if (url.endsWith("/data/sieve-async.json")) {
                await new Promise<void>((resolve) => {
                    releaseSidecar = resolve;
                });
                return {
                    ok: true,
                    json: async () => sidecar,
                    text: async () => JSON.stringify(sidecar),
                    headers: { get: () => "application/json" }
                };
            }
            return {
                ok: true,
                text: async () => "<html></html>",
                headers: { get: () => "text/html" }
            };
        }
    });

    const helloReplies: SwReply[] = [];
    const resolveReplies: SwReply[] = [];
    const helloRet = sw.onMessage(
        { cmd: "hello" },
        { frameId: 0, tab: { id: 1, url: "https://blocked.example/page" } },
        (r) => helloReplies.push(r as SwReply)
    );
    const resolveRet = sw.onMessage(
        {
            cmd: "resolve",
            id: 42,
            url: "https://example.com/item",
            params: { rule: { id: 0, req_res: true, skip_resolve: true } }
        },
        { frameId: 0, tab: { id: 1, url: "https://example.com/" } },
        (r) => resolveReplies.push(r as SwReply)
    );

    assert.equal(helloRet, true);
    assert.equal(resolveRet, true);

    releaseDefaults();
    releaseSidecar();
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(helloReplies.length, 1);
    assert.equal(helloReplies[0].disabled, true);
    assert.ok(Array.isArray(helloReplies[0].prefs?.sieve));
    assert.equal(helloReplies[0].prefs?.sieve?.length, 1);

    assert.equal(resolveReplies.length, 1);
    assert.equal(resolveReplies[0].params?.rule?.req_res, precompiled);
    assert.equal(resolveReplies[0].params?.rule?.req_res_async, true);

    // Turning off hz.asyncRules sends untransformed source without req_res_async.
    const hz = sw.cachedPrefs.hz as Record<string, unknown>;
    hz.asyncRules = false;
    const rawReplies: SwReply[] = [];
    sw.onMessage(
        {
            cmd: "resolve",
            id: 43,
            url: "https://example.com/item",
            params: { rule: { id: 0, req_res: true, req_res_async: true, skip_resolve: true } }
        },
        { frameId: 0, tab: { id: 1, url: "https://example.com/" } },
        (r) => rawReplies.push(r as SwReply)
    );
    assert.equal(rawReplies.length, 1);
    assert.equal(rawReplies[0].params?.rule?.req_res, rawRes);
    assert.equal(rawReplies[0].params?.rule?.req_res_async, undefined);

    // Hash mismatch (e.g., edited built-in rule) also skips precompiled sidecar.
    hz.asyncRules = true;
    sw.cachedSieveRes[0] = "const edited = 2;";
    const editedReplies: SwReply[] = [];
    await new Promise<void>((resolve) => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 44,
                url: "https://example.com/item",
                params: { rule: { id: 0, req_res: true, req_res_async: true, skip_resolve: true } }
            },
            { frameId: 0, tab: { id: 1, url: "https://example.com/" } },
            (r) => {
                editedReplies.push(r as SwReply);
                resolve();
            }
        );
    });
    assert.equal(editedReplies.length, 1);
    assert.equal(editedReplies[0].params?.rule?.req_res, "const edited = 2;");
    assert.equal(editedReplies[0].params?.rule?.req_res_async, undefined);
});

test("concurrent updatePrefs() calls serialize without clobbering sibling prefs", async () => {
    const { sw } = await loadServiceWorker({
        storageData: {
            hz: { ...plain(defaults.hz), delay: 100 },
            tls: { ...plain(defaults.tls), opzoom: false },
            sieve: {}
        }
    });

    await Promise.all([
        sw.updatePrefs({ hz: { ...plain(defaults.hz), delay: 777 } }),
        sw.updatePrefs({ tls: { ...plain(defaults.tls), opzoom: true } })
    ]);

    assert.equal((sw.cachedPrefs.hz as Record<string, unknown>).delay, 777);
    assert.equal((sw.cachedPrefs.tls as Record<string, unknown>).opzoom, true);
});

test("history gates on hz.history and frame forwarding validates frameId without mutating msg", async () => {
    const historyUrls: unknown[] = [];
    const sentMessages: unknown[][] = [];
    const { sw } = await loadServiceWorker({
        historyAddUrlImpl: async (details) => {
            historyUrls.push(details.url);
        },
        tabsSendMessageImpl: async (...args) => {
            sentMessages.push(args);
        }
    });

    sw.cachedPrefs.hz = { ...(sw.cachedPrefs.hz as Record<string, unknown>), history: false };
    sw.onUserScriptMessage(
        { cmd: "history", url: "https://example.com/a.jpg" },
        { url: "https://example.com", tab: { id: 1 } },
        () => {}
    );
    assert.deepEqual(historyUrls, []);

    sw.cachedPrefs.hz = { ...(sw.cachedPrefs.hz as Record<string, unknown>), history: true };
    sw.onUserScriptMessage(
        { cmd: "history", url: "https://example.com/b.jpg" },
        { url: "https://example.com", tab: { id: 1 } },
        () => {}
    );
    sw.onUserScriptMessage(
        { cmd: "history", url: "javascript:alert(1)" },
        { url: "https://example.com", tab: { id: 1 } },
        () => {}
    );
    assert.deepEqual(historyUrls, ["https://example.com/b.jpg"]);

    const fromMsg: Record<string, unknown> = { cmd: "from_frame", hide: true };
    sw.onUserScriptMessage(fromMsg, { frameId: 3, tab: { id: 7 } }, () => {});
    assert.equal(fromMsg.frameId, undefined);
    assert.deepEqual(plain(sentMessages), [
        [7, { cmd: "from_frame", hide: true, frameId: 3 }, { frameId: 0 }]
    ]);

    sentMessages.length = 0;
    for (const badFrameId of [NaN, -1, 1.5, "0"]) {
        sw.onUserScriptMessage(
            { cmd: "to_frame", frameId: badFrameId, reset: true },
            { tab: { id: 7 } },
            () => {}
        );
    }
    assert.deepEqual(sentMessages, []);

    sw.onUserScriptMessage(
        { cmd: "to_frame", frameId: 2, reset: true },
        { tab: { id: 7 } },
        () => {}
    );
    assert.deepEqual(plain(sentMessages), [
        [7, { cmd: "to_frame", frameId: 2, reset: true }, { frameId: 2 }]
    ]);
});

test("updateBadge() swallows rejected badge promises when tab closes mid-update", async () => {
    const missingTab = () => Promise.reject(new Error("No tab with id: 42."));
    const { sw, events } = await loadServiceWorker({
        storageData: {
            grants: JSON.stringify([{ op: "!", url: "blocked.example/" }])
        },
        tabsGetImpl: async () => ({ id: 42, url: "https://blocked.example/page" }),
        actionSetBadgeTextImpl: missingTab,
        actionSetBadgeBackgroundColorImpl: missingTab,
        actionSetBadgeTextColorImpl: missingTab
    });

    const rejections = await captureUnhandledRejections(async () => {
        events.onActivated.fire({ tabId: 42 });
        events.onUpdated.fire(42, {}, { active: true, url: "https://example.com/page" });
        await sw.toggleTab({ id: 42, url: "https://example.com/page" });
    });

    assert.equal(
        rejections.length,
        0,
        `Unexpected unhandled rejection: ${rejections.map((e) => (e as Error)?.message).join("; ")}`
    );
});
