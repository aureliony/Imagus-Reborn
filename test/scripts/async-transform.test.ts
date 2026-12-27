import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parse } from "acorn";
import { applySievePatches, type SievePatchMap } from "../../scripts/sieve-patch.ts";
import { needsAsyncTransform, transformToAsync } from "../../scripts/async-transform.ts";
import { hashSieveSource } from "../../src/common/sieve-hash.ts";

class FakeXHR {
    url = "";
    responseText = "";

    open(_method: string, url: string) {
        this.url = url;
    }
    async send() {
        await Promise.resolve();
        this.responseText = `body:${this.url}`;
        return this;
    }
}

const mapAsync = async <T, R>(
    items: T[],
    cb: (item: T, idx: number, list: T[]) => Promise<R> | R
) => Promise.all(items.map(cb));
const forEachAsync = async <T>(
    items: T[],
    cb: (item: T, idx: number, list: T[]) => Promise<unknown> | unknown
) => {
    await Promise.all(items.map(cb));
};

function runTransformed(code: string, extraNames: string[] = [], extraVals: unknown[] = []) {
    return new Function(
        "XMLHttpRequest",
        "__imagusMapAsync",
        "__imagusForEachAsync",
        ...extraNames,
        transformToAsync(code)
    )(FakeXHR, mapAsync, forEachAsync, ...extraVals);
}

test("transformToAsync awaits xhr.send() inside object method shorthand", async () => {
    const code = `
const obj = {
    fetch(url) {
        const x = new XMLHttpRequest();
        x.open("GET", url, true);
        x.send();
        return x.responseText;
    }
};
return obj.fetch("https://example.com/a");
`;
    assert.equal(await runTransformed(code), "body:https://example.com/a");
});

test("transformToAsync awaits xhr.send() inside class method", async () => {
    const code = `
class Client {
    load(url) {
        const x = new XMLHttpRequest();
        x.open("GET", url, true);
        x.send();
        return x.responseText;
    }
}
return new Client().load("https://example.com/b");
`;
    assert.equal(await runTransformed(code), "body:https://example.com/b");
});

test("transformToAsync parenthesizes awaited X.send() before member access", async () => {
    const code = "function f(xhr) { return xhr.send().responseText; }";
    const xhr = new FakeXHR();
    xhr.open("GET", "https://example.com/c");
    const result = await new Function("xhr", `${transformToAsync(code)}\nreturn f(xhr);`)(xhr);
    assert.equal(result, "body:https://example.com/c");
});

test("transformToAsync ignores computed property lookups named send/map/forEach", async () => {
    const code = `
const map = "m";
const send = "s";
const obj = {
    m: (fn) => fn({ send: (n) => n + 10 }),
    s: (n) => n * 3
};
return [obj[map]((x) => x.send(1)), obj[send](2)];
`;
    const [mapped, sent] = runTransformed(code);
    assert.equal(await mapped, 11);
    assert.equal(sent, 6);
});

test("transformToAsync awaits xhr.send() inside static computed class method", async () => {
    const sym = Symbol("load");
    const code = `
class A {
    static [sym]() {
        x.send();
        return x.responseText;
    }
}
return A[sym]();
`;
    const xhr = new FakeXHR();
    xhr.open("GET", "https://example.com/d");
    assert.equal(
        await runTransformed(code, ["sym", "x"], [sym, xhr]),
        "body:https://example.com/d"
    );
});

test("transformToAsync rewrites .map()/.forEach() with async callbacks to injected helpers", async () => {
    const code = `
async function run(items) {
    const out = await items.map(async (item) => await item.send());
    const seen = [];
    await items.forEach(async (item) => {
        seen.push(await item.send());
    });
    return { out, seen };
}
return run;
`;
    const transformed = transformToAsync(code);
    assert.match(transformed, /__imagusMapAsync\(items,/);
    assert.match(transformed, /__imagusForEachAsync\(items,/);
    assert.doesNotMatch(transformed, /mapAsync|forEachAsync/);
    assert.doesNotMatch(transformed, /\bawait\s+\(await\s+/);
});

test("transformToAsync does not double-wrap already-awaited optional chains", () => {
    const code = "async function run(a, fn) { return [await a?.send(), await fn?.()]; }";
    const transformed = transformToAsync(code);
    assert.doesNotMatch(transformed, /\bawait\s+\(await\s+/);
});

test("transformToAsync emits ASI-safe statement awaits and runs helper-based forEach", async () => {
    const code = `
const load = (url) => {
    const x = new XMLHttpRequest()
    x.open("GET", url, false)
    x.setRequestHeader("Accept", "application/json")
    x.send()
    return x.responseText
}
const items = [{ send: async () => 1 }]
const runAll = () => {
    const tag = "ok"
    items.forEach(async (item) => { await item.send() })
    return tag
}
return (async () => [await load("https://example.com/asi"), await runAll()])()
`;
    class HeaderXHR extends FakeXHR {
        setRequestHeader(_k: string, _v: string) {}
    }
    const transformed = transformToAsync(code);
    assert.doesNotMatch(transformed, /^\s*\(await /m);
    const result = await new Function(
        "XMLHttpRequest",
        "__imagusMapAsync",
        "__imagusForEachAsync",
        transformed
    )(HeaderXHR, mapAsync, forEachAsync);
    assert.deepEqual(result, ["body:https://example.com/asi", "ok"]);
});

test("needsAsyncTransform detects multiline 3-arg open() and ignores comments/strings/2-arg open()", () => {
    assert.equal(
        needsAsyncTransform(`
            const req = new XMLHttpRequest();
            req.open(
                "GET",
                "https://example.com/item",
                false
            );
            req.send();
        `),
        true
    );
    assert.equal(
        needsAsyncTransform(`
            const req = new XMLHttpRequest();
            req.open("GET", "https://example.com/item");
            req.send();
        `),
        false
    );
    assert.equal(
        needsAsyncTransform(`
            // const req = new XMLHttpRequest(); req.open("GET", url, false);
            fetch("https://example.com/item", { headers: { "X-Requested-With": "XMLHttpRequest" } });
        `),
        false
    );
    assert.equal(
        needsAsyncTransform(`
            const note = "new XMLHttpRequest().open('GET', url, false)";
            return note;
        `),
        false
    );
});

test("hashSieveSource is deterministic and sensitive to edits", () => {
    const a = hashSieveSource("const x = 1;");
    const b = hashSieveSource("const x = 1;");
    const c = hashSieveSource("const x = 2;");
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.match(a, /^[0-9a-f]{16}$/);
});

test("transformToAsync compiles every matching rule in Imagus-Sieve-RuBoard cleanly", () => {
    const dir = path.resolve("Imagus-Sieve-RuBoard");
    if (!fs.existsSync(dir)) return;
    const match = fs
        .readdirSync(dir)
        .filter((name) => /^Imagus_sieve_.*\.json$/.test(name))
        .sort()[0];
    if (!match) return;

    let sieve = JSON.parse(fs.readFileSync(path.join(dir, match), "utf8")) as Record<
        string,
        Record<string, unknown>
    >;
    const patchesPath = path.join(dir, "patches.json");
    if (fs.existsSync(patchesPath)) {
        sieve = applySievePatches(
            sieve,
            JSON.parse(fs.readFileSync(patchesPath, "utf8")) as SievePatchMap
        );
    }

    let count = 0;
    for (const [name, rule] of Object.entries(sieve)) {
        if (typeof rule.res !== "string" || !rule.res.startsWith(":\n")) continue;
        const raw = rule.res.slice(2);
        if (!needsAsyncTransform(raw)) continue;
        const out = transformToAsync(raw);
        assert.doesNotThrow(
            () =>
                parse(out, {
                    ecmaVersion: "latest",
                    sourceType: "module",
                    allowAwaitOutsideFunction: true,
                    allowReturnOutsideFunction: true
                }),
            `re-parse failed for rule ${name}`
        );
        assert.doesNotMatch(out, /^\s*\(await /m, `ASI-unsafe await in rule ${name}`);
        count++;
    }
    assert.ok(count > 100, `expected >100 matching rules, got ${count}`);
});
