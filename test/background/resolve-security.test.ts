import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
    MAX_RESOLVE_BYTES,
    decodeDataUri,
    isBlockedResolveUrl,
    isSameSiteUrl
} from "../../src/background/resolve.ts";
import { captureUnhandledRejections, loadServiceWorker } from "../helpers/load-service-worker.ts";
import { TEST_DOMAINS } from "../helpers/domains.ts";

const defaults = JSON.parse(
    fs.readFileSync(new URL("../../src/data/defaults.json", import.meta.url), "utf8")
) as Record<string, Record<string, unknown>>;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

test("isBlockedResolveUrl blocks non-http(s), local, private, special, and embedded IPv6 ranges", () => {
    const blocked = [
        "data:,https://example.com",
        "file:///etc/passwd",
        "chrome://settings",
        "javascript:alert(1)",
        "http://localhost/admin",
        "http://sub.localhost:8080/",
        "http://printer.local/",
        "http://127.0.0.1:9999/",
        "http://127.0.0.1./",
        "http://0x7f000001/",
        "http://0177.0.0.1/",
        "http://2130706433/",
        "http://127.1/",
        "http://0.0.0.0/",
        "http://10.0.0.1/",
        "http://172.16.0.1/",
        "http://172.31.255.255/",
        "http://192.168.1.1/",
        "http://169.254.169.254/latest/meta-data/",
        "http://100.64.0.1/",
        "http://192.0.2.1/",
        "http://198.18.0.1/",
        "http://224.0.0.1/",
        "http://255.255.255.255/",
        "http://[::]/",
        "http://[::1]/",
        "http://[0:0:0:0:0:0:0:1]/",
        "http://[fc00::1]/",
        "http://[fd12:3456::1]/",
        "http://[fe80::1]/",
        "http://[ff02::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://[::ffff:7f00:1]/",
        "http://[::ffff:0:127.0.0.1]/",
        "http://[64:ff9b::127.0.0.1]/",
        "http://[2002:7f00:0001::]/"
    ];
    for (const url of blocked) {
        assert.equal(isBlockedResolveUrl(url), true, `Expected blocked: ${url}`);
    }

    const allowed = [
        "https://example.com/page",
        "http://172.15.0.1/ok",
        "https://172.32.0.1/ok",
        "https://100.128.0.1/ok",
        "https://cdn.example.org/img.jpg"
    ];
    for (const url of allowed) {
        assert.equal(isBlockedResolveUrl(url), false, `Expected allowed: ${url}`);
    }
});

test("isSameSiteUrl handles subdomains, multi-part TLDs, scheme mismatches, and missing senders", () => {
    assert.equal(
        isSameSiteUrl(`${TEST_DOMAINS.SITE_API}/rest`, `${TEST_DOMAINS.SITE}/photos/1`),
        true
    );
    assert.equal(
        isSameSiteUrl(
            `${TEST_DOMAINS.ALT_SITE_API}/api/file/auth/x`,
            `${TEST_DOMAINS.ALT_SITE_ROOT}/a/1`
        ),
        true
    );
    assert.equal(
        isSameSiteUrl(`${TEST_DOMAINS.ALT_SITE_ROOT}/picture/1`, `${TEST_DOMAINS.ALT_SITE}/`),
        true
    );
    assert.equal(
        isSameSiteUrl(`${TEST_DOMAINS.COUNTRY_SITE_SUB}/a`, `${TEST_DOMAINS.COUNTRY_SITE_WWW}/b`),
        true
    );

    assert.equal(
        isSameSiteUrl(`${TEST_DOMAINS.COUNTRY_EVIL}/a`, `${TEST_DOMAINS.COUNTRY_SITE_ROOT}/b`),
        false
    );
    assert.equal(isSameSiteUrl("https://example.com/a", "https://other.com/b"), false);
    assert.equal(isSameSiteUrl("http://example.com/a", "https://example.com/b"), false);
    assert.equal(isSameSiteUrl("https://example.com/a", undefined), false);
    assert.equal(
        isSameSiteUrl("https://example.com/a", "chrome-extension://test/options.html"),
        false
    );
});

test("decodeDataUri decodes plain, percent-encoded, malformed, base64 UTF-8, and comma-less dummy URIs", () => {
    assert.equal(
        decodeDataUri(`data:,${TEST_DOMAINS.SHORT_VIDEO_URL}`),
        TEST_DOMAINS.SHORT_VIDEO_URL
    );
    assert.equal(decodeDataUri("data:,https://example.com/日本語"), "https://example.com/日本語");
    assert.equal(decodeDataUri("data:text/plain,caf%C3%A9%20latte"), "café latte");
    assert.equal(
        decodeDataUri("data:text/plain;charset=utf-8;base64,aGVsbG8g8J+YgQ=="),
        "hello 😁"
    );
    assert.equal(decodeDataUri("data:;base64,aGVsbG8g8J+YgQ=="), "hello 😁");
    assert.equal(decodeDataUri("data:text/plain;charset=bogus-charset;base64,YWJj"), "abc");
    assert.equal(decodeDataUri("data:,bad%E0%A4%A"), "bad%E0%A4%A");
    assert.equal(decodeDataUri(`data:;${TEST_DOMAINS.DUMMY_PAGE_URL}`), "");
    assert.equal(decodeDataUri("data:1735270000000"), "");
});

test("resolve() enforces same-site credentials, no-referrer, timeout, redirect check, size cap, and data: in-memory", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    let nextResp: Record<string, unknown> = {
        ok: true,
        url: `${TEST_DOMAINS.SITE_API}/services/rest`,
        headers: { get: () => "text/plain" },
        text: async () => "ok"
    };
    const { sw } = await loadServiceWorker({
        fetchImpl: async (url, init) => {
            calls.push({ url, init: (init ?? {}) as RequestInit });
            if (url.endsWith("/defaults.json")) {
                return {
                    ok: true,
                    json: async () => plain(defaults),
                    text: async () => JSON.stringify(defaults),
                    headers: { get: () => "application/json" }
                };
            }
            return nextResp;
        }
    });
    sw.cachedPrefs.sieve = [{ res: true }];
    calls.length = 0;

    // 1. Pre-flight private URL is blocked without calling fetch().
    const blockedReplies: Array<{ m?: unknown }> = [];
    sw.onUserScriptMessage(
        {
            cmd: "resolve",
            id: 1,
            url: "http://127.0.0.1:8080/secret",
            params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
        },
        { url: "https://example.com", tab: { id: 1, url: "https://example.com/" } },
        (r) => blockedReplies.push(r as { m?: unknown })
    );
    assert.equal(blockedReplies[0]?.m, null);
    assert.equal(calls.length, 0);

    // 2. Same-site subdomain GET and POST include credentials + no-referrer + timeout signal.
    await captureUnhandledRejections(async () => {
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 2,
                url: `${TEST_DOMAINS.SITE_API}/services/rest`,
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            {
                url: `${TEST_DOMAINS.SITE}/photos/1`,
                tab: { id: 1, url: `${TEST_DOMAINS.SITE}/photos/1` }
            },
            () => {}
        );
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 3,
                url: TEST_DOMAINS.POST_ENDPOINT,
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            {
                url: `${TEST_DOMAINS.POST_ORIGIN}/feed`,
                tab: { id: 1, url: `${TEST_DOMAINS.POST_ORIGIN}/feed` }
            },
            () => {}
        );
    });
    assert.equal(calls[0]?.init.credentials, "include");
    assert.equal(calls[0]?.init.referrerPolicy, "no-referrer");
    assert.ok(calls[0]?.init.signal);
    assert.equal(calls[1]?.init.method, "POST");
    assert.equal(calls[1]?.init.credentials, "include");

    // 3. Cross-site GET and POST omit credentials.
    calls.length = 0;
    await captureUnhandledRejections(async () => {
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 4,
                url: "https://victim.example/account",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            { url: "https://attacker.example/", tab: { id: 1, url: "https://attacker.example/" } },
            () => {}
        );
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 5,
                url: "https://victim.example/api :action=delete",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            { url: "https://attacker.example/", tab: { id: 1, url: "https://attacker.example/" } },
            () => {}
        );
    });
    assert.equal(calls[0]?.init.credentials, "omit");
    assert.equal(calls[1]?.init.credentials, "omit");

    // 3b. Opt-in rule.cred includes credentials and HTML Accept on cross-site GET only (never POST).
    calls.length = 0;
    sw.cachedPrefs.sieve = [{ res: 1, cred: 1 }];
    await captureUnhandledRejections(async () => {
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 41,
                url: "https://victim.example/post/1",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            { url: "https://attacker.example/", tab: { id: 1, url: "https://attacker.example/" } },
            () => {}
        );
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 51,
                url: "https://victim.example/api :action=delete",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            { url: "https://attacker.example/", tab: { id: 1, url: "https://attacker.example/" } },
            () => {}
        );
    });
    assert.equal(calls[0]?.init.credentials, "include");
    assert.equal(
        (calls[0]?.init.headers as Record<string, string>)?.Accept,
        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    );
    assert.equal(calls[1]?.init.credentials, "omit");

    // 4. Redirected private fetchResp.url is rejected before body is returned.
    nextResp = {
        ok: true,
        url: "http://169.254.169.254/latest/meta-data/",
        headers: { get: () => "text/plain" },
        text: async () => "SECRET_TOKEN"
    };
    sw.cachedPrefs.sieve = [{ res: 1 }];
    const redirectReplies: Array<{ m?: unknown; params?: { _?: string } }> = [];
    await captureUnhandledRejections(async () => {
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 6,
                url: "https://public.example/redirect",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            { url: "https://public.example/", tab: { id: 1, url: "https://public.example/" } },
            (r) => redirectReplies.push(r as { m?: unknown; params?: { _?: string } })
        );
    });
    assert.equal(redirectReplies.length, 1);
    assert.equal(redirectReplies[0]?.m, null);
    assert.equal(redirectReplies[0]?.params?._, "");

    // 5. Oversized Content-Length rejects cleanly without buffering the body.
    let textCalled = false;
    nextResp = {
        ok: true,
        url: "https://public.example/huge",
        headers: {
            get: (name: string) =>
                name === "Content-Length" ? String(MAX_RESOLVE_BYTES + 1) : "text/plain"
        },
        text: async () => {
            textCalled = true;
            return "huge";
        }
    };
    const hugeReplies: Array<{ m?: unknown; params?: { _?: string } }> = [];
    await captureUnhandledRejections(async () => {
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 7,
                url: "https://public.example/huge",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            { url: "https://public.example/", tab: { id: 1, url: "https://public.example/" } },
            (r) => hugeReplies.push(r as { m?: unknown; params?: { _?: string } })
        );
    });
    assert.equal(textCalled, false);
    assert.equal(hugeReplies.length, 1);
    assert.equal(hugeReplies[0]?.params?._, "");

    // 5b. Oversized streamed body without Content-Length cancels and rejects cleanly.
    let cancelled = false;
    nextResp = {
        ok: true,
        url: "https://public.example/stream-huge",
        headers: { get: () => "text/plain" },
        body: new ReadableStream({
            start(controller) {
                controller.enqueue(new Uint8Array(MAX_RESOLVE_BYTES + 1));
            },
            cancel() {
                cancelled = true;
            }
        })
    };
    const streamReplies: Array<{ m?: unknown; params?: { _?: string } }> = [];
    await captureUnhandledRejections(async () => {
        sw.onUserScriptMessage(
            {
                cmd: "resolve",
                id: 71,
                url: "https://public.example/stream-huge",
                params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
            },
            { url: "https://public.example/", tab: { id: 1, url: "https://public.example/" } },
            (r) => streamReplies.push(r as { m?: unknown; params?: { _?: string } })
        );
    });
    assert.equal(cancelled, true);
    assert.equal(streamReplies.length, 1);
    assert.equal(streamReplies[0]?.params?._, "");

    // 6. data: URLs resolve in-memory without calling fetch() (both res: 1 and regex res).
    calls.length = 0;
    const dataReplies: Array<{
        m?: unknown;
        params?: { _?: string; base?: string; url?: string[] };
    }> = [];
    sw.onUserScriptMessage(
        {
            cmd: "resolve",
            id: 8,
            url: `data:,${TEST_DOMAINS.SHORT_VIDEO_URL}`,
            params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
        },
        { url: TEST_DOMAINS.SITE, tab: { id: 1, url: `${TEST_DOMAINS.SITE}/` } },
        (r) => dataReplies.push(r as (typeof dataReplies)[number])
    );
    assert.equal(calls.length, 0);
    assert.equal(dataReplies[0]?.m, true);
    assert.equal(dataReplies[0]?.params?._, TEST_DOMAINS.SHORT_VIDEO_URL);
    assert.equal(dataReplies[0]?.params?.base, "data:,https://v.media.example/");

    sw.cachedPrefs.sieve = [{ res: true }];
    sw.cachedSieveRes[0] = [/(https:\/\/example\.com\/[a-z]+\.png)/i];
    const regexDataReplies: Array<{ m?: unknown }> = [];
    sw.onUserScriptMessage(
        {
            cmd: "resolve",
            id: 9,
            url: "data:text/plain;base64,aHR0cHM6Ly9leGFtcGxlLmNvbS9waWMucG5n",
            params: { rule: { id: 0, loop_param: "link" }, length: 1, 0: "x" }
        },
        { url: "https://example.com", tab: { id: 1, url: "https://example.com/" } },
        (r) => regexDataReplies.push(r as { m?: unknown })
    );
    assert.equal(calls.length, 0);
    assert.equal(regexDataReplies[0]?.m, "https://example.com/pic.png");
});
