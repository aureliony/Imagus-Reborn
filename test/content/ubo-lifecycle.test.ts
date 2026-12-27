import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import type { UboFilterRule } from "../../src/types/config.ts";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const defaults = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "src/data/defaults.json"), "utf8")
) as Record<string, Record<string, unknown>>;

const TEST_RULES: UboFilterRule[] = [
    { hosts: ["site-a.example"], css: ".overlay { display: none !important; }" },
    { hosts: ["site-b.*"], css: ".amz { display: none !important; }" }
];

type ListenerFn = (event: unknown) => void;

interface FakeElement {
    nodeName: string;
    children: FakeElement[];
    childNodes: FakeElement[];
    parentNode: FakeElement | null;
    isConnected: boolean;
    textContent: string;
    style: Record<string, unknown>;
    dataset: Record<string, string>;
    attrs: Map<string, string>;
    ownerDocument: unknown;
    classList: {
        add(...names: string[]): void;
        remove(...names: string[]): void;
        contains(name: string): boolean;
        toggle(name: string, force?: boolean): boolean;
    };
    setAttribute(k: string, v: string): void;
    getAttribute(k: string): string | null;
    removeAttribute(k: string): void;
    appendChild(child: FakeElement): FakeElement;
    removeChild(child: FakeElement): FakeElement;
    remove(): void;
    cloneNode(): FakeElement;
    addEventListener(): void;
    removeEventListener(): void;
    attachShadow(): FakeElement;
    querySelector(): null;
    querySelectorAll(): FakeElement[];
}

function makeFakeElement(tag: string, ownerDocument?: unknown): FakeElement {
    const classes = new Set<string>();
    const el: FakeElement = {
        nodeName: tag.toUpperCase(),
        children: [],
        childNodes: [],
        parentNode: null,
        isConnected: true,
        textContent: "",
        style: {
            setProperty(k: string, v: string) {
                el.style[k] = v;
            },
            removeProperty(k: string) {
                delete el.style[k];
            }
        },
        dataset: {},
        attrs: new Map(),
        ownerDocument,
        classList: {
            add: (...names) => names.forEach((n) => classes.add(n)),
            remove: (...names) => names.forEach((n) => classes.delete(n)),
            contains: (n) => classes.has(n),
            toggle: (n, force) => {
                const next = force ?? !classes.has(n);
                if (next) classes.add(n);
                else classes.delete(n);
                return next;
            }
        },
        setAttribute(k, v) {
            el.attrs.set(k, String(v));
        },
        getAttribute(k) {
            return el.attrs.get(k) ?? null;
        },
        removeAttribute(k) {
            el.attrs.delete(k);
        },
        appendChild(child) {
            if (child.nodeName === "#FRAGMENT") {
                const pending = child.children;
                child.children = [];
                child.childNodes = [];
                for (const nested of pending) el.appendChild(nested);
                return child;
            }
            child.parentNode = el;
            child.isConnected = true;
            el.children.push(child);
            el.childNodes.push(child);
            return child;
        },
        removeChild(child) {
            const idx = el.children.indexOf(child);
            if (idx !== -1) el.children.splice(idx, 1);
            const nIdx = el.childNodes.indexOf(child);
            if (nIdx !== -1) el.childNodes.splice(nIdx, 1);
            child.parentNode = null;
            child.isConnected = false;
            return child;
        },
        remove() {
            el.parentNode?.removeChild(el);
        },
        cloneNode() {
            return makeFakeElement(tag, ownerDocument);
        },
        addEventListener() {},
        removeEventListener() {},
        attachShadow() {
            return makeFakeElement("shadow-root", ownerDocument);
        },
        querySelector: () => null,
        querySelectorAll: () => []
    };
    return el;
}

const contentPath = path.join(REPO_ROOT, "src/content/content.ts");
const bundledCode = buildSync({
    entryPoints: [contentPath],
    bundle: true,
    write: false,
    format: "iife",
    target: ["es2020"],
    define: {
        __IMAGUS_UBO_FILTERS__: JSON.stringify(TEST_RULES)
    }
}).outputFiles[0].text;

function createHarness(options: {
    hostname: string;
    hz?: Record<string, unknown>;
    disabled?: boolean;
    hasHead?: boolean;
}) {
    class HTMLDocument {}
    class Node {}
    class Element extends Node {}
    class HTMLElement extends Element {}
    const doc: Record<string, unknown> = {
        readyState: "complete",
        head: null,
        documentElement: null,
        body: null,
        images: [],
        addEventListener() {},
        removeEventListener() {},
        querySelector: () => null,
        querySelectorAll: () => [],
        elementFromPoint: () => null
    };
    doc.createElement = (tag: string) => makeFakeElement(tag, doc);
    doc.createDocumentFragment = () => makeFakeElement("#fragment", doc);
    doc.createTextNode = (text: string) => {
        const node = makeFakeElement("#text", doc);
        node.textContent = text;
        return node;
    };
    const head = options.hasHead === false ? null : makeFakeElement("head", doc);
    const documentElement = makeFakeElement("html", doc);
    const body = makeFakeElement("body", doc);
    doc.head = head;
    doc.documentElement = documentElement;
    doc.body = body;
    Object.setPrototypeOf(doc, HTMLDocument.prototype);

    const prefs = JSON.parse(JSON.stringify(defaults)) as Record<string, unknown> & {
        hz: Record<string, unknown>;
    };
    prefs.sieve = {};
    prefs.grantUrls = [];
    prefs.messages = {};
    prefs.app = { name: "Imagus Reborn" };
    Object.assign(prefs.hz, options.hz);

    let helloCount = 0;
    let disabled = Boolean(options.disabled);
    let pushListener: ListenerFn | null = null;
    const winListeners = new Map<string, ListenerFn[]>();

    const chrome = {
        runtime: {
            sendMessage(msg: { cmd?: string } | undefined, cb?: (reply: unknown) => void) {
                if (msg?.cmd === "hello") {
                    helloCount++;
                    const reply = { cmd: "hello", prefs, isIframe: false, disabled };
                    cb?.(reply);
                    return Promise.resolve(reply);
                }
                return Promise.resolve({});
            },
            onMessage: {
                addListener(fn: ListenerFn) {
                    pushListener = fn;
                },
                removeListener() {}
            }
        },
        extension: { inIncognitoContext: false }
    };

    const win: Record<string, unknown> = {
        HTMLDocument,
        Node,
        Element,
        HTMLElement,
        Image: class {
            src = "";
        },
        innerWidth: 1280,
        innerHeight: 720,
        pageXOffset: 0,
        pageYOffset: 0,
        screen: { width: 1920, height: 1080 },
        location: {
            href: `https://${options.hostname}/`,
            hostname: options.hostname,
            protocol: "https:"
        },
        document: doc,
        chrome,
        URL,
        RegExp,
        Date,
        Map,
        Set,
        Promise,
        AbortController,
        console: { info() {}, warn() {}, error() {}, log() {} },
        navigator: { userAgent: "Chrome" },
        getComputedStyle: () => ({
            marginTop: "0px",
            marginRight: "0px",
            marginBottom: "0px",
            marginLeft: "0px",
            borderTopWidth: "0px",
            borderRightWidth: "0px",
            borderBottomWidth: "0px",
            borderLeftWidth: "0px",
            paddingTop: "0px",
            paddingRight: "0px",
            paddingBottom: "0px",
            paddingLeft: "0px",
            transitionProperty: "",
            transitionDuration: "0s",
            opacity: "1",
            width: "38px",
            height: "38px"
        }),
        requestAnimationFrame: (fn: () => void) => {
            fn();
            return 1;
        },
        cancelAnimationFrame: () => {},
        setTimeout: () => 1,
        clearTimeout: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        MutationObserver: undefined,
        addEventListener(type: string, fn: ListenerFn) {
            const list = winListeners.get(type) ?? [];
            if (!list.includes(fn)) list.push(fn);
            winListeners.set(type, list);
        },
        removeEventListener(type: string, fn: ListenerFn) {
            const list = winListeners.get(type);
            if (!list) return;
            const idx = list.indexOf(fn);
            if (idx !== -1) list.splice(idx, 1);
        }
    };
    win.window = win;
    win.globalThis = win;

    vm.runInContext(bundledCode, vm.createContext(win), { filename: contentPath });

    const parent = head ?? documentElement;
    const styleEls = () =>
        parent.children.filter((el) => el.nodeName === "STYLE" && el.attrs.has("data-imagus-ubo"));

    const push = async (msg: Record<string, unknown>) => {
        pushListener?.(msg);
        await new Promise((r) => setImmediate(r));
    };

    return {
        get helloCount() {
            return helloCount;
        },
        setDisabled(val: boolean) {
            disabled = val;
        },
        setNativeUboFilters(val: boolean) {
            prefs.hz.nativeUboFilters = val;
        },
        push,
        styleEls,
        prefs,
        doc
    };
}

test("matched host sends hello eagerly, injects once, and toggles cleanly on disable/enable/reinit", async () => {
    const h = createHarness({ hostname: "site-a.example" });
    await new Promise((r) => setImmediate(r));
    assert.equal(h.helloCount, 1);
    assert.equal(h.styleEls().length, 1);
    assert.equal(h.styleEls()[0].textContent, ".overlay { display: none !important; }");

    // Repeated hello / enable must not duplicate <style>.
    await h.push({ cmd: "hello", prefs: h.prefs, isIframe: false, disabled: false });
    assert.equal(h.styleEls().length, 1);

    await h.push({ cmd: "disable" });
    assert.equal(h.styleEls().length, 0);

    await h.push({ cmd: "enable" });
    assert.equal(h.styleEls().length, 1);

    // Reinit removes <style> and re-fetches hello immediately; disabling pref keeps it removed.
    h.setNativeUboFilters(false);
    await h.push({ cmd: "reinit" });
    assert.equal(h.helloCount, 2);
    assert.equal(h.styleEls().length, 0);

    // Re-enable pref via reinit restores <style>.
    h.setNativeUboFilters(true);
    await h.push({ cmd: "reinit" });
    assert.equal(h.helloCount, 3);
    assert.equal(h.styleEls().length, 1);
});

test("unmatched host stays lazy and never injects CSS", async () => {
    const h = createHarness({ hostname: "example.com" });
    await new Promise((r) => setImmediate(r));
    assert.equal(h.helloCount, 0);
    assert.equal(h.styleEls().length, 0);
});

test("falls back to documentElement when doc.head is null", async () => {
    const h = createHarness({ hostname: "www.site-b.de", hasHead: false });
    await new Promise((r) => setImmediate(r));
    assert.equal(h.styleEls().length, 1);
    assert.equal(h.styleEls()[0].textContent, ".amz { display: none !important; }");
});

test("respects nativeUboFilters: false, grants disabled, and deactivate+actTrigger modes", async () => {
    const prefOff = createHarness({ hostname: "site-a.example", hz: { nativeUboFilters: false } });
    await new Promise((r) => setImmediate(r));
    assert.equal(prefOff.styleEls().length, 0);

    const blocked = createHarness({ hostname: "site-a.example", disabled: true });
    await new Promise((r) => setImmediate(r));
    assert.equal(blocked.styleEls().length, 0);
    await blocked.push({ cmd: "enable" });
    assert.equal(blocked.styleEls().length, 1);

    const globallyOff = createHarness({
        hostname: "site-a.example",
        hz: { deactivate: 0, actTrigger: "0" }
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(globallyOff.styleEls().length, 0);

    const holdToEnable = createHarness({
        hostname: "site-a.example",
        hz: { deactivate: 0, actTrigger: "ctrl" }
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(holdToEnable.styleEls().length, 1);
});
