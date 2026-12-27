import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
    compileSmhRules,
    type RawSmhConfig,
    type SmhMappings
} from "../../scripts/smh-compiler.ts";
import { TEST_DOMAINS } from "../helpers/domains.ts";

function findRealSmhPath(): string | null {
    const dir = path.resolve("Imagus-Sieve-RuBoard");
    if (!fs.existsSync(dir)) return null;
    const match = fs
        .readdirSync(dir)
        .filter((name) => /^SMH_RULES_.*\.conf$/.test(name))
        .sort()[0];
    return match ? path.join(dir, match) : null;
}

function baseConfig(headers: RawSmhConfig["headers"]): RawSmhConfig {
    return {
        format_version: "1.2",
        target_page: "",
        use_url_contains: true,
        headers
    };
}

const TEST_MAPPINGS: SmhMappings = {
    droppedDeadPatterns: ["dead_marker"],
    orphanedFragmentTags: ["#orphan_tag"],
    deferredFragmentTags: ["#deferred_tag"],
    streamPatterns: ["\\.m3u8(?:$|[?#])"],
    fragmentMappings: {
        "#site_a_tag": {
            urlFilters: ["||www.site-a.example/item/"],
            resourceTypes: ["xmlhttprequest"]
        }
    },
    patternOverrides: {
        site_b: {
            urlFilters: ["||site-b.example."],
            resourceTypes: ["xmlhttprequest", "image", "media", "sub_frame", "other"]
        },
        "?&autoplay=1&loop=1&": {
            urlFilters: ["||video.site-b.example/embed/*autoplay=1&loop=1&"],
            resourceTypes: ["sub_frame"]
        },
        [`${TEST_DOMAINS.ALT_SITE_VIDEO}/embed/`]: {
            urlFilters: ["||video.site-b.example/embed/"],
            resourceTypes: ["sub_frame"]
        }
    }
};

test("compileSmhRules splits multi-URL entries, trims values, skips disabled, and scopes CSP to documents", () => {
    const { rules, report } = compileSmhRules(
        baseConfig([
            {
                url_contains: "a.example/ ; b.example/ ",
                action: "add",
                header_name: "Referer",
                header_value: ` ${TEST_DOMAINS.SITE}/ `,
                apply_on: "req",
                status: "on",
                comment: "SPLIT"
            },
            {
                url_contains: "a.example/",
                action: "add",
                header_name: "Access-Control-Allow-Origin",
                header_value: "*",
                apply_on: "res",
                status: "on",
                comment: "MERGE_RES"
            },
            {
                url_contains: "c.example/",
                action: "delete",
                header_name: "Referer",
                header_value: "-",
                apply_on: "req",
                status: "on",
                comment: "DEL_DASH"
            },
            {
                url_contains: "off.example/",
                action: "modify",
                header_name: "Origin",
                header_value: TEST_DOMAINS.ALT_SITE_ROOT,
                apply_on: "req",
                status: "off",
                comment: "DISABLED"
            },
            {
                url_contains: "csp.example/",
                action: "delete",
                header_name: "Content-Security-Policy",
                header_value: "-",
                apply_on: "res",
                status: "on",
                comment: "CSP"
            },
            {
                url_contains: "stream.example/live.m3u8",
                action: "add",
                header_name: "Access-Control-Allow-Origin",
                header_value: "*",
                apply_on: "res",
                status: "on",
                comment: "STREAM"
            }
        ]),
        TEST_MAPPINGS
    );

    assert.equal(report.skippedDisabled, 1);
    assert.equal(report.cspEntries, 1);
    assert.equal(rules.length, 5);

    const cspRule = rules.find((r) => r.condition.urlFilter === "csp.example/");
    assert.ok(cspRule);
    assert.deepEqual(cspRule.condition.resourceTypes, ["main_frame", "sub_frame"]);
    assert.deepEqual(cspRule.action.responseHeaders, [
        { header: "content-security-policy", operation: "remove" }
    ]);

    const aRule = rules.find((r) => r.condition.urlFilter === "a.example/");
    assert.ok(aRule);
    assert.deepEqual(aRule.action.requestHeaders, [
        { header: "referer", operation: "set", value: `${TEST_DOMAINS.SITE}/` }
    ]);
    assert.deepEqual(aRule.action.responseHeaders, [
        { header: "access-control-allow-origin", operation: "set", value: "*" }
    ]);

    const cRule = rules.find((r) => r.condition.urlFilter === "c.example/");
    assert.ok(cRule);
    assert.deepEqual(cRule.action.requestHeaders, [{ header: "referer", operation: "remove" }]);

    const streamRule = rules.find((r) => r.condition.urlFilter === "stream.example/live.m3u8");
    assert.deepEqual(streamRule?.condition.resourceTypes, ["xmlhttprequest", "media", "other"]);
});

test("compileSmhRules maps add and modify to set, handles mappings, dedupes, and ranks priority by specificity", () => {
    const { rules, report } = compileSmhRules(
        baseConfig([
            {
                url_contains: "#site_a_tag",
                action: "add",
                header_name: "Cookie",
                header_value: "pref=1;mode=2",
                apply_on: "req",
                status: "on",
                comment: "COOKIE_ADD"
            },
            {
                url_contains: "#orphan_tag",
                action: "add",
                header_name: "Origin",
                header_value: TEST_DOMAINS.SITE,
                apply_on: "req",
                status: "on",
                comment: "ORPHAN"
            },
            {
                url_contains: "#deferred_tag",
                action: "add",
                header_name: "Origin",
                header_value: TEST_DOMAINS.SITE,
                apply_on: "req",
                status: "on",
                comment: "DEFERRED"
            },
            {
                url_contains: "dead_marker",
                action: "add",
                header_name: "Origin",
                header_value: TEST_DOMAINS.SITE,
                apply_on: "req",
                status: "on",
                comment: "DEAD"
            },
            {
                url_contains: "dup.example/",
                action: "add",
                header_name: "Origin",
                header_value: TEST_DOMAINS.POST_ORIGIN,
                apply_on: "req",
                status: "on",
                comment: "DUP_1"
            },
            {
                url_contains: "dup.example/",
                action: "add",
                header_name: "origin",
                header_value: TEST_DOMAINS.POST_ORIGIN,
                apply_on: "req",
                status: "on",
                comment: "DUP_2"
            },
            {
                url_contains: "?&autoplay=1&loop=1& ",
                action: "delete",
                header_name: "Cookie",
                header_value: "-",
                apply_on: "req",
                status: "on",
                comment: "EMBED_SPECIFIC"
            },
            {
                url_contains: `${TEST_DOMAINS.ALT_SITE_VIDEO}/embed/`,
                action: "add",
                header_name: "Referer",
                header_value: TEST_DOMAINS.POST_ORIGIN,
                apply_on: "req",
                status: "on",
                comment: "EMBED_BASE"
            }
        ]),
        TEST_MAPPINGS
    );

    assert.equal(report.dedupedHeaders, 1);
    assert.equal(report.mappedFragments, 1);
    assert.equal(report.droppedOrphanedFragments, 1);
    assert.equal(report.deferredFragments, 1);
    assert.equal(report.droppedDead, 1);

    const cookieRule = rules.find((r) => r.condition.urlFilter === "||www.site-a.example/item/");
    assert.deepEqual(cookieRule?.action.requestHeaders, [
        { header: "cookie", operation: "set", value: "pref=1;mode=2" }
    ]);

    const specificEmbed = rules.find((r) => r.condition.urlFilter.includes("autoplay=1&loop=1&"));
    const baseEmbed = rules.find((r) => r.condition.urlFilter === "||video.site-b.example/embed/");
    assert.ok(specificEmbed && baseEmbed);
    assert.ok(specificEmbed.priority > baseEmbed.priority);
    assert.deepEqual(specificEmbed.condition.resourceTypes, ["sub_frame"]);
    assert.deepEqual(baseEmbed.condition.resourceTypes, ["sub_frame"]);
});

test("compileSmhRules rejects invalid configs, unknown fragments, conflicts, and bad headers", () => {
    assert.throws(
        () => compileSmhRules({ format_version: "1.1", use_url_contains: true, headers: [] }),
        /format_version/
    );
    assert.throws(
        () => compileSmhRules({ format_version: "1.2", use_url_contains: false, headers: [] }),
        /use_url_contains/
    );
    assert.throws(
        () =>
            compileSmhRules(
                baseConfig([
                    {
                        url_contains: "#unknown_tag",
                        action: "add",
                        header_name: "Referer",
                        header_value: `${TEST_DOMAINS.SITE}/`,
                        apply_on: "req",
                        status: "on"
                    }
                ])
            ),
        /unknown #fragment/
    );
    assert.throws(
        () =>
            compileSmhRules(
                baseConfig([
                    {
                        url_contains: "conflict.example/",
                        action: "modify",
                        header_name: "Referer",
                        header_value: `${TEST_DOMAINS.SITE}/`,
                        apply_on: "req",
                        status: "on"
                    },
                    {
                        url_contains: "conflict.example/",
                        action: "modify",
                        header_name: "Referer",
                        header_value: `${TEST_DOMAINS.ALT_SITE}/`,
                        apply_on: "req",
                        status: "on"
                    }
                ])
            ),
        /Conflicting/
    );
    assert.throws(
        () =>
            compileSmhRules(
                baseConfig([
                    {
                        url_contains: "crlf.example/",
                        action: "modify",
                        header_name: "Referer",
                        header_value: `${TEST_DOMAINS.SITE}/\r\nX-Evil: 1`,
                        apply_on: "req",
                        status: "on"
                    }
                ])
            ),
        /control characters/
    );
    assert.throws(
        () =>
            compileSmhRules(
                baseConfig([
                    {
                        url_contains: "badhdr.example/",
                        action: "modify",
                        header_name: "Bad Header",
                        header_value: "x",
                        apply_on: "req",
                        status: "on"
                    }
                ])
            ),
        /invalid header name/
    );
});

test("real SMH_RULES_*.conf compiles into valid, safe MV3 DNR rules", () => {
    const smhPath = findRealSmhPath();
    const mappingsPath = path.resolve("Imagus-Sieve-RuBoard/smh-mappings.json");
    if (!smhPath || !fs.existsSync(mappingsPath)) return;

    const rawConfig = JSON.parse(fs.readFileSync(smhPath, "utf8")) as RawSmhConfig;
    const mappings = JSON.parse(fs.readFileSync(mappingsPath, "utf8")) as SmhMappings;
    const { rules, report } = compileSmhRules(rawConfig, mappings);

    assert.equal(report.cspEntries, 12);
    assert.equal(report.droppedOrphanedFragments, 2);
    assert.equal(report.deferredFragments, 7);
    assert.equal(report.mappedFragments, 20);
    assert.equal(report.dedupedHeaders, 6);
    assert.ok(rules.length > 120 && rules.length < 200);

    const seenIds = new Set<number>();
    let cspRuleCount = 0;
    for (const rule of rules) {
        assert.equal(seenIds.has(rule.id), false, `duplicate rule id ${rule.id}`);
        seenIds.add(rule.id);
        assert.equal(rule.action.type, "modifyHeaders");
        assert.ok(rule.condition.urlFilter.length > 0);
        assert.equal(rule.condition.urlFilter, rule.condition.urlFilter.trim());
        assert.equal(rule.condition.urlFilter.includes("#"), false);
        assert.equal(rule.condition.urlFilter.startsWith("||*"), false);
        assert.equal(/[^\x20-\x7e]/.test(rule.condition.urlFilter), false);

        const isCspRule = (rule.action.responseHeaders ?? []).some(
            (h) => h.header === "content-security-policy"
        );
        if (isCspRule) {
            cspRuleCount++;
            assert.deepEqual(rule.condition.resourceTypes, ["main_frame", "sub_frame"]);
            assert.equal(rule.action.requestHeaders, undefined);
            assert.deepEqual(
                rule.action.responseHeaders?.map((h) => h.header),
                ["content-security-policy"]
            );
        } else {
            assert.equal(
                rule.condition.resourceTypes.includes("main_frame"),
                false,
                `main_frame forbidden on non-CSP rule ${rule.id}`
            );
        }

        for (const h of rule.action.requestHeaders ?? []) {
            assert.notEqual(h.header, "content-security-policy");
            if (h.operation === "remove") {
                assert.equal(h.value, undefined);
            } else {
                assert.equal(h.operation, "set");
                assert.ok(typeof h.value === "string" && h.value.length > 0);
                assert.equal(h.value, h.value.trim());
            }
        }
        for (const h of rule.action.responseHeaders ?? []) {
            if (h.operation === "remove") {
                assert.equal(h.value, undefined);
            } else {
                assert.equal(h.operation, "set");
                assert.ok(typeof h.value === "string" && h.value.length > 0);
                assert.equal(h.value, h.value.trim());
            }
        }
    }
    assert.equal(cspRuleCount, 15);

    // Confirm dropped dead patterns and tightened overrides never leak through verbatim.
    for (const dead of mappings.droppedDeadPatterns ?? []) {
        assert.equal(
            rules.some((r) => r.condition.urlFilter === dead),
            false,
            `dead pattern should be dropped: ${dead}`
        );
    }
    for (const rawPattern of Object.keys(mappings.patternOverrides ?? {})) {
        assert.equal(
            rules.some((r) => r.condition.urlFilter === rawPattern),
            false,
            `overridden pattern should not appear verbatim: ${rawPattern}`
        );
    }

    // Confirm strict priority ordering whenever one rule's urlFilter strictly contains another.
    for (const broader of rules) {
        for (const narrower of rules) {
            if (broader.id === narrower.id) continue;
            if (
                narrower.condition.urlFilter.includes(broader.condition.urlFilter) &&
                narrower.condition.urlFilter.length > broader.condition.urlFilter.length &&
                !broader.condition.urlFilter.includes("?")
            ) {
                assert.ok(
                    narrower.priority > broader.priority,
                    `expected priority(${narrower.condition.urlFilter}) > priority(${broader.condition.urlFilter})`
                );
            }
        }
    }

    // Confirm mapped and deferred fragment tags are disjoint.
    const deferred = new Set(mappings.deferredFragmentTags ?? []);
    for (const tag of Object.keys(mappings.fragmentMappings ?? {})) {
        assert.equal(deferred.has(tag), false);
    }
});
