import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { loadServiceWorker, captureUnhandledRejections } from "./helpers/load_service_worker.mjs";

const defaults = JSON.parse(
    fs.readFileSync(new URL("../src/data/defaults.json", import.meta.url), "utf8")
);
const plain = (v) => JSON.parse(JSON.stringify(v));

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
    const replies = [];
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
            (resp) => replies.push(resp)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, "https://example.com/photo.jpg");
    assert.equal(
        rejections.length,
        0,
        `Unexpected unhandled rejection: ${rejections.map((e) => e?.message).join("; ")}`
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
    const replies = [];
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
            (resp) => replies.push(resp)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, "https://cdn.example.com/img/abc123.jpg");
});

test("updatePrefs preserves falsy primitive top-level prefs", async () => {
    const { sw } = await loadServiceWorker({
        storageData: { sieveRepository: JSON.stringify("https://example.com/old.txt") }
    });
    await sw.updatePrefs({ sieveRepository: "" });
    assert.equal(sw.cachedPrefs.sieveRepository, "");
});

test("sendStatus reads isIframe from sender.frameId rather than sender.tab.frameId", async () => {
    const { sw } = await loadServiceWorker();
    sw.cachedPrefs.grants = [];
    let reply;
    await sw.sendStatus({ frameId: 3, tab: { id: 1, url: "https://example.com/" } }, (r) => {
        reply = r;
    });
    assert.equal(reply.isIframe, true);
});

test("onInstalled migration from 2026.11.29 ignores missing keys", async () => {
    const { events } = await loadServiceWorker({ storageData: {} });
    const rejections = await captureUnhandledRejections(async () => {
        events.onInstalled.fire({ reason: "update", previousVersion: "2026.11.29" });
    });
    assert.equal(
        rejections.length,
        0,
        `Unexpected unhandled rejection: ${rejections.map((e) => e?.message).join("; ")}`
    );
});

test("resolve() handles empty or whitespace-only URL without throwing", async () => {
    const { sw } = await loadServiceWorker();
    sw.cachedPrefs.sieve = [{ res: true }];
    const replies = [];
    assert.doesNotThrow(() => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "   ",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "   " }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp)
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
    const replies = [];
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
            (resp) => replies.push(resp)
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
    const replies = [];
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
            (resp) => replies.push(resp)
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
    const replies = [];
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
            (resp) => replies.push(resp)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, "https://example.com/foo/bar.jpg");
});

test("onMessage returns false for fire-and-forget commands and handles get_file fetch errors", async () => {
    const { sw } = await loadServiceWorker({
        fetchImpl: async (url) => {
            if (url.endsWith("/missing.txt")) {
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
        sw.onMessage({ cmd: "options" }, { url: "https://example.com", tab: { id: 1 } }, () => {}),
        false
    );
    assert.equal(
        sw.onMessage(
            { cmd: "cfg_del", keys: ["hz"] },
            { url: "https://example.com", tab: { id: 1 } },
            () => {}
        ),
        false
    );

    const replies = [];
    let ret;
    const rejections = await captureUnhandledRejections(async () => {
        ret = sw.onMessage(
            { cmd: "get_file", file: "missing.txt" },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp)
        );
    });
    assert.equal(ret, true);
    assert.equal(rejections.length, 0);
    assert.deepEqual(replies, [null]);
});

test("cacheSieve() logs disabled rules with console.info instead of console.error", async () => {
    const infoCalls = [];
    const errorCalls = [];
    const { sw } = await loadServiceWorker({
        consoleImpl: {
            info: (...args) => infoCalls.push(args),
            warn: () => {},
            error: (...args) => errorCalls.push(args),
            log: () => {}
        }
    });

    infoCalls.length = 0;
    errorCalls.length = 0;

    sw.cacheSieve({
        INSTAGRAM_graphql: {
            link: "^instagram\\.com/",
            off: 1
        },
        ENABLED_rule: {
            link: "^example\\.com/",
            to: "https://example.com/$1"
        }
    });

    assert.equal(errorCalls.length, 0);
    assert.deepEqual(infoCalls, [["INSTAGRAM_graphql is off"]]);
    assert.equal(sw.cachedPrefs.sieve.length, 1);
    assert.equal(sw.cachedPrefs.sieve[0].link, "^example\\.com/");
});

test("onUserScriptMessage listener is registered synchronously at startup", async () => {
    let releaseConfigure;
    const { events } = await loadServiceWorker({
        configureWorldImpl: () =>
            new Promise((resolve) => {
                releaseConfigure = resolve;
            })
    });
    assert.equal(events.onUserScriptMessage.listenerCount(), 1);
    releaseConfigure?.();
});

test("updatePrefs() preserves cachedPrefs.sieve while awaiting storage and resolve() handles missing sieve", async () => {
    const { sw } = await loadServiceWorker({
        storageData: {
            hz: plain(defaults.hz),
            tls: plain(defaults.tls),
            sieve: { r1: { link: "^example\\.com/", res: "" } }
        }
    });
    assert.ok(Array.isArray(sw.cachedPrefs.sieve));
    assert.equal(sw.cachedPrefs.sieve.length, 1);

    const pending = sw.updatePrefs({ hz: { ...plain(defaults.hz), delay: 200 } });
    // Immediately after calling updatePrefs (before awaited storage resolves), sieve must still exist
    assert.ok(Array.isArray(sw.cachedPrefs.sieve));
    await pending;
    assert.ok(Array.isArray(sw.cachedPrefs.sieve));

    // Early resolve before sieve is populated must respond instead of throwing
    sw.cachedPrefs.sieve = undefined;
    const replies = [];
    assert.doesNotThrow(() => {
        sw.onMessage(
            {
                cmd: "resolve",
                id: 0,
                url: "https://example.com/a",
                params: { rule: { id: 0, loop_param: "link" } }
            },
            { url: "https://example.com", tab: { id: 1 } },
            (resp) => replies.push(resp)
        );
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].m, null);
});

test("onInstalled migration from 2026.11.29 applies keys and hz updates without clobbering", async () => {
    const storageData = {
        hz: { ...plain(defaults.hz), toolbarButtons: "XSOCGIRP" },
        tls: plain(defaults.tls),
        keys: { hz_fullSpace: "Space" },
        sieve: {}
    };
    const { events, sw } = await loadServiceWorker({ storageData });
    events.onInstalled.fire({ reason: "update", previousVersion: "2026.11.29" });
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(sw.cachedPrefs.hz.toolbarButtons, "XSOCFTIG#RP");
    assert.ok(sw.cachedPrefs.keybindings);
});

test("hello, get_status, resolve, and transform_to_async wait for startup readiness", async () => {
    let releaseDefaults;
    let releaseAsyncReq;
    const { sw } = await loadServiceWorker({
        waitForInit: false,
        storageData: {
            hz: JSON.stringify(defaults.hz),
            tls: JSON.stringify(defaults.tls),
            grants: JSON.stringify([{ op: "!", url: "blocked.example/" }]),
            sieve: JSON.stringify({ r1: { link: "^example\\.com/", res: "" } })
        },
        fetchImpl: async (url) => {
            if (url.endsWith("/defaults.json")) {
                await new Promise((resolve) => {
                    releaseDefaults = resolve;
                });
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            if (url.endsWith("/content/async_request.js")) {
                await new Promise((resolve) => {
                    releaseAsyncReq = resolve;
                });
                return {
                    ok: true,
                    text: async () => "/*ASYNC_REQ*/",
                    headers: { get: () => "application/javascript" }
                };
            }
            return { ok: true, text: async () => "", headers: { get: () => "text/plain" } };
        }
    });

    const helloReplies = [];
    const statusReplies = [];
    const transformReplies = [];
    const helloRet = sw.onMessage(
        { cmd: "hello" },
        { frameId: 0, tab: { id: 1, url: "https://blocked.example/page" } },
        (r) => helloReplies.push(r)
    );
    const statusRet = sw.onMessage(
        { cmd: "get_status" },
        { frameId: 0, tab: { id: 1, url: "https://blocked.example/page" } },
        (r) => statusReplies.push(r)
    );
    const transformRet = sw.onMessage(
        { cmd: "transform_to_async", code: "const x = 1;" },
        { frameId: 0, tab: { id: 1, url: "https://example.com/" } },
        (r) => transformReplies.push(r)
    );

    assert.equal(helloRet, true);
    assert.equal(statusRet, true);
    assert.equal(transformRet, true);

    releaseDefaults();
    releaseAsyncReq();
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(helloReplies.length, 1);
    assert.equal(helloReplies[0].disabled, true);
    assert.ok(Array.isArray(helloReplies[0].prefs.sieve));
    assert.equal(helloReplies[0].prefs.sieve.length, 1);

    assert.equal(statusReplies.length, 1);
    assert.equal(statusReplies[0].cmd, "disable");

    assert.equal(transformReplies.length, 1);
    assert.equal(transformReplies[0].error, undefined);
    assert.match(transformReplies[0].code, /^\/\*ASYNC_REQ\*\//);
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

    assert.equal(sw.cachedPrefs.hz.delay, 777);
    assert.equal(sw.cachedPrefs.tls.opzoom, true);
});
