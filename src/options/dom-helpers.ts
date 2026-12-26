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

export const input_changes: Record<string, boolean> = {};

let ruleDirtyHandler: ((ruleNode: HTMLElement) => void) | null = null;

export function registerRuleDirtySync(handler: (ruleNode: HTMLElement) => void): void {
    ruleDirtyHandler = handler;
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

let insertHTMLImpl = function (element: HTMLElement | null, html: string) {
    const allowedTags =
            /^([apbiusq]|d(iv|el)|em|h[1-6]|i(mg|ns)|s((pan|mall)|u[bp])|[bh]r|pre|code|blockquote|[ou]l|li|d[ltd]|t([rhd]|able|head|body|foot)|svg|symbol|line|path)$/i,
        allowedAttrs =
            /^(data-|stroke-|(class|style|xmlns|viewBox|i?d|fill|line(cap|join)|transform|[xy][12])$)/i,
        tempBody = document.implementation.createHTMLDocument("").body;
    const cleanNode = function (node: Element) {
        let childCount = node.childElementCount;
        const children = node.children || node.childNodes;
        while (childCount--) {
            const child = children[childCount];
            if (child.nodeType !== Node.TEXT_NODE) {
                if (allowedTags.test(child.nodeName)) {
                    let attrCount = child.attributes.length;
                    while (attrCount--) {
                        const attrName = child.attributes[attrCount].name;
                        if (!allowedAttrs.test(attrName)) {
                            child.removeAttribute(attrName);
                        }
                    }
                    if (child.childElementCount) {
                        cleanNode(child);
                    }
                } else {
                    child.parentNode?.removeChild(child);
                }
            }
        }
    };
    insertHTMLImpl = function (target: HTMLElement | null, content: string) {
        if (target && typeof content === "string") {
            if (content.indexOf("<") !== -1) {
                tempBody.innerHTML = content;
                cleanNode(tempBody);
                const doc = target.ownerDocument;
                const fragment = doc.createDocumentFragment();
                while (tempBody.firstChild) {
                    let node = tempBody.firstChild;
                    node = doc.adoptNode(node);
                    fragment.appendChild(node);
                }
                target.appendChild(fragment);
            } else {
                target.insertAdjacentText("beforeend", content);
            }
        }
    };
    insertHTMLImpl(element, html);
};

export function insertHTML(element: HTMLElement | null, html: string): void {
    insertHTMLImpl(element, html);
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
            const lngArgs = el.dataset["lngargs"];
            if (lngArgs === void 0) continue;
            const args = lngArgs.split(" ");
            for (let argIdx = args.length - 1; argIdx >= 0; argIdx--) {
                const pair = args[argIdx].split(":");
                const dataAttr = "data-" + pair[0];
                const attrnode = el.querySelector("[" + dataAttr + "]");
                if (!attrnode) continue;
                const attrNames = pair[1].split(",");
                for (let nameIdx = attrNames.length - 1; nameIdx >= 0; nameIdx--) {
                    const attrName = attrNames[nameIdx];
                    if (!/^(href|style|target)$/i.test(attrName)) continue;
                    const val = el.getAttribute(dataAttr + "-" + attrName);
                    if (val !== null) attrnode.setAttribute(attrName, val);
                }
            }
            el.removeAttribute("data-lngargs");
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
    if (exportAsText || link.download === void 0 || !URL.createObjectURL) {
        chrome.runtime.sendMessage({
            cmd: "open",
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
    return Object.keys(input_changes).length > 0;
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
    if (target.closest?.("#shortcut_editor")) return;
    const ruleNode = target.closest?.("#sieve_container > div") as HTMLElement | null;
    if (ruleNode) {
        ruleDirtyHandler?.(ruleNode);
        return;
    }

    const id = target.id || target.name || target.dataset.id;
    if (!id) return;

    if (target.type === "checkbox") {
        const baseline = target.defChecked !== undefined ? target.defChecked : false;
        if (baseline !== target.checked) input_changes[id] = true;
        else delete input_changes[id];
    } else {
        const value = getFieldValue(target);
        const baseline = target.defValue !== undefined ? String(target.defValue) : "";
        if (value !== undefined && String(value) !== baseline) input_changes[id] = true;
        else delete input_changes[id];
    }
    if (!Object.keys(input_changes).some((key) => key !== "form_reset")) {
        delete input_changes["form_reset"];
    }
    syncSaveAlert();
}
