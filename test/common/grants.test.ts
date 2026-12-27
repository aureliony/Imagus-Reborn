import assert from "node:assert/strict";
import test from "node:test";
import * as Grants from "../../src/common/grants.ts";
import { loadServiceWorker } from "../helpers/load-service-worker.ts";

test("plain grant rules match host boundaries instead of URL substrings (#164)", () => {
    const blockA = { op: "!", url: "site-a.example/" };
    assert.equal(Grants.matches("https://site-a.example/home", blockA), true);
    assert.equal(Grants.matches("https://mobile.site-a.example/search?q=test", blockA), true);
    assert.equal(Grants.matches("http://site-a.example", blockA), true);
    assert.equal(Grants.matches("https://site-b.example/images", blockA), false);
    assert.equal(Grants.matches("https://notsite-a.example/", blockA), false);
    assert.equal(Grants.matches("https://site-a.example.evil.example/", blockA), false);
    assert.equal(
        Grants.matches("https://example.com/?next=https://site-a.example/", blockA),
        false
    );
});

test("grant rules can include an explicit scheme and path prefix", () => {
    const httpsRule = { op: "!", url: "https://site-a.example/" };
    assert.equal(Grants.matches("https://site-a.example/home", httpsRule), true);
    assert.equal(Grants.matches("http://site-a.example/home", httpsRule), false);

    const pathRule = { op: "!", url: "example.com/private" };
    assert.equal(Grants.matches("https://www.example.com/private", pathRule), true);
    assert.equal(Grants.matches("https://www.example.com/private/photo.jpg", pathRule), true);
    assert.equal(Grants.matches("https://www.example.com/privateer", pathRule), false);
    assert.equal(Grants.matches("https://www.example.com/public/private", pathRule), false);

    const slashPathRule = { op: "!", url: "example.com/private/" };
    assert.equal(Grants.matches("https://example.com/private/a", slashPathRule), true);
    assert.equal(Grants.matches("https://example.com/private", slashPathRule), false);
});

test("wildcards, regex rules, and malformed rules keep working safely", () => {
    assert.equal(Grants.matches("https://anything.example/", { op: "!", url: "*" }), true);
    assert.equal(
        Grants.matches("https://www.example.com/a", {
            op: "!!",
            url: "^https?://www\\.example\\.com/"
        }),
        true
    );
    assert.equal(
        Grants.matches("https://www.example.com/a", { op: "!!", url: /^https?:\/\/other\./i }),
        false
    );
    assert.equal(Grants.matches("not a url", { op: "!", url: "example.com/" }), false);
    assert.equal(Grants.matches("https://example.com/", { op: "!", url: "not a host" }), false);
    assert.equal(Grants.matches("https://example.com/", { op: "!!", url: "(" }), false);
});

test("commented-out grant rules (op ';') are ignored", () => {
    assert.equal(Grants.matches("https://example.com/", { op: ";", url: "*" }), false);
    assert.equal(
        Grants.isBlocked("https://example.com/page", [
            { op: "!", url: "example.com/" },
            { op: ";", url: "*" }
        ]),
        true
    );
});

test("service worker grants block only matching hosts and preserve rule order", async () => {
    const { sw } = await loadServiceWorker();
    sw.cachedPrefs = { grants: [{ op: "!", url: "site-a.example/" }] };
    assert.equal(sw.grantsIsBlocked("https://site-a.example/home"), true);
    assert.equal(sw.grantsIsBlocked("https://mobile.site-a.example/home"), true);
    assert.equal(sw.grantsIsBlocked("https://site-b.example/images"), false);

    sw.cachedPrefs = {
        grants: [
            { op: "!", url: "*" },
            { op: "~", url: "https://site-c.example/" }
        ]
    };
    assert.equal(sw.grantsIsBlocked("https://example.com/"), true);
    assert.equal(sw.grantsIsBlocked("https://site-c.example/a/abc"), false);
    assert.equal(sw.grantsIsBlocked("https://site-b.example/images"), true);

    sw.cachedPrefs = {
        grants: [
            { op: "~", url: "example.com/" },
            { op: "!", url: "example.com/private" }
        ]
    };
    assert.equal(sw.grantsIsBlocked("https://example.com/public"), false);
    assert.equal(sw.grantsIsBlocked("https://example.com/private/a"), true);

    sw.cachedPrefs = {
        grants: [
            { op: "!", url: "https://site-a.example/" },
            { op: "!!", url: /^https?:\/\/www\.example\.com\/private/i }
        ]
    };
    assert.equal(sw.grantsIsBlocked("http://site-a.example/home"), false);
    assert.equal(sw.grantsIsBlocked("https://www.example.com/private/1"), true);
    assert.equal(sw.grantsIsBlocked("https://www.example.com/public"), false);
});
