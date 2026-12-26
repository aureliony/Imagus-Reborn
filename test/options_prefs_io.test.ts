import assert from "node:assert/strict";
import test from "node:test";
import {
    formatGrantEntries,
    formatPrefSnapshot,
    formatSendToHosts,
    getDefaultSelectIndex,
    parseGrantEntries,
    parseSendToHosts
} from "../src/options/prefs-io.ts";

test("formatSendToHosts and parseSendToHosts round-trip pipe-delimited host pairs", () => {
    const hosts = [
        ["+Google", "https://images.google.com/search?q=%url"],
        ["TinEye", "https://tineye.com/search?url=%url"]
    ];
    const text = formatSendToHosts(hosts);
    assert.deepEqual(parseSendToHosts(text + "\nmalformed-line\n"), hosts);
});

test("formatGrantEntries and parseGrantEntries handle comments, plain rules, and regex validation", () => {
    const entries = [
        { op: ";", txt: "commented rule" },
        { op: "!", url: "example.com/" },
        { op: "~~", url: "^https://cdn\\.example\\.com/" }
    ];
    const formatted = formatGrantEntries(entries);
    assert.deepEqual(parseGrantEntries(formatted + "\nnot-a-grant\n"), entries);
    assert.deepEqual(parseGrantEntries(""), []);
    assert.throws(() => parseGrantEntries("!!:[unclosed"), SyntaxError);
});

test("formatPrefSnapshot guards missing and non-object prefs", () => {
    assert.equal(formatPrefSnapshot({ hz: { delay: 100 } }, "hz_delay"), '{"hz":{"delay":100}}');
    assert.equal(formatPrefSnapshot({ hz: { delay: 100 } }, "hz_"), '{"hz":{"delay":100}}');
    assert.equal(formatPrefSnapshot({}, "hz_delay"), null);
    assert.equal(formatPrefSnapshot({ hz: null }, "hz_delay"), null);
    assert.equal(formatPrefSnapshot({ hz: "raw" }, "hz_delay"), null);
});

test("getDefaultSelectIndex falls back to 0 when no option has selected attribute", () => {
    const mkOpt = (sel: boolean) => ({
        hasAttribute: (name: string) => name === "selected" && sel
    });
    assert.equal(
        getDefaultSelectIndex({ length: 3, 0: mkOpt(false), 1: mkOpt(true), 2: mkOpt(false) }),
        1
    );
    assert.equal(
        getDefaultSelectIndex({
            length: 4,
            0: mkOpt(false),
            1: mkOpt(false),
            2: mkOpt(false),
            3: mkOpt(false)
        }),
        0
    );
    assert.equal(getDefaultSelectIndex({ length: 0 }), -1);
});
