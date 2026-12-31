import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { testGlobals } from "../helpers/globals.ts";

const REPO_ROOT = process.env.TARGET_REPO
    ? path.resolve(process.env.TARGET_REPO)
    : fileURLToPath(new URL("../..", import.meta.url));
const defaults = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "src/data/defaults.json"), "utf8")
) as Record<string, Record<string, unknown>>;

type ListenerFn = (event: unknown) => void;

interface FakeEventTarget {
    addEventListener(
        type: string,
        fn: ListenerFn,
        opts?: boolean | { capture?: boolean; signal?: AbortSignal }
    ): void;
    removeEventListener(type: string, fn: ListenerFn, opts?: boolean | { capture?: boolean }): void;
    listeners(type: string, capture?: boolean): ListenerFn[];
    dispatch(event: { type: string } & Record<string, unknown>): unknown;
    [key: string]: unknown;
}

interface FakeElement extends FakeEventTarget {
    children: FakeElement[];
    childNodes: unknown[];
    childElementCount: number;
    firstElementChild?: FakeElement | null;
    parentNode: FakeElement | null;
    parentElement: FakeElement | null;
    shadowRoot: FakeEventTarget | null;
    attributes: Map<string, string>;
    classList: {
        add(...names: string[]): void;
        remove(...names: string[]): void;
        contains(n: string): boolean;
        toggle(n: string, force?: boolean): boolean;
    };
    isFragment?: boolean;
    id?: string;
    src?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    clientWidth?: number;
    clientHeight?: number;
    setAttribute(k: string, v: unknown): void;
    getAttribute(k: string): string | null;
    removeAttribute(k: string): void;
    hasAttribute(k: string): boolean;
    appendChild(child: FakeElement): FakeElement;
    insertBefore(child: FakeElement, ref: FakeElement): FakeElement;
    removeChild(child: FakeElement): FakeElement;
    remove(): void;
    cloneNode(): FakeElement;
    contains(other: unknown): boolean;
    closest(selector: string): FakeElement | null;
    matches(): boolean;
    querySelector(sel: string): FakeElement | null;
    querySelectorAll(): FakeElement[];
    getBoundingClientRect(): Record<string, number>;
    attachShadow(): FakeEventTarget;
    click(): void;
    focus(): void;
    ownerDocument: unknown;
}

function makeEventTarget(extra: Record<string, unknown> = {}): FakeEventTarget {
    const map = new Map<string, ListenerFn[]>();
    const keyOf = (type: string, capture: boolean) => `${type}:${capture ? 1 : 0}`;
    const target: FakeEventTarget = {
        ...extra,
        addEventListener(type, fn, opts) {
            const signal = typeof opts === "object" ? opts?.signal : undefined;
            if (signal?.aborted) return;
            const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
            const key = keyOf(type, capture);
            let list = map.get(key);
            if (!list) {
                list = [];
                map.set(key, list);
            }
            if (!list.includes(fn)) list.push(fn);
            if (signal) {
                signal.addEventListener(
                    "abort",
                    () => target.removeEventListener(type, fn, capture),
                    {
                        once: true
                    }
                );
            }
        },
        removeEventListener(type, fn, opts) {
            const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
            const list = map.get(keyOf(type, capture));
            if (!list) return;
            const idx = list.indexOf(fn);
            if (idx >= 0) list.splice(idx, 1);
        },
        listeners(type, capture) {
            if (capture === undefined) {
                return [
                    ...(map.get(keyOf(type, false)) || []),
                    ...(map.get(keyOf(type, true)) || [])
                ];
            }
            return [...(map.get(keyOf(type, capture)) || [])];
        },
        dispatch(event) {
            const list = [
                ...this.listeners(event.type, true),
                ...this.listeners(event.type, false)
            ];
            for (const fn of list) fn(event);
            return event;
        }
    };
    return target;
}

function makeStyle() {
    const props: Record<string, string> = {};
    return new Proxy(props, {
        get(target, prop) {
            if (typeof prop === "symbol") return undefined;
            if (prop === "setProperty") return (k: string, v: string) => (target[k] = v);
            if (prop === "removeProperty") return (k: string) => delete target[k];
            if (prop === "getPropertyValue") return (k: string) => target[k] || "";
            if (prop === "cssText") return "";
            return target[prop] ?? "";
        },
        set(target, prop, value) {
            if (typeof prop === "string") target[prop] = String(value);
            return true;
        }
    });
}

function makeClassList() {
    const set = new Set<string>();
    return {
        add: (...names: string[]) => names.forEach((n) => set.add(n)),
        remove: (...names: string[]) => names.forEach((n) => set.delete(n)),
        contains: (n: string) => set.has(n),
        toggle: (n: string, force?: boolean) => {
            if (force === undefined) {
                if (set.has(n)) {
                    set.delete(n);
                    return false;
                }
                set.add(n);
                return true;
            }
            if (force) set.add(n);
            else set.delete(n);
            return Boolean(force);
        }
    };
}

function makeElement(tag: string, ownerDoc: unknown): FakeElement {
    const el = makeEventTarget({
        tagName: tag.toUpperCase(),
        localName: tag.toLowerCase(),
        nodeName: tag.toUpperCase(),
        nodeType: 1,
        children: [] as FakeElement[],
        childNodes: [] as unknown[],
        childElementCount: 0,
        dataset: {},
        style: makeStyle(),
        classList: makeClassList(),
        attributes: new Map<string, string>(),
        parentNode: null,
        parentElement: null,
        shadowRoot: null,
        naturalWidth: 0,
        naturalHeight: 0,
        clientWidth: 100,
        clientHeight: 100,
        clientTop: 0,
        offsetLeft: 0,
        offsetTop: 0,
        title: "",
        href: "",
        src: "",
        setAttribute(this: FakeElement, k: string, v: unknown) {
            this.attributes.set(k, String(v));
            if (k === "src") this.src = String(v);
            if (k === "id") this.id = String(v);
        },
        getAttribute(this: FakeElement, k: string) {
            return this.attributes.get(k) ?? null;
        },
        removeAttribute(this: FakeElement, k: string) {
            this.attributes.delete(k);
            if (k === "src") this.src = "";
        },
        hasAttribute(this: FakeElement, k: string) {
            return this.attributes.has(k);
        },
        appendChild(this: FakeElement, child: FakeElement) {
            if (child?.isFragment) {
                for (const nested of child.children) this.appendChild(nested);
                child.children.length = 0;
                return child;
            }
            if (child.parentNode) child.parentNode.removeChild?.(child);
            child.parentNode = this;
            child.parentElement = this;
            this.children.push(child);
            this.childNodes.push(child);
            this.childElementCount = this.children.length;
            this.firstElementChild = this.children[0] || null;
            return child;
        },
        insertBefore(this: FakeElement, child: FakeElement, ref: FakeElement) {
            const idx = this.children.indexOf(ref);
            if (idx < 0) return this.appendChild(child);
            child.parentNode = this;
            child.parentElement = this;
            this.children.splice(idx, 0, child);
            this.childNodes.splice(idx, 0, child);
            this.childElementCount = this.children.length;
            this.firstElementChild = this.children[0] || null;
            return child;
        },
        removeChild(this: FakeElement, child: FakeElement) {
            const idx = this.children.indexOf(child);
            if (idx >= 0) {
                this.children.splice(idx, 1);
                this.childNodes.splice(idx, 1);
                this.childElementCount = this.children.length;
                this.firstElementChild = this.children[0] || null;
                child.parentNode = null;
                child.parentElement = null;
            }
            return child;
        },
        remove(this: FakeElement) {
            this.parentNode?.removeChild?.(this);
        },
        cloneNode() {
            return makeElement(tag, ownerDoc);
        },
        contains(this: FakeElement, other: unknown) {
            let cur = other as FakeElement | null;
            while (cur) {
                if (cur === this) return true;
                cur = cur.parentNode;
            }
            return false;
        },
        closest(this: FakeElement, selector: string) {
            if (selector.includes(".vjs-control-bar") && this.classList.contains("vjs-control-bar"))
                return this;
            return null;
        },
        matches() {
            return false;
        },
        querySelector() {
            return null;
        },
        querySelectorAll() {
            return [];
        },
        getBoundingClientRect() {
            return { left: 10, top: 10, right: 110, bottom: 110, width: 100, height: 100 };
        },
        attachShadow(this: FakeElement) {
            const sr = makeEventTarget({
                children: [] as FakeElement[],
                appendChild(this: { children: FakeElement[] }, c: FakeElement) {
                    c.parentNode = this as unknown as FakeElement;
                    this.children.push(c);
                    return c;
                },
                contains(this: { children: FakeElement[] }, other: unknown) {
                    return this.children.some((c) => c.contains?.(other));
                },
                elementFromPoint: () => null,
                elementsFromPoint: () => []
            });
            this.shadowRoot = sr;
            return sr;
        },
        click() {},
        focus() {},
        ownerDocument: ownerDoc
    }) as FakeElement;
    return el;
}

function makeEvent(type: string, props: Record<string, unknown> = {}) {
    const ev = {
        type,
        isTrusted: true,
        button: 0,
        clientX: 50,
        clientY: 50,
        pageX: 50,
        pageY: 50,
        screenX: 50,
        screenY: 50,
        deltaY: 120,
        timeStamp: 100,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        defaultPrevented: false,
        propagationStopped: false,
        target: null as unknown,
        relatedTarget: null as unknown,
        composedPath() {
            return this.target ? [this.target] : [];
        },
        preventDefault() {
            this.defaultPrevented = true;
        },
        stopPropagation() {
            this.propagationStopped = true;
        },
        stopImmediatePropagation() {
            this.propagationStopped = true;
        },
        ...props
    };
    return ev;
}

async function loadContentScript(
    hzOverride: Record<string, unknown> = {},
    opts: {
        sieve?: Array<Record<string, unknown>>;
        onResolve?: (msg: Record<string, unknown>, reply: (payload: unknown) => void) => void;
        immediateTimeouts?: boolean;
        onReady?: (ctx: { doc: FakeEventTarget; body: FakeElement }) => void;
        onChildListObserver?: (cb: (records: Array<{ addedNodes: unknown[] }>) => void) => void;
    } = {}
) {
    class HTMLDocument {}
    class Node {}
    class Element extends Node {}
    class HTMLElement extends Element {}

    const doc = makeEventTarget({
        compatMode: "CSS1Compat",
        readyState: "complete",
        hidden: false,
        fullscreenElement: null,
        images: [],
        documentElement: null,
        head: null,
        body: null,
        createElement(tag: string) {
            const el = makeElement(tag, doc);
            Object.setPrototypeOf(el, HTMLElement.prototype);
            return el;
        },
        createDocumentFragment() {
            const frag = {
                isFragment: true,
                children: [] as FakeElement[],
                childNodes: [] as unknown[],
                appendChild(c: FakeElement) {
                    this.children.push(c);
                    this.childNodes.push(c);
                    return c;
                }
            };
            return frag;
        },
        createTextNode(text: string) {
            return { nodeType: 3, textContent: text };
        },
        elementFromPoint: () => null,
        elementsFromPoint: () => [],
        querySelector: () => null,
        exitFullscreen: () => Promise.resolve()
    }) as FakeEventTarget & {
        documentElement: FakeElement;
        head: FakeElement;
        body: FakeElement;
        createElement(tag: string): FakeElement;
    };
    Object.setPrototypeOf(doc, HTMLDocument.prototype);
    doc.documentElement = makeElement("html", doc);
    doc.documentElement.clientWidth = 1280;
    doc.documentElement.clientHeight = 720;
    doc.head = makeElement("head", doc);
    doc.body = makeElement("body", doc);

    let onRuntimeMessage: ((msg: unknown) => void) | null = null;
    const prefs = JSON.parse(JSON.stringify(defaults)) as Record<string, unknown> & {
        hz: Record<string, unknown>;
    };
    prefs.sieve = opts.sieve ?? {};
    prefs.grantUrls = [];
    prefs.messages = {};
    prefs.app = { name: "Imagus Reborn" };
    Object.assign(prefs.hz, {
        deactivate: 1,
        delay: 0,
        waitHide: false,
        fzOnPress: 1,
        fzMode: 1,
        fzDefault: false,
        preload: 0,
        history: false,
        markOnHovered: "",
        cursorHints: false,
        cursorHintsOnHovered: false,
        hideIdleCursor: -1,
        scrollVideoWithCtrl: false,
        pileWheel: 1,
        ...hzOverride
    });

    const chrome = {
        runtime: {
            sendMessage(msg: { cmd?: string } | undefined, cb?: (reply: unknown) => void) {
                if (msg?.cmd === "hello") {
                    const reply = { cmd: "hello", prefs, isIframe: false, disabled: false };
                    if (cb) cb(reply);
                    else onRuntimeMessage?.(reply);
                    return Promise.resolve(reply);
                }
                if (msg?.cmd === "resolve" && opts.onResolve) {
                    opts.onResolve(msg as Record<string, unknown>, (payload) => {
                        if (cb) cb(payload);
                        else onRuntimeMessage?.(payload);
                    });
                    return Promise.resolve({});
                }
                return Promise.resolve({});
            },
            onMessage: {
                addListener(fn: (msg: unknown) => void) {
                    onRuntimeMessage = fn;
                },
                removeListener() {}
            }
        },
        extension: { inIncognitoContext: false }
    };

    const win = makeEventTarget({
        HTMLDocument,
        Node,
        Element,
        HTMLElement,
        innerWidth: 1280,
        innerHeight: 720,
        pageXOffset: 0,
        pageYOffset: 0,
        screen: { width: 1920, height: 1080 },
        location: { href: "https://example.com/page", protocol: "https:" },
        document: doc,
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
        setTimeout: (fn: () => void) => {
            if (opts.immediateTimeouts) queueMicrotask(fn);
            return 1;
        },
        clearTimeout: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        MutationObserver: opts.onChildListObserver
            ? class {
                  cb: (records: Array<{ addedNodes: unknown[] }>) => void;
                  constructor(cb: (records: Array<{ addedNodes: unknown[] }>) => void) {
                      this.cb = cb;
                  }
                  observe(_target: unknown, config?: { childList?: boolean }) {
                      if (config?.childList) opts.onChildListObserver?.(this.cb);
                  }
                  disconnect() {}
              }
            : undefined,
        Image: class {
            src = "";
        }
    });
    win.window = win;
    win.globalThis = win;
    win.chrome = chrome;
    win.URL = URL;
    win.RegExp = RegExp;
    win.Date = Date;
    win.Map = Map;
    win.Set = Set;
    win.Promise = Promise;
    win.AbortController = AbortController;
    win.console = { info() {}, warn() {}, error() {}, log() {} };
    win.navigator = { userAgent: "Chrome" };

    const contentPath = path.join(REPO_ROOT, "src/content/content.ts");
    const bundle = buildSync({
        entryPoints: [contentPath],
        bundle: true,
        write: false,
        format: "iife",
        target: ["es2020"]
    });
    const context = vm.createContext(win);
    vm.runInContext(bundle.outputFiles[0].text, context, { filename: contentPath });

    opts.onReady?.({ doc, body: doc.body });

    // Wake initialization via initial mousemove -> hello handshake.
    win.dispatch(makeEvent("mousemove", { clientX: 5, clientY: 5 }));
    await new Promise((r) => setImmediate(r));

    return {
        win,
        doc,
        makeElement: (tag: string) => doc.createElement(tag),
        sendRuntimeMessage: (msg: unknown) => onRuntimeMessage?.(msg)
    };
}

test("full-zoom enter, drag, and click-out remove all window listeners and preserve page scroll", async () => {
    const { win, doc, makeElement } = await loadContentScript();
    const thumb = makeElement("img");
    thumb.setAttribute("src", "https://example.com/photo.jpg");
    thumb.naturalWidth = 800;
    thumb.naturalHeight = 600;
    thumb.clientWidth = 200;
    thumb.clientHeight = 150;
    const outside = makeElement("div");

    // Hover image to open popup
    win.dispatch(makeEvent("mouseover", { target: thumb, clientX: 50, clientY: 50 }));
    await new Promise((r) => setImmediate(r));

    const root = doc.documentElement.children.find((el) => el.classList.contains("imagus"));
    assert.ok(root?.shadowRoot, "popup shadow root should be created");
    const popup = (root.shadowRoot.children as FakeElement[]).find(
        (el) => el.id === "imagus-popup"
    );
    assert.ok(popup);
    const img = popup.children.find((el) => el.id === "imagus-img");
    assert.ok(img);
    assert.equal(win.listeners("wheel", true).length, 1, "wheel listener attached while open");

    // Re-open with naturalWidth set so state reaches 4 (visible)
    img.naturalWidth = 800;
    img.naturalHeight = 600;
    const thumb2 = makeElement("img");
    thumb2.setAttribute("src", "https://example.com/photo2.jpg");
    thumb2.naturalWidth = 800;
    thumb2.naturalHeight = 600;
    thumb2.clientWidth = 200;
    thumb2.clientHeight = 150;
    img.setAttribute("src", "https://example.com/photo2.jpg");
    win.dispatch(makeEvent("mouseover", { target: thumb2, clientX: 60, clientY: 60 }));
    await new Promise((r) => setImmediate(r));

    // Enter full-zoom via right-click shortcut (mousedown + contextmenu)
    win.dispatch(
        makeEvent("mousedown", { button: 2, target: img, clientX: 60, clientY: 60, timeStamp: 100 })
    );
    win.dispatch(
        makeEvent("contextmenu", {
            button: 2,
            target: img,
            clientX: 60,
            clientY: 60,
            timeStamp: 150
        })
    );
    assert.equal(
        doc.listeners("wheel", true).length,
        1,
        "onPageScroll stays permanently attached during full-zoom"
    );
    assert.equal(win.listeners("click", true).length, 1, "fzClickAct attached in full-zoom");

    // Page scroll listener must no-op during full-zoom (does not attach mover)
    doc.dispatch(makeEvent("wheel", { target: outside, clientX: 500, clientY: 500, deltaY: 120 }));
    assert.equal(
        win.listeners("mousemove", true).length,
        1,
        "onPageScroll must not add mover while in full-zoom"
    );

    // Drag inside full-zoom and release: mouseup listener must be removed
    win.dispatch(
        makeEvent("mousedown", { button: 0, ctrlKey: true, target: img, clientX: 60, clientY: 60 })
    );
    assert.equal(win.listeners("mouseup", true).length, 2, "fzDragEnd attached during drag");
    win.dispatch(makeEvent("mouseup", { button: 0, target: img, clientX: 80, clientY: 80 }));
    assert.equal(win.listeners("mouseup", true).length, 1, "fzDragEnd removed after drag ends");

    // Click outside popup to exit full-zoom / reset
    win.dispatch(makeEvent("click", { button: 0, target: outside, clientX: 500, clientY: 500 }));
    assert.equal(win.listeners("click", true).length, 0, "fzClickAct removed on reset");
    assert.equal(win.listeners("wheel", true).length, 0, "onWheel removed on reset");
    assert.equal(doc.listeners("wheel", true).length, 1, "onPageScroll restored once on reset");
    assert.equal(
        doc.documentElement.listeners("mouseleave", false).length,
        1,
        "mouseleave listener not duplicated on reset"
    );

    // Wheel scrolling on the page must NOT be prevented after closing full-zoom
    const wheelEv = makeEvent("wheel", {
        target: outside,
        clientX: 500,
        clientY: 500,
        deltaY: 120
    });
    win.dispatch(wheelEv);
    doc.dispatch(wheelEv);
    assert.equal(wheelEv.defaultPrevented, false, "page scroll must not be blocked after exit");

    // Repeat enter + exit to confirm no listener accumulation
    win.dispatch(makeEvent("mousemove", { target: outside, clientX: 510, clientY: 510 }));
    assert.equal(
        win.listeners("mousemove", true).length,
        0,
        "m_move and mover both removed after exit and subsequent mousemove"
    );
    win.dispatch(makeEvent("mouseover", { target: thumb2, clientX: 60, clientY: 60 }));
    await new Promise((r) => setImmediate(r));
    win.dispatch(
        makeEvent("mousedown", { button: 2, target: img, clientX: 60, clientY: 60, timeStamp: 300 })
    );
    win.dispatch(
        makeEvent("contextmenu", {
            button: 2,
            target: img,
            clientX: 60,
            clientY: 60,
            timeStamp: 350
        })
    );
    win.dispatch(makeEvent("click", { button: 0, target: outside, clientX: 500, clientY: 500 }));
    assert.equal(win.listeners("click", true).length, 0, "fzClickAct removed on second reset");
    assert.equal(win.listeners("wheel", true).length, 0, "onWheel removed on second reset");
    assert.equal(doc.listeners("wheel", true).length, 1, "onPageScroll still registered once");
    assert.equal(
        doc.documentElement.listeners("mouseleave", false).length,
        1,
        "mouseleave still registered once"
    );
    win.dispatch(makeEvent("mousemove", { target: outside, clientX: 520, clientY: 520 }));
    assert.equal(
        win.listeners("mousemove", true).length,
        0,
        "no mousemove listener leak after second exit"
    );
});

test("media.playPause registers the same keyup listener that keyup_pause removes", async () => {
    const win = makeEventTarget();
    let shortcuts: { keyup_pause(e: unknown): void };
    testGlobals.window ??= win;
    testGlobals.chrome ??= { runtime: {} };
    const appUrl = pathToFileURL(path.join(REPO_ROOT, "src/common/app.ts")).href;
    const { setCfg } = (await import(appUrl)) as typeof import("../../src/common/app.ts");
    setCfg({ hz: { hideControlsDelay: 0 } } as never);
    const shortcutsUrl = pathToFileURL(
        path.join(REPO_ROOT, "src/content/runtime/shortcuts.ts")
    ).href;
    const { createShortcutActions, createShortcutMethods } = (await import(
        shortcutsUrl
    )) as typeof import("../../src/content/runtime/shortcuts.ts");
    const scopeUrl = pathToFileURL(
        path.join(REPO_ROOT, "src/content/runtime/listener-scope.ts")
    ).href;
    const { createListenerScope } = (await import(
        scopeUrl
    )) as typeof import("../../src/content/runtime/listener-scope.ts");
    const pauseScope = createListenerScope();
    const noop = () => {};
    const slices = {
        dom: {},
        hover: {},
        input: { pauseIsDown: 0 },
        media: {
            player: {
                _isAudio: false,
                paused: () => false,
                pause: noop,
                play: noop,
                playbackRate: () => 1,
                options: noop,
                controls: () => true,
                userActive: noop
            }
        },
        popup: { state: 4 }
    };
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");
    const ctx = createTestViewerContext({
        scopes: { pause: pauseScope },
        modules: { events: { methods: { isVideo: () => true } } }
    });
    const actions = createShortcutActions(slices as never, win as never, ctx);
    ctx.shortcutActions = actions;
    shortcuts = createShortcutMethods(slices as never, win as never, ctx) as unknown as {
        keyup_pause(e: unknown): void;
    };
    ctx.modules.shortcuts.keyup_pause = (e) => shortcuts.keyup_pause(e);
    const ev = { type: "keydown", key: " ", code: "Space", which: 32, repeat: false };
    actions["media.playPause"](ev as never);
    assert.equal(win.listeners("keyup", true).length, 1, "keyup_pause listener attached");
    win.dispatch({ ...ev, type: "keyup" });
    assert.equal(win.listeners("keyup", true).length, 0, "keyup_pause listener removed on keyup");
});

test("createListenerScope allocates lazily, aborts idempotently, and renews cleanly", async () => {
    const scopeUrl = pathToFileURL(
        path.join(REPO_ROOT, "src/content/runtime/listener-scope.ts")
    ).href;
    const { createListenerScope } = (await import(
        scopeUrl
    )) as typeof import("../../src/content/runtime/listener-scope.ts");
    const scope = createListenerScope();
    // Idempotent abort before any signal() call must not throw
    assert.doesNotThrow(() => scope.abort());

    const win = makeEventTarget();
    let hits = 0;
    const fn = () => hits++;
    win.addEventListener("click", fn, { capture: true, signal: scope.signal() });
    win.addEventListener("click", fn, { capture: true, signal: scope.signal() });
    assert.equal(win.listeners("click", true).length, 1);

    scope.abort();
    assert.equal(win.listeners("click", true).length, 0);
    win.dispatch(makeEvent("click"));
    assert.equal(hits, 0);

    // Re-registering after abort uses a fresh live signal
    win.addEventListener("click", fn, { capture: true, signal: scope.signal() });
    win.dispatch(makeEvent("click"));
    assert.equal(hits, 1);
    scope.abort();
    assert.equal(win.listeners("click", true).length, 0);
});

test("preload isolates this.TRG so hovering postA does not poison postB cache", async () => {
    const observerHolder: {
        cb: ((records: Array<{ addedNodes: unknown[] }>) => void) | null;
    } = { cb: null };
    const { win, makeElement } = await loadContentScript(
        { preload: 3 },
        {
            sieve: [
                {
                    link: "^feed\\.example/post/(\\w+)",
                    to: `:\nconst active = this.TRG || this.node;\nreturn active?.href ? active.href.replace("feed.example/post/", "cdn.example/") + ".jpg" : "";`
                }
            ],
            onChildListObserver(cb) {
                observerHolder.cb = cb;
            }
        }
    );

    const postA = makeElement("a");
    postA.href = "https://feed.example/post/alpha";
    const postB = makeElement("a");
    postB.href = "https://feed.example/post/beta";
    postB.matches = () => true;

    // Hover postA first so hover.target is postA when preload processes newly added postB
    win.dispatch(makeEvent("mouseover", { target: postA, clientX: 40, clientY: 40 }));
    await new Promise((r) => setImmediate(r));
    assert.equal(
        (postA as unknown as Record<string, unknown>).IMGS_c_resolved,
        "https://cdn.example/alpha.jpg"
    );

    observerHolder.cb?.([{ addedNodes: [postB] }]);
    await new Promise((r) => setImmediate(r));
    assert.equal(
        (postB as unknown as Record<string, unknown>).IMGS_c_resolved,
        "https://cdn.example/beta.jpg"
    );
});

test("stale resolved replies and background loops do not hijack the currently hovered link", async () => {
    const pendingReplies: Array<{
        msg: Record<string, unknown>;
        reply: (payload: unknown) => void;
    }> = [];
    const { win, doc, makeElement, sendRuntimeMessage } = await loadContentScript(
        {},
        {
            immediateTimeouts: true,
            sieve: [
                {
                    link: "^feed\\.example/post/(\\w+)",
                    res: "https://feed.example/loop/(\\w+)",
                    loop: 1
                },
                {
                    link: "^feed\\.example/loop/(\\w+)",
                    to: `:\nconst active = this.TRG || this.node;\nreturn active?.href ? active.href.replace(/feed\\.example\\/(?:post|loop)\\//, "cdn.example/") + ".jpg" : "";`
                }
            ],
            onResolve(msg, reply) {
                pendingReplies.push({ msg, reply });
            }
        }
    );

    const postA = makeElement("a");
    postA.href = "https://feed.example/post/alpha";
    const postB = makeElement("a");
    postB.href = "https://feed.example/post/beta";

    // Hover postA (starts resolve #0), then move to postB (starts resolve #1)
    win.dispatch(makeEvent("mouseover", { target: postA, clientX: 20, clientY: 20 }));
    await new Promise((r) => setImmediate(r));
    win.dispatch(
        makeEvent("mouseover", { target: postB, relatedTarget: postA, clientX: 60, clientY: 60 })
    );
    await new Promise((r) => setImmediate(r));
    assert.equal(pendingReplies.length, 2);

    // Late reply for postA must NOT hijack postB via this.TRG or overwrite postA cache
    const reqA = pendingReplies[0];
    reqA.reply({
        cmd: "resolved",
        id: reqA.msg.id,
        m: "https://feed.example/loop/alpha",
        params: { rule: { id: 0, loop_param: "link" } }
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(
        (
            (postA as unknown as Record<string, unknown>).IMGS_c_resolved as
                | { URL?: string }
                | undefined
        )?.URL,
        "https://feed.example/post/alpha"
    );

    // Unknown/stale reply id must NOT fall back to hover.target (postB)
    type TestEl = {
        id: string;
        src?: string;
        children: TestEl[];
        classList: { contains(cls: string): boolean };
        shadowRoot?: { children: TestEl[] };
    };
    const rootChildren = doc.documentElement.children as unknown as TestEl[];
    const imgEl = rootChildren
        .find((c) => c.classList.contains("imagus"))
        ?.shadowRoot?.children.find((c) => c.id === "imagus-popup")
        ?.children.find((c) => c.id === "imagus-img");
    assert.ok(imgEl, "imagus-img element should exist");
    sendRuntimeMessage({
        cmd: "resolved",
        id: 9999,
        m: "https://cdn.example/wrong.jpg",
        params: { rule: { id: 1, loop_param: "link" } }
    });
    await new Promise((r) => setImmediate(r));
    assert.notEqual(imgEl.src, "https://cdn.example/wrong.jpg");
    assert.equal(
        (
            (postB as unknown as Record<string, unknown>).IMGS_c_resolved as
                | { URL?: string }
                | undefined
        )?.URL,
        "https://feed.example/post/beta"
    );
});

test("onMouseDown on video control bar moves external focus into videojs without blurring shadow controls", async () => {
    const appUrl = pathToFileURL(path.join(REPO_ROOT, "src/common/app.ts")).href;
    const { setCfg } = (await import(appUrl)) as typeof import("../../src/common/app.ts");
    setCfg({ hz: { deactivate: 1, actTrigger: "ctrl", fzOnPress: 1 } } as never);

    const eventsUrl = pathToFileURL(path.join(REPO_ROOT, "src/content/runtime/events.ts")).href;
    const { createEventController } = (await import(
        eventsUrl
    )) as typeof import("../../src/content/runtime/events.ts");
    const { createTestViewerContext } = await import("../helpers/viewer-context.ts");

    const root = { id: "root" };
    const outsideInput = { nodeName: "INPUT" };
    const focusCalls: Array<unknown> = [];
    const videojsEl = {
        focus(opts?: unknown) {
            focusCalls.push(opts);
            doc.activeElement = root;
        }
    };
    const doc = {
        compatMode: "CSS1Compat",
        documentElement: { clientWidth: 1280, clientHeight: 720 },
        body: { clientWidth: 1280, clientHeight: 720 },
        activeElement: outsideInput as unknown
    };
    const slices = {
        dom: { root, media: videojsEl, video: null, videojs: videojsEl },
        hover: { target: null, lastScrollTarget: null },
        input: { mouseDownX: 0, mouseDownY: 0, keymap: null },
        media: { source: undefined },
        popup: { state: 4, hidePending: true, fullZoomMode: "follow", iFrame: false }
    };
    const controller = createEventController(
        slices as never,
        {} as never,
        doc as never,
        createTestViewerContext()
    );
    const controlTarget = {
        closest: (sel: string) => (sel.includes(".vjs-control-bar") ? {} : null)
    };

    // Focus outside the popup (e.g., page <input>) moves into videojs with preventScroll
    controller.onMouseDown(
        makeEvent("mousedown", {
            button: 0,
            target: controlTarget,
            clientX: 100,
            clientY: 100
        }) as never
    );
    assert.deepEqual(focusCalls, [{ preventScroll: true }]);
    assert.equal(doc.activeElement, root);

    // Focus already inside the popup shadow root is left alone (avoids blurring open menus)
    controller.onMouseDown(
        makeEvent("mousedown", {
            button: 0,
            target: controlTarget,
            clientX: 100,
            clientY: 100
        }) as never
    );
    assert.equal(focusCalls.length, 1);
});
