"use strict";

import { app, cfg, buildNodes, readCfg, platform } from "../common/app.ts";
import { ShortcutEditor } from "./shortcuts.ts";
import { SieveUI } from "./SieveUI.ts";
import { parseNumericField } from "./numeric.ts";

type OptionDataHandler = (
    data: unknown,
    options: { clear: boolean; overwrite: boolean }
) => boolean | void;

interface ColorTransElement extends HTMLElement {
    col_trans_timer?: ReturnType<typeof setTimeout>;
}

interface LngNode extends HTMLElement {
    lng_loaded?: boolean;
}

interface ImporterElement extends HTMLElement {
    data_handler?: OptionDataHandler;
    visible?: (show?: boolean | Event) => void;
    ondata?: (data: unknown, button: HTMLElement) => void;
    readfile?: (file: File) => void;
}

interface TrackedFieldElement extends HTMLElement {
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

interface SearchInputElement extends HTMLInputElement {
    timer?: ReturnType<typeof setTimeout>;
}

interface NavMenuElement extends HTMLElement {
    active?: HTMLAnchorElement | null;
}

interface ResetButtonElement extends HTMLElement {
    pending?: ReturnType<typeof setTimeout>;
    reset?: () => void;
}

interface GrantRecord {
    op: string;
    txt?: string;
    rules?: string;
    opts?: string;
    url?: string;
}

interface LocaleTranslator {
    name?: string;
    fullname?: string;
    email?: string;
    web?: string;
}

interface LocaleInfo {
    name?: string;
    "%"?: number;
    translators?: LocaleTranslator[];
}

export const input_changes: Record<string, boolean> = {};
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

let insertHTML = function (element: HTMLElement | null, html: string) {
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
    insertHTML = function (target: HTMLElement | null, content: string) {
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
    insertHTML(element, html);
};

const processLNG = function (nodes: ArrayLike<LngNode>) {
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
) {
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

export const ImprtHandler = function (
    caption: string,
    data_handler: OptionDataHandler,
    hide_opts?: { clear?: boolean | number; overwrite?: boolean | number }
) {
    let inputs: NodeListOf<HTMLInputElement & { nextInput?: HTMLInputElement }> | undefined;
    const importer = $("importer") as ImporterElement | null;
    if (!importer) return;
    const textArea = importer.querySelector("textarea") as HTMLTextAreaElement;
    if (importer.data_handler !== data_handler) {
        importer.data_handler = data_handler;
        textArea.value = "";
        if (importer.firstElementChild) {
            importer.firstElementChild.textContent = caption + " - " + _("IMPR_IMPORT");
        }
        inputs = importer.querySelectorAll(".op_buttons div > div > input[id]");
        const opts = hide_opts || {};
        if (inputs[0].parentElement) {
            inputs[0].parentElement.style.display = opts.clear ? "none" : "";
        }
        if (inputs[1].parentElement) {
            inputs[1].parentElement.style.display = opts.overwrite ? "none" : "";
        }
        inputs[0].checked = inputs[1].checked = false;
        inputs[1].disabled = false;
        const lastEl = inputs[1].parentElement?.lastElementChild as HTMLElement | null;
        if (lastEl) lastEl.style.color = "";
    }
    const imprt_file = $("imprt_file") as HTMLInputElement;
    if (imprt_file.onchange) {
        importer.visible?.(true);
        return;
    }
    if (!inputs) inputs = importer.querySelectorAll(".op_buttons div > div > input[id]");
    inputs[0].nextInput = inputs[1];
    inputs[0].onchange = function () {
        const self = this as HTMLInputElement & { nextInput?: HTMLInputElement };
        if (!self.nextInput) return;
        self.nextInput.disabled = self.checked;
        if (self.checked) self.nextInput.checked = false;
        const lastEl = self.nextInput.parentElement?.lastElementChild as HTMLElement | null;
        if (lastEl) lastEl.style.color = self.checked ? "silver" : "";
    };
    importer.visible = function (show?: boolean | Event) {
        importer.style.display = show === true ? "block" : "none";
        if (show === true) {
            textArea.focus();
        }
    };
    const closeBtn = importer.querySelector("b");
    if (closeBtn) closeBtn.onclick = importer.visible;
    importer.ondata = function (data: unknown, button: HTMLElement) {
        const checkboxes = importer.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
        const options = { clear: checkboxes[0].checked, overwrite: checkboxes[1].checked };
        if (importer.data_handler?.(data, options) === false) color_trans(button, "red");
        else {
            importer.visible?.(false);
            input_changes["import_data"] = true;
            syncSaveAlert();
        }
    };
    importer.readfile = function (file: File) {
        if (file.size > 5242880) color_trans(imprt_file.parentElement, "red");
        else {
            const reader = new FileReader();
            reader.onerror = function () {
                color_trans(imprt_file.parentElement, "red");
            };
            reader.onload = function (e) {
                let parsed: unknown;
                try {
                    parsed = JSON.parse(String(e.target?.result ?? ""));
                } catch {
                    alert(_("INVALIDFORMAT"));
                    return;
                }
                if (imprt_file.parentElement) importer.ondata?.(parsed, imprt_file.parentElement);
            };
            reader.readAsText(file);
        }
    };
    imprt_file.onchange = function () {
        if (imprt_file.files?.[0]) importer.readfile?.(imprt_file.files[0]);
    };
    imprt_file.ondragover = function (e: DragEvent) {
        e.preventDefault();
    };
    imprt_file.ondragenter = function (e: DragEvent) {
        e.preventDefault();
        if (e.dataTransfer?.types.includes("Files") && imprt_file.parentElement)
            imprt_file.parentElement.style.boxShadow = "0 2px 4px green";
    };
    imprt_file.ondragleave = function () {
        if (imprt_file.parentElement) imprt_file.parentElement.style.boxShadow = "";
    };
    imprt_file.ondrop = function (e: DragEvent) {
        if (imprt_file.parentElement) imprt_file.parentElement.style.boxShadow = "";
        if (e.dataTransfer?.files.length) importer.readfile?.(e.dataTransfer.files[0]);
        e.preventDefault();
    };
    const clearBtn = $("imprt_clear");
    if (clearBtn) {
        clearBtn.onclick = function () {
            textArea.value = "";
            textArea.focus();
        };
    }
    const textBtn = $("imprt_text");
    if (textBtn) {
        textBtn.onclick = async function () {
            let val: unknown = textArea.value.trim();
            if (!val) {
                textArea.focus();
                return;
            }
            try {
                let raw = val as string;
                if (/^https?:\/\/.+/i.test(raw)) {
                    textArea.disabled = true;
                    raw = raw.replace(/(https:\/\/pastebin\.com\/)([a-zA-Z0-9]+)$/i, "$1raw/$2");
                    const resp = await fetch(raw);
                    if (!resp.ok) {
                        throw new Error(`HTTP error! ${resp.status} ${resp.statusText}`);
                    }
                    textArea.value = await resp.text();
                    textArea.disabled = false;
                    textArea.setSelectionRange(0, 0);
                    textArea.focus();
                    return;
                } else {
                    val = JSON.parse(raw);
                }
            } catch (ex: unknown) {
                const msg = ex instanceof Error ? ex.message : _("INVALIDFORMAT");
                alert(msg || _("INVALIDFORMAT"));
                color_trans(textBtn, "red");
                textArea.disabled = false;
                return;
            }
            importer.ondata?.(val, textBtn);
        };
    }
    document.addEventListener("mousedown", function (e: MouseEvent) {
        const target = e.target as HTMLElement | null;
        if (!target?.closest("#importer, [data-action]")) importer.visible?.(false);
    });
    document.addEventListener("keydown", function (e: KeyboardEvent) {
        if (e.key === "Escape") {
            importer.visible?.(false);
        }
    });
    textArea.onkeydown = function (e: KeyboardEvent) {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            $("imprt_text")?.click();
        } else if (e.code === "KeyR" && e.altKey) {
            e.preventDefault();
            const chk = $("impr_chk_overwrite") as HTMLInputElement | null;
            if (chk) chk.checked = !chk.checked;
        } else if (e.code === "KeyC" && e.altKey) {
            e.preventDefault();
            const chk = $("impr_chk_clear") as HTMLInputElement | null;
            if (chk) chk.checked = !chk.checked;
        }
    };
    importer.visible(true);
};

const fill_output = function (e: Event | HTMLInputElement) {
    const input = ("target" in e && e.target ? e.target : e) as HTMLInputElement;
    const op = input.previousElementSibling as HTMLElement | null;
    if (!op) return;
    op.textContent = op.dataset["as_percent"]
        ? String(parseInt(String(Number(input.value) * 100), 10))
        : input.value;
};

const color_text_input = function (event: Event | HTMLInputElement) {
    const input = (event instanceof Event ? event.currentTarget : event) as HTMLInputElement;
    const hex = /^#([\da-f]{3}){1,2}$/i.test(input.value) ? input.value : "#ffffff";
    const colorEl = input.previousElementSibling as HTMLInputElement | null;
    if (colorEl) {
        colorEl.value =
            hex.length === 4 ? "#" + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3] : hex;
    }
};

const color_change = function (this: HTMLInputElement) {
    const next = this.nextElementSibling as HTMLInputElement | null;
    if (!next) return;
    next.value = this.value;
    onValueChange({ target: next } as unknown as Event);
};

const setDefault = function (query: string | Element) {
    if (!query) return;
    const nodes = typeof query === "string" ? document.querySelectorAll(query) : [query];
    nodes.forEach(function (node) {
        const el = node as HTMLElement & {
            type?: string;
            checked?: boolean;
            defaultChecked?: boolean;
            value?: string;
            defaultValue?: string;
            length?: number;
            selectedIndex?: number;
            [index: number]: HTMLOptionElement;
        };
        if (el.type === "checkbox") el.checked = el.defaultChecked;
        else if (el.type && /^SELECT/i.test(el.type))
            for (let optIdx = el.length ?? 0; optIdx--;) {
                if (el[optIdx].hasAttribute("selected")) {
                    el.selectedIndex = optIdx;
                    break;
                }
            }
        else {
            el.value = el.defaultValue;
            if (el.type === "range") fill_output(el as unknown as HTMLInputElement);
        }
    });
};

const load = function () {
    const fields = document.querySelectorAll<
        TrackedFieldElement & HTMLInputElement & HTMLTextAreaElement
    >("input[name*=_], select[name*=_], textarea[name*=_]");
    let fieldIdx = fields.length;
    const prefs: Record<string, Record<string, unknown> & GrantRecord[]> = {};
    const cfgRecord = cfg as unknown as Record<string, string | undefined>;
    while (fieldIdx--) {
        const fld = fields[fieldIdx];
        if (fld.disabled || fld.readOnly) continue;
        const pref = fld.name.split("_");
        if (!prefs[pref[0]])
            try {
                prefs[pref[0]] = JSON.parse(cfgRecord[pref[0]] || "{}");
            } catch {
                prefs[pref[0]] = cfgRecord[pref[0]] as unknown as Record<string, unknown> &
                    GrantRecord[];
            }
        if (pref[0] === "tls" && pref[1] === "sendToHosts") {
            const hosts = prefs.tls?.[pref[1]];
            if (Array.isArray(hosts)) {
                const shosts: string[] = [];
                for (const tls of hosts as string[][]) {
                    shosts.push(tls.join("|"));
                }
                fld.rows = shosts.length || 1;
                fld.value = fld.defValue = shosts.join("\n");
            }
        } else if (pref[0] === "grants" || pref[0] === "grantUrls") {
            const shosts = (prefs[pref[0]] || []).map((grant: GrantRecord) => {
                return grant.op === ";"
                    ? ";" + grant.txt
                    : grant.op + (grant.rules || grant.opts || "") + ":" + grant.url;
            });
            fld.value = fld.defValue = shosts.join("\n");
        } else if (prefs[pref[0]] && prefs[pref[0]][pref[1]] !== void 0) {
            let fld_type = fld.getAttribute("type") || "text";
            if (fld.type !== fld_type) fld_type = fld.type;
            if (fld_type === "checkbox") fld.checked = fld.defChecked = !!prefs[pref[0]][pref[1]];
            else {
                fld.value = fld.defValue = String(prefs[pref[0]][pref[1]]);
                if (fld_type === "range") {
                    let prevEl = fld.previousElementSibling as HTMLElement | null;
                    if (prevEl && prevEl.nodeName === "OUTPUT") fill_output(fld);
                    prevEl = prevEl?.previousElementSibling as HTMLElement | null;
                    if (prevEl && prevEl.getAttribute("type") === "color") {
                        prevEl.style.opacity = fld.value;
                    }
                    fld.addEventListener("input", fill_output, false);
                    fld.addEventListener("wheel", function (e: WheelEvent) {
                        const target = e.target as HTMLInputElement;
                        const step = parseFloat(target.step) || 1;
                        if (e.deltaY < 0) {
                            target.valueAsNumber += step;
                        } else {
                            target.valueAsNumber -= step;
                        }
                        target.dispatchEvent(new Event("input", { bubbles: true }));
                        fill_output(e);
                        e.preventDefault();
                        e.stopPropagation();
                    });
                } else if (
                    fld_type === "text" &&
                    fld.previousElementSibling &&
                    fld.previousElementSibling.getAttribute("type") === "color"
                ) {
                    fld.addEventListener("input", color_text_input, false);
                    color_text_input(fld);
                    fld.previousElementSibling.addEventListener("change", color_change, false);
                }
            }
        }
    }
};

const save = async function () {
    const fields = document.querySelectorAll<HTMLInputElement & HTMLTextAreaElement>(
        "input[name*=_], select[name*=_], textarea[name*=_]"
    );
    const prefs: Record<string, unknown> = {};
    const rgxNewLine = /[\r\n]+/;
    const rgxGrant = /^(?:(;.+)|([!~]{1,2}):(.+))/;
    if (SieveUI.loaded) {
        const preparedSieve = SieveUI.prepareRules();
        if (!preparedSieve) return false;
        prefs.sieve = JSON.stringify(preparedSieve);
    }
    for (let fieldIdx = 0; fieldIdx < fields.length; ++fieldIdx) {
        const fld = fields[fieldIdx];
        if (fld.readOnly) continue;
        const pref = fld.name.split("_");
        if (!prefs[pref[0]]) prefs[pref[0]] = {};
        if (pref[0] === "tls" && pref[1] === "sendToHosts") {
            const shosts = fld.value.trim().split(rgxNewLine);
            const tlsObj = prefs.tls as Record<string, unknown>;
            const list: string[][] = [];
            tlsObj[pref[1]] = list;
            for (let shidx = 0; shidx < shosts.length; ++shidx) {
                const host = shosts[shidx].split("|");
                if (host.length === 2) list.push(host);
            }
        } else if (pref[0] === "grants" || pref[0] === "grantUrls") {
            const parsed: GrantRecord[] = [];
            prefs[pref[0]] = parsed;
            if (fld.value === "") continue;
            const grnts = fld.value.trim().split(rgxNewLine);
            if (!grnts.length) continue;
            for (let shidx = 0; shidx < grnts.length; ++shidx) {
                const grant = rgxGrant.exec(grnts[shidx].trim());
                if (grant) {
                    let entry: GrantRecord;
                    if (grant[1]) {
                        const txt = grant[1].trim();
                        entry = { op: ";", txt: txt.substr(1) };
                    } else {
                        if (grant[2].length === 2) {
                            // check if regex is valid, let it throw
                            new RegExp(grant[3].trim(), "i");
                        }
                        entry = { op: grant[2], url: grant[3].trim() };
                    }
                    parsed.push(entry);
                }
            }
            fld.value = parsed
                .map(function (el) {
                    return el.op === ";"
                        ? ";" + el.txt
                        : el.op + (el.rules || el.opts || "") + ":" + el.url;
                })
                .join("\n");
        } else if (prefs[pref[0]]) {
            const bucket = prefs[pref[0]] as Record<string, unknown>;
            const fldType = fld.getAttribute("type");
            if (fldType === "checkbox") bucket[pref[1]] = fld.checked;
            else if (
                fldType === "range" ||
                fldType === "number" ||
                fld.classList.contains("number")
            ) {
                const num = parseNumericField(fld);
                bucket[pref[1]] = num;
                fld.value = String(num);
            } else bucket[pref[1]] = fld.value;
        }
    }
    prefs.keybindings = ShortcutEditor.getOverrides();

    const saveRes = await chrome.runtime.sendMessage({ cmd: "savePrefs", prefs: prefs });
    if (saveRes?.error) {
        throw new Error(saveRes.error);
    }
    await readCfg();
    if (SieveUI.loaded && typeof prefs.sieve === "string") {
        SieveUI.sieve = JSON.parse(prefs.sieve);
        document
            .querySelectorAll<HTMLElement & { rule?: string }>("#sieve_container > div")
            .forEach((ruleNode) => {
                const nameEl = ruleNode.querySelector(':scope > [data-action="rule"]');
                const currentName = (nameEl?.textContent || "").trim();
                if (currentName) ruleNode.rule = currentName;
                delete ruleNode.dataset.newRule;
                delete ruleNode.dataset.origRule;
            });
    }
    ShortcutEditor.load(cfg.keybindings);
    applyCustomCssOptions();
    updateSavedValues();
    if (($("options_search") as HTMLInputElement | null)?.value.trim()) optionsPageSearch();
    return true;
};

export const download = function (data: string, filename?: string, exportAsText?: boolean) {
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

const prefs = function (
    data: unknown,
    options?: { clear?: boolean; overwrite?: boolean } | number,
    ev?: MouseEvent
) {
    // LEGACY-KEYS: `keys` is still exported, so older versions can import the file
    const pref_keys = ["hz", "keybindings", "keys", "tls", "grants", "grantUrls"];
    if (data && typeof data === "object" && !Array.isArray(data)) {
        if (JSON.stringify(data) === "{}") return false;
        const opts = typeof options === "object" && options ? options : {};
        (async () => {
            if (opts.clear) {
                await chrome.runtime.sendMessage({ cmd: "cfg_del", keys: Object.keys(data) });
            }
            await chrome.runtime.sendMessage({ cmd: "savePrefs", prefs: data });
            location.reload();
        })();
        return;
    }
    const exported: Record<string, unknown> = {};
    const cfgRec = cfg as unknown as Record<string, unknown>;
    for (const key of pref_keys) if (key in cfgRec) exported[key] = cfgRec[key];
    download(JSON.stringify(exported, null, 2), app.name + "-conf.json", Boolean(ev?.ctrlKey));
};

function hasUnsavedChanges() {
    return Object.keys(input_changes).length > 0;
}

export function syncSaveAlert() {
    $("save_button")?.classList.toggle("alert", hasUnsavedChanges());
}

function getFieldValue(el: TrackedFieldElement): string {
    if (el.classList.contains("ace_text-input")) {
        return (el.parentElement as TrackedFieldElement | null)?.env?.editor?.getValue() ?? "";
    }
    return String(el.value ?? "");
}

export function onValueChange(event: Event) {
    if (event.stopPropagation) event.stopPropagation();
    const target = event.target as TrackedFieldElement | null;
    if (!target || target.id === "sieve_search" || target.id === "options_search") return;
    if (target.closest?.("#shortcut_editor")) return;
    const ruleNode = target.closest?.("#sieve_container > div") as HTMLElement | null;
    if (ruleNode) {
        SieveUI.syncRuleDirty(ruleNode);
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

function applyCustomCssOptions() {
    const css = String(cfg?.hz?.customCssOptions || "");
    if (css) {
        localStorage.setItem("customCssOptions", css);
    } else {
        localStorage.removeItem("customCssOptions");
    }

    let styleEl = document.getElementById("customCssOptions_style");
    if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "customCssOptions_style";
        document.documentElement.appendChild(styleEl);
    }
    styleEl.textContent = css;
}

function updateSavedValues() {
    for (const key of Object.keys(input_changes)) delete input_changes[key];
    const elements = document.querySelectorAll<TrackedFieldElement>("input, textarea, select");
    for (const el of elements) {
        if (el.matches('input[type="checkbox"]')) {
            el.defChecked = !!el.checked;
        } else {
            el.defValue = getFieldValue(el);
        }
    }
    if (typeof SieveUI !== "undefined" && SieveUI.loaded) {
        document.querySelectorAll<HTMLElement>("#sieve_container > div").forEach((ruleNode) => {
            delete ruleNode.dataset.newRule;
        });
    }
    syncSaveAlert();
}

function optionsPageSearch() {
    const input = $("options_search") as HTMLInputElement | null;
    if (!input) return;
    const str = input.value;
    if (!str.trim()) {
        clearOptionsSearch();
        return;
    }
    try {
        const regex = new RegExp(str.trim() || ".", "i");
        input.style.color = "";
        const clearBtn = $("clear_options_search");
        if (clearBtn) clearBtn.style.visibility = "visible";
        const settingsSec = $("settings_sec");
        const toolsSec = $("tools_sec");
        const grantsSec = $("grants_sec");
        const sieveSec = $("sieve_sec");
        const infoSec = $("info_sec");
        if (settingsSec) settingsSec.style.display = "";
        if (toolsSec) toolsSec.style.display = "";
        if (grantsSec) grantsSec.style.display = "";
        if (sieveSec) sieveSec.style.display = "none";
        if (infoSec) infoSec.style.display = "none";
        $("nav_menu")
            ?.querySelectorAll("a.active")
            .forEach((a) => a.classList.remove("active"));

        const rows = document.querySelectorAll(
            "#settings_sec .prow, #tools_sec .prow, #grants_sec .prow, .sub_shortcuts li, .shortcut-row"
        );
        for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
            const row = rows[rowIdx];
            const text =
                (row.textContent || "") +
                " " +
                [...row.querySelectorAll<HTMLInputElement>("input, textarea, select")]
                    .map((inp) =>
                        [
                            inp.placeholder,
                            inp.title,
                            (inp.type !== "checkbox" && inp.type !== "radio" && inp.value) || ""
                        ]
                            .filter(Boolean)
                            .join(" ")
                    )
                    .join(" ");
            const matched = regex.test(text);
            row.classList[matched ? "remove" : "add"]("hidden");
        }
        document
            .querySelectorAll(".shortcut-group")
            .forEach((group) =>
                group.classList.toggle("hidden", !group.querySelector(".shortcut-row:not(.hidden)"))
            );
    } catch {
        input.style.color = "red";
    }
}

function clearOptionsSearch() {
    const input = $("options_search") as SearchInputElement | null;
    const clearBtn = $("clear_options_search");
    if (clearBtn) clearBtn.style.visibility = "hidden";
    if (!input) return;

    const hiddenRows = document.querySelectorAll(
        "#settings_sec .prow.hidden, #tools_sec .prow.hidden, #grants_sec .prow.hidden, .sub_shortcuts li.hidden, .shortcut-row.hidden, .shortcut-group.hidden"
    );
    const wasSearching = !!input.value || !!hiddenRows.length;
    input.value = "";
    input.style.color = "";
    clearTimeout(input.timer);

    if (!wasSearching) return;

    hiddenRows.forEach((row) => row.classList.remove("hidden"));
    const hash = (location.hash.slice(1) || "settings").split("?")[0].split("/")[0];

    ["settings", "tools", "sieve", "grants", "info"].forEach((sec) => {
        const el = $(sec + "_sec");
        if (el) el.style.display = sec === hash ? "" : "none";
    });

    const nav = $("nav_menu");
    nav?.querySelectorAll("a").forEach((a) => a.classList.remove("active"));
    nav?.querySelector("a[href='#" + hash + "']")?.classList.add("active");
}

window.onhashchange = function () {
    clearOptionsSearch();
    let args: string[] = [];
    const menu = $("nav_menu") as NavMenuElement | null;
    const oldHash = (menu && menu.active && menu.active.hash.slice(1)) || "settings";
    const hashLocation = location.hash.slice(1) || "settings";
    const hashParts = hashLocation.split("?");
    const hashParams = new URLSearchParams(hashParts[1] || "");
    let hash = hashParts[0];
    if (hash.indexOf("/") > -1) {
        args = hash.split("/");
        hash = args.shift() || "settings";
    }
    const section = ($(hash + "_sec") || $("settings_sec")) as LngNode | null;
    if (section && !section.lng_loaded) {
        section.lng_loaded = true;
        if (hash === "sieve") {
            chrome.runtime.sendMessage({ cmd: "cfg_get", keys: ["sieve"] }).then((d) => {
                const payload = d.data || d;
                cfg.sieve = payload.cfg.sieve;
                SieveUI.load();
                $("sieve_search")?.focus();
                const filter = hashParams.get("filter");
                if (filter) SieveUI.openSiteRule(filter, hashParams.get("expand") === "1");
            });
        } else if (hash === "grants") {
            const actionBtns = section.querySelector(".action_buttons") as HTMLElement | null;
            if (actionBtns) {
                actionBtns.onclick = function (e: MouseEvent) {
                    const target = e.target as HTMLElement | null;
                    if (target?.dataset.action === "show-details") {
                        const help = $("grants_help");
                        if (help)
                            help.style.display = help.style.display === "block" ? "none" : "block";
                    }
                };
            }
        } else if (hash === "info") {
            /* section.querySelector(".action_buttons").onclick = function (e) {
                switch (e.target.dataset.action) {
                    case "prefs-import":
                        ImprtHandler(_("SC_PREFS"), prefs, { overwrite: 1 });
                        break;
                    case "prefs-export":
                        prefs(0, 0, e);
                        break;
                }
            }; */
            if (args[0]) {
                const el = $(args[0] === "0" ? "app_installed" : "app_updated");
                if (el) el.style.display = "block";
            }
            // section.querySelector("h3:not([data-lng])").textContent = " v" + app.version;
            chrome.runtime.sendMessage({ cmd: "getLocaleList" }).then((response: string) => {
                const locales: Array<Record<string, unknown>> = [];
                const locales_json = JSON.parse(response) as Record<string, LocaleInfo>;
                for (const alpha2 in locales_json) {
                    if (alpha2 === "_") continue;
                    const info = locales_json[alpha2];
                    const td2: { tag: string; nodes?: unknown[]; text?: string } = { tag: "td" };
                    locales.push({
                        tag: "tr",
                        nodes: [
                            {
                                tag: "td",
                                attrs: info["%"] ? { title: info["%"] + "%" } : null,
                                text: alpha2 + ", " + info.name
                            },
                            td2
                        ]
                    });
                    if (info.translators) {
                        const nodes: unknown[] = [];
                        td2.nodes = nodes;
                        info.translators.forEach((el, idx) => {
                            const label =
                                (el.name || el.fullname || "") +
                                    (el.fullname && el.name ? " (" + el.fullname + ")" : "") ||
                                el.email ||
                                el.web ||
                                "";
                            if (idx) nodes.push(", ");
                            nodes.push(
                                el.email || el.web
                                    ? {
                                          tag: "a",
                                          attrs: { href: el.email ? "mailto:" + el.email : el.web },
                                          text: label
                                      }
                                    : label
                            );
                        });
                    } else td2.text = "anonymous";
                }
                buildNodes(
                    $("locales_table"),
                    locales as unknown as Parameters<typeof buildNodes>[1]
                );
            });
        }
    } else if (hash === "sieve" && SieveUI.loaded) {
        $("sieve_search")?.focus();
        const filter = hashParams.get("filter");
        if (filter) SieveUI.openSiteRule(filter, hashParams.get("expand") === "1");
    }
    const oldSec = oldHash !== hash ? $(oldHash + "_sec") : null;
    if (oldSec) oldSec.style.display = "none";
    if (section) {
        section.style.display = "";
    }
    if (menu) {
        if (menu.active) menu.active.classList.remove("active");
        if ((menu.active = menu.querySelector('a[href="#' + hash + '"]')))
            menu.active.classList.add("active");
    }
    if ($(hash + "_sec")) {
        chrome.storage.local.set({ active_options_page: hash });
    }
};

window.addEventListener(
    "load",
    async function () {
        const manifest = chrome.runtime.getManifest();
        app.name = manifest.name;
        app.version = manifest.version;

        document.title = `:: ${app.name} ::`;
        const ver = $("app_version");
        if (ver) ver.textContent = app.name + " v" + app.version;

        const menu = $("nav_menu") as NavMenuElement | null;
        processLNG(document.querySelectorAll("body"));
        const rangeAndTextareas = document.querySelectorAll<HTMLInputElement & HTMLTextAreaElement>(
            'input[type="color"] + output + input[type="range"], textarea[name="tls_sendToHosts"]'
        );
        if (rangeAndTextareas.length) {
            const range_onchange = function (this: HTMLInputElement) {
                const first = this.parentElement?.firstElementChild as HTMLElement | null;
                if (first) first.style.opacity = this.value;
            };
            rangeAndTextareas.forEach(function (el) {
                if (el.nodeName === "TEXTAREA")
                    el.oninput = function () {
                        const ta = el as HTMLTextAreaElement;
                        ta.rows = Math.min((ta.value.match(/(?:\n|\r\n?)/g) || []).length + 1, 10);
                    };
                else el.addEventListener("change", range_onchange);
            });
        }
        if (menu) {
            menu.onclick = function (e: MouseEvent) {
                const target = e.target as HTMLAnchorElement | null;
                if (target?.hash) {
                    e.preventDefault();
                    clearOptionsSearch();
                    location.hash = target.hash;
                }
            };
        }

        const optSearch = $("options_search") as SearchInputElement | null;
        if (optSearch) {
            optSearch.onkeydown = function (e: KeyboardEvent) {
                if (e.code === "Escape") {
                    if (optSearch.value) {
                        clearOptionsSearch();
                    } else {
                        optSearch.blur();
                    }
                } else if (e.code === "Enter") {
                    clearTimeout(optSearch.timer);
                    optionsPageSearch();
                }
            };
            optSearch.oninput = function () {
                clearTimeout(optSearch.timer);
                const clearBtn = $("clear_options_search");
                if (clearBtn) clearBtn.style.visibility = optSearch.value ? "visible" : "hidden";
                if (!optSearch.value.trim()) {
                    clearOptionsSearch();
                } else {
                    optSearch.timer = setTimeout(optionsPageSearch, 200);
                }
            };
        }
        $("clear_options_search")?.addEventListener("click", function () {
            clearOptionsSearch();
            $("options_search")?.focus();
        });

        document.forms[0].addEventListener(
            "contextmenu",
            function (event: MouseEvent) {
                event.stopPropagation();
                let target = event.target as (HTMLElement & { name?: string }) | null;
                if (target?.classList.contains("checkbox"))
                    target = target.previousElementSibling as
                        | (HTMLElement & { name?: string })
                        | null;
                if (!target?.name || target.name.indexOf("_") === -1) return;
                if (event.ctrlKey) {
                    event.preventDefault();
                    setDefault(target);
                    onValueChange({ target } as unknown as Event);
                } else if (event.shiftKey && target.name.indexOf("_") > -1) {
                    event.preventDefault();
                    const parts = target.name.split("_");
                    const cfgRec = cfg as unknown as Record<string, string>;
                    const parsed = JSON.parse(cfgRec[parts[0]]) as Record<string, unknown>;
                    const out: Record<string, unknown> = {};
                    if (parts[1]) {
                        out[parts[0]] = { [parts[1]]: parsed[parts[1]] };
                    } else out[parts[0]] = parsed;
                    alert(JSON.stringify(out));
                }
            },
            false
        );
        document.forms[0].addEventListener("input", onValueChange);
        document.forms[0].addEventListener("change", onValueChange);
        const reset_button = $("reset_button") as ResetButtonElement;
        reset_button.reset = function () {
            delete reset_button.pending;
            reset_button.style.color = "#000";
        };
        reset_button.addEventListener(
            "click",
            function (e: MouseEvent) {
                if (reset_button.pending) {
                    let color: string;
                    if (e.ctrlKey) {
                        e.preventDefault();
                        const selectors = ["", "input,", "select,", "textarea"];
                        const sectionHash = (location.hash || "#settings").split(/[?/]/)[0];
                        setDefault(selectors.join(sectionHash + "_sec "));
                        color = "lime";
                    } else color = "green";
                    clearTimeout(reset_button.pending);
                    reset_button.pending = setTimeout(reset_button.reset!, 2e3);
                    reset_button.style.color = color;
                    const nextEl = reset_button.nextElementSibling as HTMLElement | null;
                    if (nextEl) nextEl.style.color = "#e03c00";
                    input_changes["form_reset"] = true;
                    syncSaveAlert();
                    setTimeout(function () {
                        document
                            .querySelectorAll<HTMLInputElement>('output + input[type="range"]')
                            .forEach(fill_output);
                    }, 15);
                    return;
                }
                reset_button.style.color = "orange";
                reset_button.pending = setTimeout(reset_button.reset!, 2e3);
                e.preventDefault();
            },
            false
        );
        $("save_button")?.addEventListener(
            "click",
            async function (e: MouseEvent) {
                e.preventDefault();
                try {
                    if ((await save()) === false) return;
                } catch (error: unknown) {
                    const msg = error instanceof Error ? error.message : String(error);
                    alert(msg);
                    return;
                }
                color_trans(e.currentTarget as HTMLElement, "green");
                (e.target as HTMLElement | null)?.classList.remove("alert");
                chrome.runtime.sendMessage({ cmd: "deinit_tabs" });
            },
            false
        );
        const menu_button = $("menu_button");
        const menu_dropdown = $("menu_dropdown");
        menu_button?.addEventListener("click", function (e: MouseEvent) {
            e.stopPropagation();
            menu_dropdown?.classList.toggle("open");
        });
        document.addEventListener("click", function (e: MouseEvent) {
            const target = e.target as HTMLElement | null;
            if (!target?.closest("#menu_wrap")) {
                menu_dropdown?.classList.remove("open");
            }
        });
        menu_dropdown?.addEventListener("click", async function (e: MouseEvent) {
            const target = e.target as HTMLElement | null;
            const btn = target?.closest("button[data-action]") as HTMLElement | null;
            if (!btn) return;
            const action = btn.dataset.action;
            menu_dropdown.classList.remove("open");
            switch (action) {
                case "prefs-import":
                    ImprtHandler(_("SC_PREFS"), prefs, { overwrite: 1 });
                    break;
                case "prefs-export":
                    prefs(0, 0, e);
                    break;
                case "prefs-reset":
                    if (!window.confirm(_("RESET_CONFIRM"))) {
                        return;
                    }
                    await chrome.storage.local.clear();
                    await chrome.storage.local.set({ open_settings: true });
                    chrome.runtime.reload();
                    break;
            }
        });

        document
            .querySelectorAll(".expand")
            .forEach((el) =>
                el.addEventListener("click", (e) =>
                    (e.target as HTMLElement | null)?.classList.add("expanded")
                )
            );
        document.body.querySelectorAll<HTMLElement>(".action_buttons").forEach(function (el) {
            el.onmousedown = function (e: MouseEvent) {
                e.preventDefault();
            };
        });

        await readCfg();
        load();
        const shortcutEditorEl = $("shortcut_editor");
        if (shortcutEditorEl) ShortcutEditor.init(shortcutEditorEl);
        ShortcutEditor.load(cfg.keybindings);
        updateSavedValues();
        $("hz_singleArrowTimeJumpInAlbum")?.addEventListener("change", ShortcutEditor.render);
        document
            .querySelector('[name="hz_actTrigger"]')
            ?.addEventListener("change", ShortcutEditor.render);
        applyCustomCssOptions();

        const { active_options_page } = await chrome.storage.local.get("active_options_page");
        if (
            !location.hash.slice(1) &&
            typeof active_options_page === "string" &&
            $(active_options_page + "_sec")
        ) {
            location.hash = active_options_page;
        }

        window.onhashchange?.(new HashChangeEvent("hashchange"));
        /* var advanced_prefs = $("tls_advanced");
        advanced_prefs.onchange = function () {
            document.body.classList[this.checked ? "add" : "remove"]("advanced");
        };
        advanced_prefs.onchange(); */
        document.body.style.display = "";

        /* $('hz_hoverCss').addEventListener('blur', () => $('hz_hoverCss_style').textContent = '');
        $('hz_hoverCss').addEventListener('focus', updateHoverStyle);
        $('hz_hoverCss').addEventListener('keyup', updateHoverStyle);
        function updateHoverStyle() {
            $('hz_hoverCss_style').textContent =
                `.hz_hoverCss:after {
                    content: "";
                    z-index: 2147483646;
                    position: absolute;
                    pointer-events: none;
                    box-sizing: content-box;
                    border-radius: 2px;
                    width: 100%;
                    height: 100%;
                    top: 0;
                    left: 0;
                    padding: 0;
                    margin: 0;
                    ${this.value}
                }`;
        }; */

        $("allow_scripts_message")?.addEventListener("click", function (event) {
            event.preventDefault();
            switch (this.dataset.type) {
                case "scripts":
                    chrome.tabs.create({
                        url:
                            "chrome://extensions/?id=" +
                            chrome.runtime.id +
                            "#:~:text=Allow%20user%20scripts"
                    });
                    break;
                case "firefox":
                    chrome.permissions.request({ permissions: ["userScripts"] });
                    break;
                case "devmode":
                default:
                    chrome.tabs.create({ url: "chrome://extensions/#:~:text=Developer%20mode" });
                    break;
            }
        });

        setTimeout(checkUserScripts, 500);

        // save screen to use later to position popups
        const { availLeft, availTop, availWidth, availHeight } = window.screen as Screen & {
            availLeft?: number;
            availTop?: number;
        };
        chrome.storage.local.set({ screen: { availLeft, availTop, availWidth, availHeight } });
    },
    false
);

document.addEventListener(
    "keydown",
    function (e) {
        if (e.code === "KeyS" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            $("save_button")?.click();
        }
    },
    true
);

window.addEventListener("beforeunload", function (e) {
    if (hasUnsavedChanges()) {
        e.preventDefault();
        e.returnValue = "";
    }
});

async function checkUserScripts() {
    try {
        const scripts = await chrome.userScripts.getScripts();
        if (scripts?.length > 0) {
            const msg = $("allow_scripts_message");
            if (msg) {
                msg.innerHTML = _("APP_READY").replace('"Imagus"', String(app.name ?? ""));
                msg.style.backgroundColor = "#dcfad7";
            }
            return;
        } else {
            chrome.runtime.sendMessage({ cmd: "loadScripts" });
            showErrorMsg();
        }
    } catch (error: unknown) {
        showErrorMsg(error);
    }

    setTimeout(checkUserScripts, 2000);
}

function showErrorMsg(error?: unknown) {
    const msg = $("allow_scripts_message");
    if (!msg) return;
    const message = error instanceof Error ? error.message : String(error ?? "");
    if (platform === "firefox") {
        msg.dataset.type = "firefox";
        msg.innerHTML = _("ALLOW_USER_SCRIPTS_FF");
    } else if (message.includes("API is only available for users in developer mode")) {
        msg.dataset.type = "devmode";
        msg.innerHTML = _("ALLOW_DEV_MODE");
    } else {
        msg.dataset.type = "scripts";
        msg.innerHTML = _("ALLOW_USER_SCRIPTS");
    }
    msg.style.display = "block";
}
