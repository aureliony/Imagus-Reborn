import assert from "node:assert/strict";
import test from "node:test";
import { transformToAsync } from "../../src/background/async-transform.ts";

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
    const result = await new Function("XMLHttpRequest", transformToAsync(code))(FakeXHR);
    assert.equal(result, "body:https://example.com/a");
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
    const result = await new Function("XMLHttpRequest", transformToAsync(code))(FakeXHR);
    assert.equal(result, "body:https://example.com/b");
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
    const [mapped, sent] = new Function(transformToAsync(code))();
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
    const result = await new Function("sym", "x", transformToAsync(code))(sym, xhr);
    assert.equal(result, "body:https://example.com/d");
});

test("transformToAsync rewrites awaited .map()/.forEach() with async callbacks to *Async()", async () => {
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
    assert.match(transformed, /items\.mapAsync\(/);
    assert.match(transformed, /items\.forEachAsync\(/);
    assert.doesNotMatch(transformed, /\bawait\s+\(await\s+items\./);
});

test("transformToAsync does not double-wrap already-awaited optional chains", () => {
    const code = "async function run(a, fn) { return [await a?.send(), await fn?.()]; }";
    const transformed = transformToAsync(code);
    assert.doesNotMatch(transformed, /\bawait\s+\(await\s+/);
});
