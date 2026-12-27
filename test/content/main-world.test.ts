import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function createBridgeEnvironments(mainVars: Record<string, unknown> = {}) {
    const attrs = new Map<string, string>();
    const listeners = new Map<string, Array<(event: Event) => void>>();

    const documentElement = {
        getAttribute: (name: string) => (attrs.has(name) ? (attrs.get(name) ?? null) : null),
        setAttribute: (name: string, value: unknown) => attrs.set(name, String(value)),
        removeAttribute: (name: string) => attrs.delete(name)
    };

    const sharedDocument = {
        documentElement,
        addEventListener(type: string, fn: (event: Event) => void) {
            let list = listeners.get(type);
            if (!list) {
                list = [];
                listeners.set(type, list);
            }
            list.push(fn);
        },
        dispatchEvent(event: Event) {
            for (const fn of listeners.get(event.type) ?? []) {
                fn(event);
            }
            return true;
        }
    };

    const mainWindow = { ...mainVars };
    const mainContext = vm.createContext({
        window: mainWindow,
        document: sharedDocument
    });
    const mainPath = fileURLToPath(new URL("../../src/content/main-world.ts", import.meta.url));
    const mainBundle = buildSync({
        entryPoints: [mainPath],
        bundle: true,
        write: false,
        format: "iife",
        target: ["es2020"]
    });
    const mainCode = mainBundle.outputFiles[0].text;
    vm.runInContext(mainCode, mainContext, { filename: "src/content/main-world.ts" });

    const userWindow = {};
    const userContext = vm.createContext({
        window: userWindow,
        document: sharedDocument,
        Event,
        navigator: { userAgent: "Chrome" },
        location: { protocol: "https:" },
        chrome: { runtime: {} }
    });
    const appPath = fileURLToPath(new URL("../../src/common/app.ts", import.meta.url));
    const appSource = fs.readFileSync(appPath, "utf8");
    const appBundle = buildSync({
        stdin: {
            contents: `${appSource}\nglobalThis.getMainWorldVar = getMainWorldVar;\n`,
            resolveDir: path.dirname(appPath),
            loader: "ts"
        },
        bundle: true,
        write: false,
        format: "iife",
        target: ["es2020"]
    });
    vm.runInContext(appBundle.outputFiles[0].text, userContext, { filename: "src/common/app.ts" });

    return {
        attrs,
        mainWindow,
        mainContext,
        mainCode,
        getMainWorldVar: userContext.getMainWorldVar as (path: unknown) => unknown
    };
}

test("reads top-level and nested variables from MAIN world window", () => {
    const { getMainWorldVar, attrs } = createBridgeEnvironments({
        strVal: "hello",
        numVal: 42,
        boolVal: false,
        nullVal: null,
        nested: { deep: { items: [{ id: 1 }, { id: 2 }], "a.b.c": 10 } },
        "dotted.key": { "inner.key": "direct" }
    });

    assert.equal(getMainWorldVar("strVal"), "hello");
    assert.equal(getMainWorldVar("numVal"), 42);
    assert.equal(getMainWorldVar("boolVal"), false);
    assert.equal(getMainWorldVar("nullVal"), null);
    assert.deepEqual(plain(getMainWorldVar("nested.deep.items.1")), { id: 2 });
    assert.deepEqual(plain(getMainWorldVar("dotted.key")), { "inner.key": "direct" });
    assert.equal(getMainWorldVar(["nested", "deep", "a.b.c"]), 10);
    assert.equal(getMainWorldVar(["nested", "deep", "items", 1, "id"]), 2);
    assert.equal(getMainWorldVar(["dotted.key", "inner.key"]), "direct");
    assert.equal(attrs.size, 0);
});

test("returns undefined for missing, invalid, or unserializable targets", () => {
    const throwingObj = {};
    Object.defineProperty(throwingObj, "boom", {
        enumerable: true,
        get() {
            throw new Error("denied");
        }
    });

    const { getMainWorldVar, attrs } = createBridgeEnvironments({
        fn: () => 123,
        throwingObj
    });

    assert.equal(getMainWorldVar("doesNotExist"), undefined);
    assert.equal(getMainWorldVar("doesNotExist.child"), undefined);
    assert.equal(getMainWorldVar("fn"), undefined);
    assert.equal(getMainWorldVar("throwingObj"), undefined);
    assert.equal(getMainWorldVar(""), undefined);
    assert.equal(getMainWorldVar([]), undefined);
    assert.equal(getMainWorldVar([null]), undefined);
    assert.equal(getMainWorldVar(null), undefined);
    assert.equal(attrs.size, 0);
});

test("handles circular references, shared DAG objects, and BigInt", () => {
    const shared = { tag: "ok" };
    const cyclic: Record<string, unknown> = {
        name: "root",
        a: shared,
        b: shared,
        big: 9007199254740993n
    };
    cyclic.self = cyclic;

    const { getMainWorldVar } = createBridgeEnvironments({ cyclic });
    assert.deepEqual(plain(getMainWorldVar("cyclic")), {
        name: "root",
        a: { tag: "ok" },
        b: { tag: "ok" },
        big: "9007199254740993"
    });
});

test("duplicate injection of main_world.ts does not register duplicate listeners", () => {
    let getterCalls = 0;
    const { getMainWorldVar, mainWindow, mainContext, mainCode } = createBridgeEnvironments();
    Object.defineProperty(mainWindow, "counter", {
        enumerable: true,
        get() {
            getterCalls += 1;
            return getterCalls;
        }
    });

    vm.runInContext(mainCode, mainContext, { filename: "src/content/main-world.ts" });
    assert.equal(getMainWorldVar("counter"), 1);
    assert.equal(getterCalls, 1);
});
