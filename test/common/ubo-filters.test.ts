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
        "BBC.COM##a::after",
        "csfd.cz,csfd.sk##.media-img > picture > img:style(pointer-events: auto !important)",
        'picdrop.com##[data-cy="thumb"]:style(position:relative;z-index:10;)',
        'x.com##.a.b:has(:upward([data-testid="videoComponent"]))',
        "amazon.*##.overlay"
    ].join("\r\n");

    const rules = parseUboFilters(source);
    assert.deepEqual(rules, [
        { hosts: ["bbc.com"], css: "a::after { display: none !important; }" },
        {
            hosts: ["csfd.cz", "csfd.sk"],
            css: ".media-img > picture > img { pointer-events: auto !important }"
        },
        {
            hosts: ["picdrop.com"],
            css: '[data-cy="thumb"] { position:relative;z-index:10; }'
        },
        {
            hosts: ["x.com"],
            css: '[data-testid="videoComponent"] .a.b { display: none !important; }'
        },
        { hosts: ["amazon.*"], css: ".overlay { display: none !important; }" }
    ]);
});

test("parseUboFilters fails loudly on unrecognized or unsupported syntax", () => {
    const cases: Array<[string, RegExp]> = [
        ["", /0 valid cosmetic/],
        ["! only comment\n   \n", /0 valid cosmetic/],
        ["foo.com#bar", /line 1.*Network/],
        ["##.generic", /line 1.*generic/],
        ["a.com#@#.exc", /line 1.*exception/],
        ["a.com##+js(abort, x)", /line 1.*ScriptletInjectionRule/],
        ["a.com##^script:has-text(foo)", /line 1.*HtmlFilteringRule/],
        ["~sub.a.com##.foo", /line 1.*negated domain/],
        ["/a\\.com/##.foo", /line 1.*invalid or unsupported host/],
        ["*.com##.foo", /line 1.*invalid or unsupported host/],
        ["*##.foo", /line 1.*invalid or unsupported host/],
        ["a.com##div:remove()", /line 1.*unsupported CSS injection action/],
        ["a.com##div:style()", /line 1.*empty declarations/],
        ["a.com##div:style(color: red; })", /line 1.*invalid style declarations/],
        ["a.com##div:style(color: red):has(.x)", /line 1/],
        ["a.com##div:has-text(foo)", /line 1.*unsupported extended CSS/],
        ["a.com##div:matches-css(color: red)", /line 1.*unsupported extended CSS/],
        ["a.com##div:xpath(//div)", /line 1.*unsupported extended CSS/],
        ["a.com##div:upward(2)", /line 1.*unsupported extended CSS/],
        ["a.com##div:has(:upward(2))", /line 1.*CSS selector ancestor/],
        ["a.com##.a > .b:has(:upward(.p))", /line 1.*combinators\/commas/],
        ["a.com##.a:has(:upward(.p, .q))", /line 1.*comma list/],
        ["a.com##.a:has(:upward(.p):not(.q))", /line 1.*unsupported extended CSS/],
        ["a.com##.a:has(:upward(.p:has-text(x)))", /line 1.*procedural selector/],
        ["a.com##.ok\ntrailing prose", /line 2.*Network/]
    ];

    for (const [input, expected] of cases) {
        assert.throws(() => parseUboFilters(input), expected, `Input should fail: ${input}`);
    }
});

test("matchUboHost and getUboCssForHost handle exact, subdomain, FQDN, comma, and wildcard TLD", () => {
    assert.equal(matchUboHost("x.com", "x.com"), true);
    assert.equal(matchUboHost("mobile.x.com", "x.com"), true);
    assert.equal(matchUboHost("X.COM.", "x.com"), true);
    assert.equal(matchUboHost("notx.com", "x.com"), false);
    assert.equal(matchUboHost("x.com.evil.com", "x.com"), false);
    assert.equal(matchUboHost("apple.com", "music.apple.com"), false);
    assert.equal(matchUboHost("music.apple.com", "music.apple.com"), true);
    assert.equal(matchUboHost("", "x.com"), false);

    // Wildcard TLD positives
    for (const host of [
        "amazon.com",
        "www.amazon.com",
        "smile.amazon.co.uk",
        "amazon.co.jp",
        "amazon.com.br",
        "amazon.de",
        "AMAZON.COM."
    ]) {
        assert.equal(matchUboHost(host, "amazon.*"), true, `Expected match: ${host}`);
    }

    // Wildcard TLD negatives
    for (const host of [
        "amazon.com.evil.com",
        "sub.amazon.com.evil.com",
        "amazon.evil.com",
        "notamazon.com",
        "evil-amazon.com",
        "amazon"
    ]) {
        assert.equal(matchUboHost(host, "amazon.*"), false, `Expected non-match: ${host}`);
    }

    const rules = [
        { hosts: ["x.com"], css: ".first { display: none !important; }" },
        { hosts: ["a.com", "x.com"], css: ".second { pointer-events: auto !important }" },
        { hosts: ["amazon.*"], css: ".amz { display: none !important; }" }
    ];
    assert.equal(
        getUboCssForHost("mobile.x.com", rules),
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

    assert.equal(
        getUboCssForHost("www.bbc.com", rules),
        "a::after { display: none !important; }\n.fZevdn.CustomCTA-styles__CtaContainerButtonStyled-sc-be08601b-1 { display: none !important; }"
    );
    assert.equal(
        getUboCssForHost("www.csfd.cz", rules),
        ".media-img > picture > img { pointer-events: auto !important }"
    );
    assert.equal(
        getUboCssForHost("app.picdrop.com", rules),
        '[data-cy="thumb"] { position:relative;z-index:10; }'
    );
    assert.equal(
        getUboCssForHost("x.com", rules),
        '[data-testid="videoComponent"] .css-175oi2r.r-1p0dtai.r-1d2f490.r-u8s1d.r-zchlnj.r-ipm5af { display: none !important; }\narticle video + div img { pointer-events: auto !important }'
    );
    assert.equal(
        getUboCssForHost("www.amazon.co.uk", rules),
        "._Y3Itb_media-thumbnail-overlay_1te5m.a-section { display: none !important; }"
    );
    assert.equal(
        getUboCssForHost("shopee.sg", rules),
        ".shopee-rating-media-list-image__content--blur { display: none !important; }"
    );
});
