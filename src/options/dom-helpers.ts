"use strict";

export type OptionDataHandler = (
    data: unknown,
    options: { clear: boolean; overwrite: boolean }
) => boolean | void;

export interface ColorTransElement extends HTMLElement {
    col_trans_timer?: ReturnType<typeof setTimeout>;
}

export interface LngNode extends HTMLElement {
    lng_loaded?: boolean;
}

export interface TrackedFieldElement extends HTMLElement {
    type?: string;
    name?: string;
    value?: string | number;
    checked?: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    rows?: number;
    defValue?: string | number | boolean;
    defChecked?: boolean;
    defaultValue?: string;
    defaultChecked?: boolean;
    nextInput?: HTMLInputElement;
    env?: { editor?: { getValue(): string } };
}

const dirtyKeys = new Set<string>();

export function setDirty(key: string, dirty = true): void {
    if (dirty) dirtyKeys.add(key);
    else dirtyKeys.delete(key);
    syncSaveAlert();
}

export function clearDirtyByPrefix(prefix: string): void {
    for (const key of dirtyKeys) {
        if (key.startsWith(prefix)) dirtyKeys.delete(key);
    }
    syncSaveAlert();
}

export function clearAllDirty(): void {
    dirtyKeys.clear();
    syncSaveAlert();
}

export function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attributes: Record<string, unknown> = {},
    children: Array<Node | string | false | null | undefined> = []
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
        if (value === undefined || value === false) continue;
        if (name === "text") node.textContent = String(value);
        else if (name === "className") node.className = String(value);
        else if (name.startsWith("on") && typeof value === "function")
            node.addEventListener(name.slice(2), value as EventListener);
        else node.setAttribute(name, value === true ? "" : String(value));
    }
    for (const child of children) {
        if (child) node.append(child);
    }
    return node;
}

export function bindSearchInput(
    input: HTMLInputElement | null,
    clearBtn: HTMLElement | null,
    {
        onSearch,
        onClear,
        onEnter,
        onInput
    }: {
        onSearch: () => void;
        onClear: () => void;
        onEnter?: () => void;
        onInput?: () => void;
    }
): void {
    if (!input) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    input.onkeydown = (e: KeyboardEvent) => {
        if ((e.altKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            return;
        }
        clearTimeout(timer);
        if (e.key === "Escape") {
            if (input.value) {
                e.preventDefault();
                onClear();
            } else {
                input.blur();
            }
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            onSearch();
            onEnter?.();
            return;
        }
        if (e.which >= 33 && e.which <= 40) return;
        if (!onInput) timer = setTimeout(onSearch, 200);
    };
    input.oninput = () => {
        clearTimeout(timer);
        if (clearBtn) clearBtn.style.visibility = input.value ? "visible" : "hidden";
        onInput?.();
        if (!input.value.trim()) {
            onClear();
        } else {
            timer = setTimeout(onSearch, 200);
        }
    };
    clearBtn?.addEventListener("click", () => {
        onClear();
        input.focus();
    });
}

export const $ = function (id: string): HTMLElement | null {
    return document.getElementById(id);
};

export const _ = function (msg: string): string {
    try {
        return chrome.i18n.getMessage(msg) || msg;
    } catch {
        return msg;
    }
};

const ALLOWED_HTML_TAGS =
    /^([apbiusq]|d(iv|el)|em|h[1-6]|i(mg|ns)|s((pan|mall)|u[bp])|[bh]r|pre|code|blockquote|[ou]l|li|d[ltd]|t([rhd]|able|head|body|foot)|svg|symbol|line|path)$/i;
const ALLOWED_HTML_ATTRS =
    /^(data-|stroke-|(class|style|xmlns|viewBox|i?d|fill|line(cap|join)|transform|[xy][12])$)/i;
let sanitizerBody: HTMLElement | null = null;

function cleanNode(node: Element): void {
    let childCount = node.childElementCount;
    const children = node.children || node.childNodes;
    while (childCount--) {
        const child = children[childCount];
        if (child.nodeType !== Node.TEXT_NODE) {
            if (ALLOWED_HTML_TAGS.test(child.nodeName)) {
                let attrCount = child.attributes.length;
                while (attrCount--) {
                    const attrName = child.attributes[attrCount].name;
                    if (!ALLOWED_HTML_ATTRS.test(attrName)) {
                        child.removeAttribute(attrName);
                    }
                }
                if (child.childElementCount) cleanNode(child);
            } else {
                child.parentNode?.removeChild(child);
            }
        }
    }
}

export function insertHTML(target: HTMLElement | null, content: string): void {
    if (!target || typeof content !== "string") return;
    if (!content.includes("<")) {
        target.insertAdjacentText("beforeend", content);
        return;
    }
    sanitizerBody ??= document.implementation.createHTMLDocument("").body;
    sanitizerBody.innerHTML = content;
    cleanNode(sanitizerBody);
    const doc = target.ownerDocument;
    const fragment = doc.createDocumentFragment();
    while (sanitizerBody.firstChild) {
        fragment.appendChild(doc.adoptNode(sanitizerBody.firstChild));
    }
    target.appendChild(fragment);
}

export function restartAnimation(el: Element | null | undefined, className: string): void {
    if (!el) return;
    el.classList.remove(className);
    void (el as HTMLElement).offsetWidth;
    el.classList.add(className);
}

export const processLNG = function (nodes: ArrayLike<LngNode>): void {
    let nodeIdx = nodes.length;
    while (nodeIdx--) {
        if (nodes[nodeIdx].lng_loaded) continue;
        const els = nodes[nodeIdx].querySelectorAll<HTMLElement>("[data-lng]");
        let elemIdx = els.length;
        while (elemIdx--) {
            const el = els[elemIdx];
            const lngKey = el.dataset["lng"];
            const str = lngKey ? _(lngKey) : "";
            const attrSpec = el.dataset["lngattr"];
            if (attrSpec) {
                if (attrSpec === "title" || attrSpec === "placeholder") {
                    (el as HTMLInputElement)[attrSpec] = str;
                }
                el.removeAttribute("data-lngattr");
            } else insertHTML(el, str);
            el.removeAttribute("data-lng");
        }
        nodes[nodeIdx].lng_loaded = true;
    }
};

export const color_trans = function (
    node: ColorTransElement | null,
    color: string | null,
    time?: number
): void {
    if (!node) return;
    clearTimeout(node.col_trans_timer);
    if (color === null) {
        node.style.color = "";
        delete node.col_trans_timer;
        return;
    }
    node.style.color = color;
    node.col_trans_timer = setTimeout(function () {
        color_trans(node, null);
    }, time || 2e3);
};

export const download = function (data: string, filename?: string, exportAsText?: boolean): void {
    const link = document.createElement("a");
    if (exportAsText) {
        chrome.tabs.create({
            url: "data:text/plain;charset=utf-8," + encodeURIComponent(data)
        });
        return;
    }
    const blobUrl = URL.createObjectURL(new Blob([data], { type: "text/plain" }));
    link.href = blobUrl;
    link.download = (filename || "").replace(/\s/g, "_");
    link.dispatchEvent(new MouseEvent("click"));
    setTimeout(function () {
        URL.revokeObjectURL(blobUrl);
    }, 1000);
};

export function hasUnsavedChanges(): boolean {
    return dirtyKeys.size > 0;
}

export function syncSaveAlert(): void {
    $("save_button")?.classList.toggle("alert", hasUnsavedChanges());
}

export function getFieldValue(el: TrackedFieldElement): string {
    if (el.classList.contains("ace_text-input")) {
        return (el.parentElement as TrackedFieldElement | null)?.env?.editor?.getValue() ?? "";
    }
    return String(el.value ?? "");
}

export function onValueChange(event: Event): void {
    if (event.stopPropagation) event.stopPropagation();
    const target = event.target as TrackedFieldElement | null;
    if (!target || target.id === "sieve_search" || target.id === "options_search") return;
    if (target.closest?.("#shortcut_editor") || target.closest?.("#sieve_container > div")) return;

    const id = target.id || target.name || target.dataset.id;
    if (!id) return;

    if (target.type === "checkbox") {
        const baseline = target.defChecked !== undefined ? target.defChecked : false;
        setDirty(id, baseline !== target.checked);
    } else {
        const value = getFieldValue(target);
        const baseline = target.defValue !== undefined ? String(target.defValue) : "";
        setDirty(id, value !== undefined && String(value) !== baseline);
    }
}
