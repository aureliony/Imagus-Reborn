import assert from "node:assert/strict";
import test from "node:test";
import {
    getDownloadDirectory,
    getFilenameFromUrl,
    sanitizeFilename
} from "../src/background/downloads.ts";

test("sanitizeFilename strips invisible format chars, replaces invalid chars, and trims edges", () => {
    assert.equal(sanitizeFilename(' .a/b:c*d?e"f<g>h|i\u200b\u00a0j.~ '), "a_b_c_d_e_f_g_h_i j");
});

test("getDownloadDirectory replaces domain/date/unknown tokens and trims slashes", () => {
    const fixedNow = new Date(2026, 4, 7);
    assert.equal(
        getDownloadDirectory(
            {
                pageDomain: "example.com",
                linkDomain: "links.test",
                fileDomain: "cdn.test"
            },
            "/saved/{page_domain}/{link_domain}/{file_domain}/{Y}-{M}-{D}/{nope}/",
            fixedNow
        ),
        "saved/example.com/links.test/cdn.test/2026-05-07/unknown"
    );
    assert.equal(getDownloadDirectory({}, "   "), "");
});

test("getFilenameFromUrl extracts last pathname segment and tolerates invalid URLs", () => {
    assert.equal(getFilenameFromUrl("https://cdn.example.com/dir/pic.jpg?v=1"), "pic.jpg");
    assert.equal(getFilenameFromUrl("https://cdn.example.com/dir/"), undefined);
    assert.equal(getFilenameFromUrl("not-a-url"), undefined);
});
