import assert from "node:assert/strict";
import test from "node:test";
import {
    formatGrantEntries,
    formatSendToHosts,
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
