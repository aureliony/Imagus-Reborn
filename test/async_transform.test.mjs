import assert from "node:assert/strict";
import test from "node:test";
import { transformToAsync } from "../src/background/async_transform.mjs";

test("transformToAsync handles object method shorthand calling xhr.send()", () => {
    const code = `
const obj = {
    fetch(url) {
        const x = new XMLHttpRequest();
        x.open("GET", url, true);
        x.send();
        return x.responseText;
    }
};
`;
    const result = transformToAsync(code);
    assert.doesNotThrow(() => new Function("XMLHttpRequest", result));
    assert.match(result, /async fetch\(url\)/);
    assert.match(result, /await x\.send\(\)/);
});

test("transformToAsync handles class method calling xhr.send()", () => {
    const code = `
class Client {
    load(url) {
        const x = new XMLHttpRequest();
        x.open("GET", url, true);
        x.send();
        return x.responseText;
    }
}
`;
    const result = transformToAsync(code);
    assert.doesNotThrow(() => new Function("XMLHttpRequest", result));
    assert.match(result, /async load\(url\)/);
    assert.match(result, /await x\.send\(\)/);
});

test("transformToAsync parenthesizes awaited X.send() before member access", () => {
    const code = "function f(xhr) { return xhr.send().responseText; }";
    const result = transformToAsync(code);
    assert.doesNotThrow(() => new Function(result));
    assert.equal(result, "async function f(xhr) { return (await xhr.send()).responseText; }");
});

test("transformToAsync ignores computed property lookups named send/map/forEach", () => {
    const code = "const r = obj[map]((x) => x.send(1)); const s = obj[send](2);";
    const result = transformToAsync(code);
    assert.doesNotMatch(result, /mapAsync/);
    assert.match(result, /obj\[map\]/);
    assert.match(result, /obj\[send\]\(2\)/);
});

test("transformToAsync places async before brackets for static computed methods", () => {
    const code = "class A { static [sym]() { x.send(1); } }";
    const result = transformToAsync(code);
    assert.doesNotThrow(() => new Function("sym", "x", result));
    assert.match(result, /static async \[sym\]\(\)/);
});
