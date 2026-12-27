import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parse } from "acorn";
import { applySievePatches, type SievePatchMap } from "../../scripts/sieve-patch.ts";

function findRealSievePath(): string | null {
    const dir = path.resolve("Imagus-Sieve-RuBoard");
    if (!fs.existsSync(dir)) return null;
    const match = fs
        .readdirSync(dir)
        .filter((name) => /^Imagus_sieve_.*\.json$/.test(name))
        .sort()[0];
    return match ? path.join(dir, match) : null;
}

test("applySievePatches replaces literally (no $-pattern expansion) and sets fields", () => {
    const base = {
        Demo: { url: ": http://example.com/$1", to: "old" }
    };
    const out = applySievePatches(base, {
        Demo: {
            replace: [
                {
                    field: "url",
                    find: "http://example.com/$1",
                    replace: "https://example.com/$&$1"
                }
            ],
            set: { off: 1, to: "new" }
        }
    });
    assert.equal(out.Demo.url, ": https://example.com/$&$1");
    assert.equal(out.Demo.to, "new");
    assert.equal(out.Demo.off, 1);
    // Original object must not be mutated.
    assert.equal(base.Demo.url, ": http://example.com/$1");
    assert.equal("off" in base.Demo, false);
});

test("applySievePatches supports all: true and rejects missing, non-string, or ambiguous matches", () => {
    const base = {
        Dup: { res: "foo foo", num: 1 }
    };

    assert.throws(() => applySievePatches(base, { Missing: { set: { off: 1 } } }), /not found/);
    assert.throws(
        () =>
            applySievePatches(base, {
                Dup: { replace: [{ field: "num", find: "1", replace: "2" }] }
            }),
        /expected string field/
    );
    assert.throws(
        () =>
            applySievePatches(base, {
                Dup: { replace: [{ field: "res", find: "", replace: "x" }] }
            }),
        /empty find string/
    );
    assert.throws(
        () =>
            applySievePatches(base, {
                Dup: { replace: [{ field: "res", find: "bar", replace: "baz" }] }
            }),
        /did not match/
    );
    assert.throws(
        () =>
            applySievePatches(base, {
                Dup: { replace: [{ field: "res", find: "foo", replace: "bar" }] }
            }),
        /matched 2 times/
    );

    const out = applySievePatches(base, {
        Dup: { replace: [{ field: "res", find: "foo", replace: "bar", all: true }] }
    });
    assert.equal(out.Dup.res, "bar bar");
});

test("Imagus-Sieve-RuBoard/patches.json applies cleanly and keeps patched fields valid", () => {
    const sievePath = findRealSievePath();
    const patchesPath = path.resolve("Imagus-Sieve-RuBoard/patches.json");
    if (!sievePath || !fs.existsSync(patchesPath)) return;

    const rawSieve = JSON.parse(fs.readFileSync(sievePath, "utf8")) as Record<
        string,
        Record<string, unknown>
    >;
    const patches = JSON.parse(fs.readFileSync(patchesPath, "utf8")) as SievePatchMap;
    const patched = applySievePatches(rawSieve, patches);

    for (const [ruleName, patch] of Object.entries(patches)) {
        const rule = patched[ruleName];
        const fields = new Set<string>([
            ...(patch.replace?.map((op) => op.field) ?? []),
            ...Object.keys(patch.set ?? {})
        ]);
        for (const field of fields) {
            const val = rule[field];
            if (typeof val !== "string" || !val) continue;
            if (field === "res" && /^:\n\s*\S/.test(val)) {
                parse(val.slice(1), {
                    ecmaVersion: "latest",
                    sourceType: "module",
                    allowAwaitOutsideFunction: true,
                    allowReturnOutsideFunction: true
                });
            } else if (field === "res") {
                for (const line of val.split(/\n+/)) {
                    if (line.trim()) new RegExp(line, "i");
                }
            } else if (field === "to" && /^:\n\s*\S/.test(val)) {
                parse(val.slice(1), {
                    ecmaVersion: "latest",
                    sourceType: "module",
                    allowReturnOutsideFunction: true
                });
            } else if (field === "url" && /^:\s*\S/.test(val)) {
                parse(`(${val.slice(1).replace(/;\s*$/, "")})`, {
                    ecmaVersion: "latest",
                    sourceType: "module"
                });
            } else if (field === "link" || field === "img") {
                new RegExp(val, "i");
            }
        }
    }
});
