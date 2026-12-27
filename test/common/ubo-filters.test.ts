import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseUboFilters } from "../../scripts/ubo-filters-parse.ts";
import { getUboCssForHost, matchUboHost } from "../../src/common/ubo-filters.ts";

function findRealUboFiltersPath(): string | null {
    const dir = path.resolve("Imagus-Sieve-RuBoard");
    if (!fs.existsSync(dir)) return null;
    const match = fs
        .readdirSync(dir)
        .filter((name) => /^uBO_FILTERS_.*\.txt$/.test(name))
        .sort()[0];
    return match ? path.join(dir, match) : null;
}

test("parseUboFilters parses hide, :style, :has(:upward), preamble, comments, and CRLF", () => {
    const source = [
        "Intro prose without hashes.",
        "",
        "! comment line",
        "SITE-C.EXAMPLE##a::after",
        "site-d.cz,site-d.sk##.media-img > picture > img:style(pointer-events: auto !important)",
        'gallery.example##[data-cy="thumb"]:style(position:relative;z-index:10;)',
        'site-a.example##.a.b:has(:upward([data-testid="videoComponent"]))',
        "site-b.*##.overlay"
    ].join("\r\n");

    const rules = parseUboFilters(source);
    assert.deepEqual(rules, [
        { hosts: ["site-c.example"], css: "a::after { display: none !important; }" },
        {
            hosts: ["site-d.cz", "site-d.sk"],
            css: ".media-img > picture > img { pointer-events: auto !important }"
        },
        {
            hosts: ["gallery.example"],
            css: '[data-cy="thumb"] { position:relative;z-index:10; }'
        },
        {
            hosts: ["site-a.example"],
            css: '[data-testid="videoComponent"] .a.b { display: none !important; }'
        },
        { hosts: ["site-b.*"], css: ".overlay { display: none !important; }" }
    ]);
});

test("parseUboFilters fails loudly on unrecognized or unsupported syntax", () => {
    const cases: Array<[string, RegExp]> = [
        ["", /0 valid cosmetic/],
        ["! only comment\n   \n", /0 valid cosmetic/],
        ["site-a.example#bar", /line 1.*Network/],
        ["##.generic", /line 1.*generic/],
        ["site-a.example#@#.exc", /line 1.*exception/],
        ["site-a.example##+js(abort, x)", /line 1.*ScriptletInjectionRule/],
        ["site-a.example##^script:has-text(foo)", /line 1.*HtmlFilteringRule/],
        ["~sub.site-a.example##.foo", /line 1.*negated domain/],
        ["/site-a\\.example/##.foo", /line 1.*invalid or unsupported host/],
        ["*.example##.foo", /line 1.*invalid or unsupported host/],
        ["*##.foo", /line 1.*invalid or unsupported host/],
        ["site-a.example##div:remove()", /line 1.*unsupported CSS injection action/],
        ["site-a.example##div:style()", /line 1.*empty declarations/],
        ["site-a.example##div:style(color: red; })", /line 1.*invalid style declarations/],
        ["site-a.example##div:style(color: red):has(.x)", /line 1/],
        ["site-a.example##div:has-text(foo)", /line 1.*unsupported extended CSS/],
        ["site-a.example##div:matches-css(color: red)", /line 1.*unsupported extended CSS/],
        ["site-a.example##div:xpath(//div)", /line 1.*unsupported extended CSS/],
        ["site-a.example##div:upward(2)", /line 1.*unsupported extended CSS/],
        ["site-a.example##div:has(:upward(2))", /line 1.*CSS selector ancestor/],
        ["site-a.example##.a > .b:has(:upward(.p))", /line 1.*combinators\/commas/],
        ["site-a.example##.a:has(:upward(.p, .q))", /line 1.*comma list/],
        ["site-a.example##.a:has(:upward(.p):not(.q))", /line 1.*unsupported extended CSS/],
        ["site-a.example##.a:has(:upward(.p:has-text(x)))", /line 1.*procedural selector/],
        ["site-a.example##.ok\ntrailing prose", /line 2.*Network/]
    ];

    for (const [input, expected] of cases) {
        assert.throws(() => parseUboFilters(input), expected, `Input should fail: ${input}`);
    }
});

test("matchUboHost and getUboCssForHost handle exact, subdomain, FQDN, comma, and wildcard TLD", () => {
    assert.equal(matchUboHost("site-a.example", "site-a.example"), true);
    assert.equal(matchUboHost("mobile.site-a.example", "site-a.example"), true);
    assert.equal(matchUboHost("SITE-A.EXAMPLE.", "site-a.example"), true);
    assert.equal(matchUboHost("notsite-a.example", "site-a.example"), false);
    assert.equal(matchUboHost("site-a.example.evil.example", "site-a.example"), false);
    assert.equal(matchUboHost("site-e.example", "music.site-e.example"), false);
    assert.equal(matchUboHost("music.site-e.example", "music.site-e.example"), true);
    assert.equal(matchUboHost("", "site-a.example"), false);

    // Wildcard TLD positives
    for (const host of [
        "site-b.com",
        "www.site-b.com",
        "smile.site-b.co.uk",
        "site-b.co.jp",
        "site-b.com.br",
        "site-b.de",
        "SITE-B.COM."
    ]) {
        assert.equal(matchUboHost(host, "site-b.*"), true, `Expected match: ${host}`);
    }

    // Wildcard TLD negatives
    for (const host of [
        "site-b.com.evil.example",
        "sub.site-b.com.evil.example",
        "site-b.evil.example",
        "notsite-b.com",
        "evil-site-b.com",
        "site-b"
    ]) {
        assert.equal(matchUboHost(host, "site-b.*"), false, `Expected non-match: ${host}`);
    }

    const rules = [
        { hosts: ["site-a.example"], css: ".first { display: none !important; }" },
        {
            hosts: ["site-c.example", "site-a.example"],
            css: ".second { pointer-events: auto !important }"
        },
        { hosts: ["site-b.*"], css: ".alt { display: none !important; }" }
    ];
    assert.equal(
        getUboCssForHost("mobile.site-a.example", rules),
        ".first { display: none !important; }\n.second { pointer-events: auto !important }"
    );
    assert.equal(getUboCssForHost("example.org", rules), "");
});

test("real Imagus-Sieve-RuBoard uBO_FILTERS_*.txt parses all 23 rules cleanly", () => {
    const filePath = findRealUboFiltersPath();
    if (!filePath) return;

    const rules = parseUboFilters(fs.readFileSync(filePath, "utf8"));
    assert.equal(rules.length, 23);

    const hideCount = rules.filter((r) => r.css.endsWith("{ display: none !important; }")).length;
    const styleCount = rules.length - hideCount;
    assert.equal(hideCount, 20); // 19 plain hide + 1 :has(:upward(...)) compiled to hide
    assert.equal(styleCount, 3);

    for (const rule of rules) {
        assert.ok(rule.hosts.length > 0);
        assert.ok(rule.css.length > 0);
        for (const host of rule.hosts) {
            assert.equal(host, host.toLowerCase());
            const sampleHost = host.endsWith(".*") ? `${host.slice(0, -2)}.example` : host;
            const css = getUboCssForHost(sampleHost, rules);
            assert.ok(css.includes(rule.css), `expected CSS match for host pattern ${host}`);
        }
    }
});
