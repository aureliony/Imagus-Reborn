"use strict";

import "ace-builds/src-noconflict/ace";
import "ace-builds/src-noconflict/ext-language_tools";
import "ace-builds/src-noconflict/ext-inline_autocomplete";
import "ace-builds/src-noconflict/ext-searchbox";
import "ace-builds/src-noconflict/ext-prompt";
import "ace-builds/src-noconflict/ext-settings_menu";
import "ace-builds/src-noconflict/mode-javascript";
import "ace-builds/src-noconflict/theme-chrome";
import "ace-builds/src-noconflict/keybinding-vscode";
import "./ace-mode-regex.js";
import beautify from "js-beautify";
import { app, cfg, buildNodes, Port, readCfg } from "../common/app.ts";
import {
    input_changes,
    $,
    _,
    color_trans,
    ImprtHandler,
    download,
    onValueChange,
    syncSaveAlert
} from "./options.ts";
import { hasRuleFlag, setRuleFlagBit } from "./sieve_flags.ts";

interface AceEditorLike {
    getValue(): string;
    setValue(val: string, cursorPos?: number): void;
    resize(): void;
    focus(): void;
    destroy(): void;
    gotoLine(row: number, col: number): void;
    on(event: string, cb: () => void): void;
    setKeyboardHandler(handler: string): void;
    selection: { getCursor(): { row: number; column: number } };
    session: {
        setOptions(opts: Record<string, unknown>): void;
        getScreenLength(): number;
    };
    renderer: {
        lineHeight?: number;
        setScrollMargin(t: number, b: number, l: number, r: number): void;
    };
}

interface AceStatic {
    edit(el: Element, options: Record<string, unknown>): AceEditorLike;
}

declare const ace: AceStatic;

interface SieveRule {
    link?: string;
    url?: string;
    res?: string;
    img?: string;
    to?: string;
    note?: string;
    useimg?: number;
    dc?: number;
    loop?: number;
    ci?: number;
    off?: number;
    [key: string]: unknown;
}

interface SieveRuleElement extends HTMLElement {
    rule?: string;
}

interface AcePreElement extends HTMLElement {
    env?: { editor?: AceEditorLike };
    checked?: boolean;
    value?: string;
}

interface SearchFieldElement extends HTMLInputElement {
    timer?: ReturnType<typeof setTimeout>;
}

interface SaveButtonClone extends HTMLElement {
    saveStateObserver?: MutationObserver;
}

interface SieveUIType {
    loaded: boolean;
    lastClicked: number | null;
    lastXY: number[];
    cntr: number;
    sieve: Record<string, SieveRule>;
    regexTestStrings: Record<string, string>;
    search_f: SearchFieldElement;
    info_container: HTMLElement;
    init(): void;
    load(
        local_sieve?: Record<string, SieveRule>,
        options?: { clear?: boolean; overwrite?: boolean }
    ): void;
    prepareRules(ignore_dupes?: boolean): Record<string, SieveRule> | null;
    countRules(msg?: string): void;
    genData(container: SieveRuleElement, data?: SieveRule): void;
    genEntry(name?: string, data?: SieveRule, open?: boolean): SieveRuleElement;
    clearRuleDirty(ruleNode: SieveRuleElement | null | undefined): void;
    syncRuleDirty(ruleNode: SieveRuleElement | null | undefined): void;
    add(): void;
    select(type: "add" | "remove", i?: number, until?: number): void;
    click(e: MouseEvent): void;
    toggleFullscreen(ruleNode: SieveRuleElement | null, expanded?: boolean): void;
    fitFullscreenEditors(ruleNode: SieveRuleElement | null): void;
    setupResizeHandle(pre: AcePreElement, editor: AceEditorLike): void;
    setupRegexTest(pre: AcePreElement, editor: AceEditorLike): void;
    openRegexTest(pre: AcePreElement, editor: AceEditorLike): void;
    fitEditor(pre: AcePreElement, editor: AceEditorLike, maximum?: number): void;
    move(e: MouseEvent): void;
    export(
        e?: Event | Record<string, unknown>,
        rules?: ArrayLike<SieveRuleElement> | null,
        copy?: boolean
    ): void;
    disable(rules?: ArrayLike<SieveRuleElement>): void;
    remove(rules?: ArrayLike<SieveRuleElement>): void;
    rightClick(e: MouseEvent): void;
    renameRule(ruleNode: SieveRuleElement): void;
    formatEditor(pre: AcePreElement | null): void;
    flashAction(ruleNode: Element | null | undefined, action: string): void;
    openSiteRule(domain: string, expand?: boolean): void;
    updateFilterUrl(filter: string): void;
    search(): void;
    update(local?: boolean): Promise<void>;
    checkUpdate(): Promise<void>;
}

const js_beautify =
    (
        beautify as unknown as {
            js?: (code: string, opts?: Record<string, unknown>) => string;
        } & ((code: string, opts?: Record<string, unknown>) => string)
    ).js ?? (beautify as unknown as (code: string, opts?: Record<string, unknown>) => string);

export let sieve_sec: HTMLElement;
export let sieve_container: HTMLElement;
export const SieveUI: SieveUIType = {
    loaded: false,
    lastClicked: null,
    lastXY: [],
    cntr: 0,
    sieve: {},
    regexTestStrings: {},
    search_f: null as unknown as SearchFieldElement,
    info_container: null as unknown as HTMLElement,
    init: function () {
        this.loaded = true;
        this.search_f = document.getElementById("sieve_search") as SearchFieldElement;
        this.info_container = sieve_sec.querySelector(".container_info") as HTMLElement;
        this.countRules();
        this.checkUpdate();
        this.search_f.oninput = function () {
            SieveUI.updateFilterUrl(SieveUI.search_f.value);
        };
        this.search_f.onkeydown = function (e: KeyboardEvent) {
            if ((e.altKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                return;
            }
            clearTimeout(SieveUI.search_f.timer);
            if (e.keyCode === 27) {
                SieveUI.search_f.value = "";
                SieveUI.search();
                e.preventDefault();
                return;
            } else if (e.keyCode === 13) {
                e.preventDefault();
                SieveUI.search();
                const visibles = document.querySelectorAll<SieveRuleElement>(
                    "#sieve_container > div:not(.hidden)"
                );
                if (visibles.length === 1) {
                    visibles[0].classList.toggle("opened");
                    if (!visibles[0].querySelector(":scope > .action_buttons"))
                        SieveUI.genData(visibles[0]);
                } else if (visibles.length > 1) {
                    visibles[0]
                        .querySelector<HTMLElement>(':scope > [data-action="rule"]')
                        ?.click();
                }
                return;
            }
            if (e.which >= 33 && e.which <= 40) return;
            SieveUI.search_f.timer = setTimeout(SieveUI.search, 200);
        };
        document.querySelector(".clear_search")?.addEventListener("click", function () {
            SieveUI.search_f.value = "";
            SieveUI.search_f.focus();
            SieveUI.search();
        });
        document.addEventListener(
            "keydown",
            function (e: KeyboardEvent) {
                if (!document.location.hash.startsWith("#sieve")) return;
                const target = e.target as HTMLElement | null;
                if (e.code === "KeyC" && e.ctrlKey && e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rule = target?.closest(".opened") as SieveRuleElement | null;
                    if (rule) {
                        SieveUI.export(e, [rule], true);
                        SieveUI.flashAction(rule, "copy");
                    }
                    return;
                }
                if (e.code === "KeyE" && e.ctrlKey && e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rule = target?.closest(".opened") as SieveRuleElement | null;
                    if (rule) {
                        SieveUI.export({}, [rule], false);
                        SieveUI.flashAction(rule, "export");
                    }
                    return;
                }
                if (e.code === "KeyF" && e.ctrlKey && e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rule = target?.closest(".opened") as SieveRuleElement | null;
                    const editors = rule?.querySelectorAll<AcePreElement>(".ace_editor");
                    editors?.forEach((pre) => SieveUI.formatEditor(pre));
                    if (editors?.length) SieveUI.flashAction(rule, "format");
                    return;
                }
                if (e.altKey && e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    const rule = (target?.closest(".opened") ||
                        sieve_container.querySelector(
                            ":scope > div.opened"
                        )) as SieveRuleElement | null;
                    if (rule) {
                        SieveUI.toggleFullscreen(rule);
                        SieveUI.flashAction(rule, "fullscreen");
                    }
                }
            },
            true
        );
        document.addEventListener("keydown", function (e: KeyboardEvent) {
            if (!document.location.hash.startsWith("#sieve")) return;
            if (e.key === "Escape" && !e.ctrlKey && !e.metaKey) {
                const fullscreenRule = sieve_container.querySelector(
                    ":scope > div.fullscreen"
                ) as SieveRuleElement | null;
                if (fullscreenRule) {
                    e.preventDefault();
                    SieveUI.toggleFullscreen(fullscreenRule, false);
                    return;
                }
            }
            if (e.shiftKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            if (!target) return;
            if (target.nodeName === "SPAN" && (e.key === "Escape" || e.key === "Enter")) {
                e.preventDefault();
                const ruleNode = target.parentNode as SieveRuleElement;
                let rname = (target.textContent || "").trim();
                if (
                    e.key === "Escape" &&
                    rname === "" &&
                    !ruleNode.rule &&
                    target.nextElementSibling?.textContent &&
                    [
                        ...ruleNode.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
                            'input[type="text"], textarea'
                        )
                    ].every((el) => el.value.trim() === "")
                ) {
                    SieveUI.clearRuleDirty(ruleNode);
                    ruleNode.parentNode?.removeChild(ruleNode);
                    SieveUI.countRules();
                } else {
                    if (e.key === "Escape") {
                        rname = ruleNode.rule || "";
                    }

                    if (rname) {
                        rname = rname.replace(/\s+/g, " ").substring(0, 50);
                        const currentName =
                            ruleNode.dataset.newRule === "1" ? "" : ruleNode.rule || "";
                        if (currentName !== rname) {
                            const dupeInDom = [...sieve_container.children].some(
                                (el) =>
                                    el !== ruleNode &&
                                    el
                                        .querySelector(':scope > [data-action="rule"]')
                                        ?.textContent?.trim() === rname
                            );
                            if (dupeInDom) {
                                color_trans(target, "red");
                                return;
                            }
                            if (ruleNode.rule && !ruleNode.dataset.origRule) {
                                ruleNode.dataset.origRule = ruleNode.rule;
                            }
                        }
                        target.textContent = ruleNode.rule = rname;
                        target.contentEditable = "false";
                        target.className = "";
                        SieveUI.syncRuleDirty(ruleNode);
                        if (e.key === "Enter") {
                            const firstField = ruleNode.querySelector<HTMLElement>(
                                'input[type="text"], .ace_text-input'
                            );
                            if (firstField) firstField.focus();
                        }
                    } else if (e.key === "Escape") {
                        target.textContent = "";
                        target.contentEditable = "false";
                        target.className = "";
                        SieveUI.syncRuleDirty(ruleNode);
                    }
                }
            } else if (
                (e.code === "KeyI" && (e.ctrlKey || e.metaKey)) ||
                (e.key === "Insert" && !(e.ctrlKey || e.metaKey || e.shiftKey))
            ) {
                e.preventDefault();
                document.querySelector<HTMLElement>("[data-action='import-rules']")?.click();
            } else if (e.code === "KeyE" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                SieveUI.export();
            } else if (e.code === "Space" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                SieveUI.disable();
            } else if (e.key === "Delete" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                SieveUI.remove();
            } else if (
                target.isContentEditable ||
                target.nodeName === "INPUT" ||
                target.nodeName === "TEXTAREA"
            ) {
                // Leave Escape/Delete to editable controls.
            } else if (e.key === "Escape" && !(e.ctrlKey || e.metaKey)) {
                sieve_container
                    .querySelectorAll("div.selected")
                    .forEach((el) => el.classList.remove("selected"));
            } else if (e.key === "Delete" && !(e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                SieveUI.remove();
            }
        });
        window.addEventListener("resize", function () {
            const fullscreenRule = sieve_container.querySelector(
                ":scope > div.fullscreen"
            ) as SieveRuleElement | null;
            if (fullscreenRule) SieveUI.fitFullscreenEditors(fullscreenRule);
            else
                sieve_container
                    .querySelectorAll<AcePreElement>(".ace_editor.tar_small")
                    .forEach((pre) => {
                        const editor = pre.env?.editor;
                        if (editor && pre.dataset.isCode !== "true") SieveUI.fitEditor(pre, editor);
                    });
        });
        sieve_container.addEventListener("input", function (e: Event) {
            const target = e.target as HTMLElement | null;
            if (target?.matches('[data-action="rule"]')) {
                SieveUI.syncRuleDirty(target.parentNode as SieveRuleElement);
            }
        });
        sieve_container.onmousedown = SieveUI.move;
        sieve_container.onclick = SieveUI.click;
        sieve_container.oncontextmenu = SieveUI.rightClick;
        const actionButtons = sieve_sec.querySelector(".action_buttons") as HTMLElement | null;
        if (actionButtons) {
            actionButtons.onclick = function (e: MouseEvent) {
                const target = e.target as HTMLElement | null;
                switch (target?.dataset.action) {
                    case "new-rule":
                        SieveUI.add();
                        break;
                    case "delete-rules":
                        SieveUI.remove();
                        break;
                    case "toggle-rules":
                        SieveUI.disable();
                        break;
                    case "import-rules":
                        ImprtHandler(_("NAV_SIEVE"), (data, opts) =>
                            SieveUI.load(data as Record<string, SieveRule>, opts)
                        );
                        break;
                    case "export-rules":
                        SieveUI.export(e);
                        break;
                    case "copy-rules":
                        SieveUI.export(e, null, true);
                        break;
                    case "update-rules":
                        SieveUI.update();
                        break;
                    case "show-details": {
                        const tips = $("sieve_tips");
                        if (tips) {
                            tips.style.display = "none" === tips.style.display ? "block" : "none";
                        }
                    }
                }
            };
        }
    },
    load: function (local_sieve, options) {
        if (!local_sieve && SieveUI.loaded) return;
        try {
            let ignored_rules: string[] | undefined;
            sieve_sec = $("sieve_sec") as HTMLElement;
            sieve_container = $("sieve_container") as HTMLElement;
            if (local_sieve) ignored_rules = [];
            else local_sieve = (cfg.sieve || {}) as Record<string, SieveRule>;
            if (options && options.clear) {
                sieve_container.textContent = "";
                SieveUI.sieve = {};
            }
            if (Object.keys(local_sieve).length) {
                const sfrag = document.createDocumentFragment();
                const visible_rules: Record<string, SieveRuleElement> = {};
                let childIdx = sieve_container.childElementCount;
                while (childIdx--) {
                    const existingRule = sieve_container.children[childIdx] as SieveRuleElement;
                    if (existingRule.rule) visible_rules[existingRule.rule] = existingRule;
                }
                for (const name in local_sieve) {
                    if (visible_rules[name] && options && !options.overwrite) {
                        ignored_rules?.push(name);
                        continue;
                    }
                    const rule = SieveUI.genEntry(
                        name,
                        local_sieve[name],
                        visible_rules[name]?.classList.contains("opened")
                    );
                    if (visible_rules[name]) {
                        sieve_container.replaceChild(rule, visible_rules[name]);
                    } else sfrag.appendChild(rule);
                    SieveUI.sieve[name] = local_sieve[name];
                    if (SieveUI.loaded) {
                        rule.dataset.uid = String(++SieveUI.cntr);
                        input_changes["sieve_rule_" + rule.dataset.uid] = true;
                    }
                }
                if (sfrag.childNodes.length)
                    if (sieve_container.firstElementChild)
                        sieve_container.insertBefore(sfrag, sieve_container.firstElementChild);
                    else sieve_container.appendChild(sfrag);
            }
            if (SieveUI.loaded) {
                SieveUI.countRules();
                const prepared = SieveUI.prepareRules();
                if (prepared) SieveUI.sieve = prepared;
                syncSaveAlert();
            } else SieveUI.sieve = local_sieve;
            if (ignored_rules && ignored_rules.length)
                console.log(app.name, "Ignored rules:", ignored_rules);
        } catch (ex) {
            console.error(ex);
        }
        if (!SieveUI.loaded) SieveUI.init();
    },
    prepareRules: function (ignore_dupes) {
        const rgxWhitespace = /\s+/g;
        const seen: Record<string, boolean> = {};
        const output: Record<string, SieveRule> = {};
        const dupes: string[] = [];
        const rules = sieve_sec.querySelectorAll<SieveRuleElement>("#sieve_container > div");
        const some_func = function (el: Element) {
            const aceEl = el as AcePreElement;
            return aceEl.env?.editor?.getValue().trim() !== "" || (aceEl.value ?? "").trim() !== "";
        };
        for (let ruleIdx = 0; ruleIdx < rules.length; ++ruleIdx) {
            const rule = rules[ruleIdx].querySelector<HTMLElement>(":scope > [data-action='rule']");
            if (!rule) continue;
            const opt_name = (rule.textContent || "").trim().replace(rgxWhitespace, " ");
            rule.textContent = opt_name;
            const params = rules[ruleIdx].querySelectorAll<AcePreElement>("[data-name]");
            let hasMatch = false;
            if (!params.length) {
                const lookupName = rules[ruleIdx].dataset.origRule || rules[ruleIdx].rule || "";
                const existing = SieveUI.sieve[lookupName];
                hasMatch = Boolean(existing && (existing.link || existing.img));
            } else {
                for (let paramIdx = 0; paramIdx < params.length; ++paramIdx) {
                    const dname = params[paramIdx].dataset.name;
                    if (dname === "link" || dname === "img") {
                        const val = params[paramIdx].env?.editor?.getValue();
                        if (typeof val === "string" && val.trim() !== "") {
                            hasMatch = true;
                            break;
                        }
                    }
                }
            }
            if (!ignore_dupes && !opt_name && !hasMatch) {
                rules[ruleIdx].classList.remove("hidden");
                rules[ruleIdx].classList.add("opened");
                if (!rules[ruleIdx].querySelector(":scope > .action_buttons"))
                    SieveUI.genData(rules[ruleIdx]);
                rules[ruleIdx].scrollIntoView({ block: "center" });
                alert(_("SIV_ERR_EMPTYRULE"));
                rule.contentEditable = "true";
                rule.focus();
                return null;
            }
            if (
                !opt_name &&
                (!rule.nextElementSibling?.textContent ||
                    [...rules[ruleIdx].querySelectorAll('input[type="text"], textarea, pre')].some(
                        some_func
                    ))
            ) {
                alert(_("SIV_ERR_EMPTYNAME"));
                rule.contentEditable = "true";
                rule.focus();
                return null;
            }
            if (!ignore_dupes && seen[opt_name])
                dupes.push(opt_name.replace(/[[\]{}()*+?.\\^$|]/g, "\\$&"));
            seen[opt_name] = true;
        }
        if (!ignore_dupes && dupes.length) {
            alert(_("SIV_ERR_DUPENAME"));
            SieveUI.search_f.value = dupes
                .filter(function (el, idx, list) {
                    return list.indexOf(el, idx + 1) < 0;
                })
                .join("|");
            SieveUI.search();
            return null;
        }
        for (let ruleIdx = 0; ruleIdx < rules.length; ++ruleIdx) {
            const opt_name = rules[ruleIdx].querySelector(
                ":scope > [data-action='rule']"
            )?.textContent;
            if (!opt_name) continue;
            output[opt_name] = {};
            let rule = output[opt_name];
            if (rules[ruleIdx].classList.contains("disabled")) rule.off = 1;

            const params = rules[ruleIdx].querySelectorAll<AcePreElement>("[data-name]");
            if (!params.length) {
                const lookupName = rules[ruleIdx].dataset.origRule || rules[ruleIdx].rule || "";
                const existing = SieveUI.sieve[lookupName];
                const missing: string[] = [];
                if (!existing || !(existing.link || existing.img)) missing.push("Link or Img");
                if (existing && (!missing.length || ignore_dupes)) {
                    rule = { ...existing };
                    if (rules[ruleIdx].classList.contains("disabled")) rule.off = 1;
                    else delete rule.off;
                    output[opt_name] = rule;
                    if (rules[ruleIdx].rule === opt_name) rules[ruleIdx].rule = opt_name;
                } else if (!ignore_dupes) {
                    rules[ruleIdx].classList.remove("hidden");
                    rules[ruleIdx].classList.add("opened");
                    if (!rules[ruleIdx].querySelector(":scope > .action_buttons"))
                        SieveUI.genData(rules[ruleIdx]);
                    rules[ruleIdx].scrollIntoView({ block: "center" });
                    alert(_("SIV_ERR_MISSINGFIELDS"));
                    return null;
                }
                continue;
            }

            for (let paramIdx = 0; paramIdx < params.length; ++paramIdx) {
                const name = params[paramIdx].dataset.name;
                switch (name) {
                    case "useimg":
                        if (params[paramIdx].checked) rule[name] = 1;
                        break;
                    case "note": {
                        const trimmed = (params[paramIdx].value ?? "").trim();
                        params[paramIdx].value = trimmed;
                        rule[name] = trimmed.replace(/\r\n?/g, "\n");
                        break;
                    }
                    case "link":
                    case "url":
                    case "res":
                    case "img":
                    case "to": {
                        params[paramIdx].style.outline = "";
                        const value = params[paramIdx].env?.editor?.getValue();
                        if (typeof value === "string" && value !== "") {
                            const normalized = value.replace(/\r\n?/g, "\n");
                            if (!ignore_dupes && !normalized.startsWith(":") && name !== "to") {
                                try {
                                    new RegExp(normalized);
                                } catch (err: unknown) {
                                    const msg = err instanceof Error ? err.message : String(err);
                                    rules[ruleIdx].classList.remove("hidden");
                                    rules[ruleIdx].classList.add("opened");
                                    params[paramIdx].style.outline = "2px solid #e53935";
                                    params[paramIdx].scrollIntoView({ block: "center" });
                                    alert(`Invalid "${name}" in rule "${opt_name}":\n${msg}`);
                                    params[paramIdx].env?.editor?.focus();
                                    return null;
                                }
                            }
                            rule[name] = normalized;
                        }
                        break;
                    }
                    case "link_dc":
                    case "img_dc":
                    case "link_loop":
                    case "img_loop": {
                        const [target, flag] = name.split("_") as ["link" | "img", "dc" | "loop"];
                        setRuleFlagBit(rule, target, flag, Boolean(params[paramIdx].checked));
                        break;
                    }
                }
            }
            rule.ci = 3; // for backward compatibility
            if (!ignore_dupes) {
                const missing: string[] = [];
                if (!(rule.link || rule.img)) missing.push("Link or Img");
                if (missing.length) {
                    rules[ruleIdx].classList.remove("hidden");
                    rules[ruleIdx].classList.add("opened");
                    rules[ruleIdx].scrollIntoView({ block: "center" });
                    alert(_("SIV_ERR_MISSINGFIELDS"));
                    return null;
                }
            }
        }
        return output;
    },
    countRules: function (msg) {
        const countTotal = sieve_sec.querySelectorAll(
            "#sieve_container > div:not(.hidden)"
        )?.length;
        const countActive = sieve_sec.querySelectorAll(
            "#sieve_container > div:not(.hidden, .disabled)"
        )?.length;
        const cntEl = $("sieve_count");
        if (cntEl) cntEl.textContent = `${countTotal} (${countActive})`;
        if (countTotal) {
            this.info_container.style.display = "none";
        } else {
            this.info_container.textContent = _(
                msg || (this.search_f.value.trim() ? "NOMATCH" : "EMPTY")
            );
            this.info_container.style.display = "block";
        }
    },
    genData: function (container, data) {
        if (container.querySelector(":scope > .action_buttons")) return;
        ++this.cntr;
        const formContainer = container.querySelector(":scope > [data-form]") as HTMLElement;
        const idSuffix = "[" + this.cntr + "]";
        const sd: SieveRule =
            data || (container.rule ? this.sieve[container.rule] : undefined) || {};

        buildNodes(container, [
            {
                tag: "div",
                attrs: { class: "action_buttons" },
                nodes: [
                    {
                        tag: "span",
                        attrs: { title: _("SIV_REN_RULE"), "data-action": "rename" }
                    },
                    {
                        tag: "span",
                        attrs: { title: _("SIV_TOG_RULE"), "data-action": "toggle" }
                    },
                    {
                        tag: "span",
                        attrs: { title: _("SIV_DEL_RULE"), "data-action": "delete" }
                    },
                    {
                        tag: "span",
                        attrs: {
                            title: _("SIV_EXP_RULE") + " [Ctrl+Shift+E]",
                            "data-action": "export"
                        }
                    },
                    {
                        tag: "span",
                        attrs: {
                            title: _("SIV_COPY_RULE") + " [Ctrl+Shift+C]",
                            "data-action": "copy"
                        }
                    },
                    {
                        tag: "span",
                        attrs: {
                            title: _("SIV_FORMAT_JS") + " [Ctrl+Shift+F]",
                            "data-action": "format"
                        }
                    },
                    {
                        tag: "span",
                        attrs: {
                            title: _("SIV_FULL_RULE") + " [Alt+Enter]",
                            "data-action": "fullscreen"
                        }
                    }
                ]
            }
        ]);

        buildNodes(formContainer, [
            {
                tag: "div",
                attrs: { class: "rule_line" },
                nodes: [
                    { tag: "label", nodes: ["Link:"] },
                    {
                        tag: "div",
                        attrs: { class: "regex-editor-field" },
                        nodes: [
                            {
                                tag: "pre",
                                attrs: {
                                    "data-name": "link",
                                    placeholder: "link",
                                    class: "tar_small"
                                }
                            }
                        ]
                    },
                    {
                        tag: "input",
                        attrs: { type: "checkbox", id: "link_dc", "data-name": "link_dc" }
                    },
                    { tag: "label", attrs: { class: "checkbox" } },
                    {
                        tag: "input",
                        attrs: { type: "checkbox", id: "link_loop", "data-name": "link_loop" }
                    },
                    { tag: "label", attrs: { class: "checkbox" } }
                ]
            },
            {
                tag: "div",
                attrs: { class: "rule_line" },
                nodes: [
                    { tag: "label", nodes: ["Url:"] },
                    {
                        tag: "div",
                        attrs: { class: "regex-editor-field" },
                        nodes: [
                            {
                                tag: "pre",
                                attrs: {
                                    "data-name": "url",
                                    placeholder: "url",
                                    class: "tar_small"
                                }
                            }
                        ]
                    }
                ]
            },
            {
                tag: "div",
                attrs: { class: "rule_line" },
                nodes: [
                    { tag: "label", nodes: ["Res:"] },
                    {
                        tag: "div",
                        attrs: { class: "regex-editor-field" },
                        nodes: [
                            {
                                tag: "pre",
                                attrs: {
                                    "data-name": "res",
                                    placeholder: "res",
                                    class: "tar_code"
                                }
                            }
                        ]
                    }
                ]
            },
            { tag: "hr" },
            {
                tag: "div",
                attrs: { class: "rule_line" },
                nodes: [
                    { tag: "label", nodes: [""] },
                    {
                        tag: "label",
                        nodes: [
                            {
                                tag: "input",
                                attrs: { type: "checkbox", "data-name": "useimg" }
                            },
                            { tag: "label", attrs: { class: "checkbox" } },
                            " " + _("SIV_USEIMG")
                        ]
                    }
                ]
            },
            {
                tag: "div",
                attrs: { class: "rule_line" },
                nodes: [
                    { tag: "label", nodes: ["Img:"] },
                    {
                        tag: "div",
                        attrs: { class: "regex-editor-field" },
                        nodes: [
                            {
                                tag: "pre",
                                attrs: {
                                    "data-name": "img",
                                    placeholder: "img",
                                    class: "tar_small"
                                }
                            }
                        ]
                    },
                    {
                        tag: "input",
                        attrs: { type: "checkbox", id: "img_dc", "data-name": "img_dc" }
                    },
                    { tag: "label", attrs: { class: "checkbox" } },
                    {
                        tag: "input",
                        attrs: { type: "checkbox", id: "img_loop", "data-name": "img_loop" }
                    },
                    { tag: "label", attrs: { class: "checkbox" } }
                ]
            },
            {
                tag: "div",
                attrs: { class: "rule_line" },
                nodes: [
                    { tag: "label", nodes: ["To:"] },
                    {
                        tag: "div",
                        attrs: { class: "regex-editor-field" },
                        nodes: [
                            {
                                tag: "pre",
                                attrs: {
                                    "data-name": "to",
                                    placeholder: "to",
                                    class: "tar_code"
                                }
                            }
                        ]
                    }
                ]
            },
            { tag: "hr" },
            {
                tag: "div",
                attrs: { class: "rule_line" },
                nodes: [
                    { tag: "label", nodes: ["Note:"] },
                    {
                        tag: "textarea",
                        attrs: {
                            id: "note" + idSuffix,
                            "data-name": "note",
                            placeholder: "note",
                            class: ""
                        }
                    }
                ]
            }
        ]);
        const vals = formContainer.querySelectorAll<
            AcePreElement &
                HTMLInputElement &
                HTMLTextAreaElement & { defChecked?: boolean; defValue?: string }
        >("input, textarea, [data-name]");
        for (const el of vals) {
            if (el.id?.includes("_")) {
                const inp_name = el.id.split("_");
                const flagVal = Number(sd[inp_name[1]] || 0);
                el.defChecked = el.checked = !!(
                    flagVal && flagVal & (inp_name[0] === "img" ? 2 : 1)
                );
                el.id += idSuffix;
                const labelEl = el.nextSibling as HTMLElement | null;
                if (labelEl) {
                    labelEl.setAttribute("for", el.id);
                    labelEl.title = _("SIV_" + inp_name[1].toUpperCase());
                }
            } else if (el.nodeName === "PRE" && el.dataset.name) {
                const value = String(sd[el.dataset.name] || "");
                const small = el.classList.contains("tar_small");
                const isCode = value.startsWith(":");
                el.dataset.isCode = isCode ? "true" : "false";
                const editor = ace.edit(el, {
                    mode: !isCode ? "ace/mode/regex" : "ace/mode/javascript",
                    theme: "ace/theme/chrome",
                    useWorker: false,
                    selectionStyle: "text",
                    wrap: true,
                    cursorStyle: "slim",
                    animatedScroll: true,
                    printMargin: false,
                    showGutter: isCode,
                    highlightActiveLine: !small,
                    // minLines: small ? 1 : 5,
                    // maxLines: small ? 10 : 300,
                    value: value,
                    tabSize: 2,
                    indentedSoftWrap: isCode,
                    enableBasicAutocompletion: true,
                    enableSnippets: true,
                    enableLiveAutocompletion: !small
                });
                editor.session.setOptions({
                    wrap: true,
                    wrapMethod: isCode ? "code" : "text"
                });
                editor.renderer.setScrollMargin(4, 4, 0, 0);
                editor.setKeyboardHandler("ace/keyboard/vscode");

                const textArea = el.querySelector<HTMLTextAreaElement & { defValue?: string }>(
                    ":scope > textarea"
                );
                if (textArea) {
                    textArea.defValue = value || "";
                    textArea.dataset.id = el.dataset.name + idSuffix;
                }
                editor.on("change", function () {
                    const rule = el.closest(".opened.fullscreen") as SieveRuleElement | null;
                    if (rule) SieveUI.fitFullscreenEditors(rule);
                    else if (small && !isCode) SieveUI.fitEditor(el, editor);
                    SieveUI.syncRuleDirty(
                        el.closest("#sieve_container > div") as SieveRuleElement | null
                    );
                });
                if (small && !isCode) SieveUI.fitEditor(el, editor);
                SieveUI.setupResizeHandle(el, editor);
                if (!isCode) SieveUI.setupRegexTest(el, editor);
            } else if (el.dataset.name) {
                if (el.type === "checkbox") {
                    el.defChecked = el.checked = !!sd[el.dataset.name];
                } else if (sd[el.dataset.name]) {
                    el.defValue = el.value = String(sd[el.dataset.name] || "");
                }
            }
        }
    },
    genEntry: function (name, data, open) {
        const container = document.createElement("div") as SieveRuleElement;
        if (data?.off) container.classList.add("disabled");
        if (open) container.classList.add("opened");
        container.rule = name;
        buildNodes(container, [
            { tag: "span", attrs: { "data-action": "rule" } },
            { tag: "div", attrs: { "data-form": "1" } }
        ]);
        if (name && container.firstChild) container.firstChild.textContent = name;
        if (open) this.genData(container, data);
        return container;
    },
    clearRuleDirty: function (ruleNode) {
        if (!ruleNode?.dataset?.uid) return;
        delete input_changes["sieve_rule_" + ruleNode.dataset.uid];
        syncSaveAlert();
    },
    syncRuleDirty: function (ruleNode) {
        if (!ruleNode) return;
        if (!ruleNode.dataset.uid) ruleNode.dataset.uid = String(++this.cntr);
        const key = "sieve_rule_" + ruleNode.dataset.uid;
        const nameEl = ruleNode.querySelector(':scope > [data-action="rule"]');
        const name = (nameEl?.textContent || "").trim();
        const isNew = ruleNode.dataset.newRule === "1";
        const savedName = isNew ? "" : ruleNode.dataset.origRule || ruleNode.rule || "";
        let cfgSieve: Record<string, SieveRule> | null = null;
        if (typeof cfg?.sieve === "string") {
            try {
                cfgSieve = JSON.parse(cfg.sieve) as Record<string, SieveRule>;
            } catch {
                cfgSieve = null;
            }
        } else if (cfg?.sieve && typeof cfg.sieve === "object") {
            cfgSieve = cfg.sieve as Record<string, SieveRule>;
        }
        const savedRule = savedName
            ? cfgSieve?.[savedName] || this.sieve?.[savedName] || null
            : null;

        let fieldsDirty = false;
        const params = ruleNode.querySelectorAll<AcePreElement & HTMLInputElement>("[data-name]");
        if (params.length) {
            for (const el of params) {
                const dname = el.dataset.name || "";
                if (el.type === "checkbox") {
                    let expected = false;
                    if (savedRule) {
                        if (dname === "useimg") {
                            expected = !!savedRule.useimg;
                        } else if (dname.includes("_")) {
                            const [prefix, flag] = dname.split("_") as [
                                "link" | "img",
                                "dc" | "loop"
                            ];
                            expected = hasRuleFlag(savedRule, prefix, flag);
                        }
                    }
                    if (!!el.checked !== expected) {
                        fieldsDirty = true;
                        break;
                    }
                } else {
                    const rawVal = el.env?.editor ? el.env.editor.getValue() : el.value || "";
                    const savedVal = savedRule?.[dname] || "";
                    if (
                        rawVal.replace(/\r\n?/g, "\n").trim() !==
                        String(savedVal).replace(/\r\n?/g, "\n").trim()
                    ) {
                        fieldsDirty = true;
                        break;
                    }
                }
            }
        }

        const disabledChanged = isNew
            ? ruleNode.classList.contains("disabled")
            : !!savedRule && ruleNode.classList.contains("disabled") !== !!savedRule.off;

        const isDirty = isNew
            ? Boolean(name || fieldsDirty || disabledChanged)
            : name !== savedName || fieldsDirty || disabledChanged;

        if (isDirty) input_changes[key] = true;
        else delete input_changes[key];
        syncSaveAlert();
    },
    add: function () {
        const entry = this.genEntry();
        entry.dataset.newRule = "1";
        entry.dataset.uid = String(++this.cntr);
        sieve_container.insertBefore(entry, sieve_container.firstElementChild);
        const rd = sieve_container.firstElementChild as SieveRuleElement;
        const rd_fc = rd.querySelector<HTMLElement>(':scope > [data-action="rule"]');
        rd_fc?.click();
        rd.querySelector<HTMLElement>('[data-action="rename"]')?.click();
        this.countRules();
    },
    select: function (type, i, until) {
        let start = i || 0;
        const end = until || sieve_container.childElementCount;
        for (; start < end; ++start) {
            const cl = sieve_container.children[start].classList;
            if (!cl.contains("hidden")) cl[type]("selected");
        }
    },
    click: function (e) {
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        const action = target?.dataset?.action;
        if (!target || !action || e.button !== 0) return;
        const parentRule = target.parentNode as SieveRuleElement;

        if (action === "rule") {
            if (e.shiftKey && SieveUI.lastClicked !== null) {
                let child: Element | null = parentRule;
                let currentIndex = 0;
                while ((child = child.previousElementSibling)) currentIndex++;
                SieveUI.select(
                    sieve_container.children[SieveUI.lastClicked].classList.contains("selected")
                        ? "add"
                        : "remove",
                    Math.min(SieveUI.lastClicked, currentIndex),
                    Math.max(SieveUI.lastClicked, currentIndex) + 1
                );
            } else if (e.ctrlKey || e.metaKey) {
                SieveUI.lastClicked = 0;
                let child: Element | null = parentRule;
                while ((child = child.previousElementSibling)) SieveUI.lastClicked++;
                parentRule.classList.toggle("selected");
                e.preventDefault();
            } else if (
                !target.isContentEditable &&
                (!e.clientX || Math.abs(SieveUI.lastXY[0] - e.clientX) < 4) &&
                (!e.clientY || Math.abs(SieveUI.lastXY[1] - e.clientY) < 4)
            ) {
                if (parentRule.classList.contains("fullscreen")) {
                    SieveUI.toggleFullscreen(parentRule, false);
                }
                parentRule.classList.toggle("opened");
                if (!parentRule.querySelector(":scope > .action_buttons"))
                    SieveUI.genData(parentRule);
            }
        } else if (action === "delete") {
            const opened = target.closest(".opened") as SieveRuleElement | null;
            if (opened) SieveUI.remove([opened]);
        } else if (action === "toggle") {
            const opened = target.closest(".opened") as SieveRuleElement | null;
            if (opened) SieveUI.disable([opened]);
        } else if (action === "export") {
            const opened = target.closest(".opened") as SieveRuleElement | null;
            if (opened) SieveUI.export(e, [opened]);
        } else if (action === "copy") {
            const opened = target.closest(".opened") as SieveRuleElement | null;
            if (opened) SieveUI.export(e, [opened], true);
        } else if (action === "rename") {
            const opened = target.closest(".opened") as SieveRuleElement | null;
            if (opened) SieveUI.renameRule(opened);
        } else if (action === "format") {
            target
                .closest(".opened")
                ?.querySelectorAll<AcePreElement>(".ace_editor")
                .forEach((pre) => SieveUI.formatEditor(pre));
        } else if (action === "fullscreen") {
            SieveUI.toggleFullscreen(target.closest(".opened") as SieveRuleElement | null);
        }
    },
    toggleFullscreen: function (ruleNode, expanded) {
        if (!ruleNode) return;
        const isExpanded =
            typeof expanded === "boolean" ? expanded : !ruleNode.classList.contains("fullscreen");
        ruleNode.classList.toggle("fullscreen", isExpanded);
        document.documentElement.classList.toggle("sieve-fullscreen", isExpanded);

        let saveButton = ruleNode.querySelector<SaveButtonClone>('[data-action="save-rule"]');
        if (isExpanded) {
            if (!saveButton) {
                const original = $("save_button") as HTMLElement;
                saveButton = original.cloneNode(true) as SaveButtonClone;
                saveButton.dataset.action = "save-rule";
                saveButton.id = "";
                const syncSaveState = () => {
                    saveButton?.classList.toggle("alert", original.classList.contains("alert"));
                    if (saveButton) saveButton.style.color = original.style.color;
                };
                syncSaveState();
                saveButton.saveStateObserver = new MutationObserver(syncSaveState);
                saveButton.saveStateObserver.observe(original, {
                    attributes: true,
                    attributeFilter: ["class", "style"]
                });
                saveButton.addEventListener("click", function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    original.click();
                });
                ruleNode.querySelector(".action_buttons")?.appendChild(saveButton);
            }
        } else if (saveButton) {
            saveButton.saveStateObserver?.disconnect();
            saveButton.remove();
        }

        ruleNode.querySelectorAll<AcePreElement>(".ace_editor").forEach((pre) => {
            const editor = pre.env?.editor;
            if (!editor) return;
            if (
                !isExpanded &&
                pre.classList.contains("tar_small") &&
                pre.dataset.isCode !== "true"
            ) {
                this.fitEditor(pre, editor);
            } else if (!isExpanded) {
                pre.style.height = "";
                editor.resize();
            }
        });
        if (isExpanded) this.fitFullscreenEditors(ruleNode);
    },
    fitFullscreenEditors: function (ruleNode) {
        if (!ruleNode?.classList.contains("fullscreen")) return;
        ruleNode.querySelectorAll<AcePreElement>(".ace_editor").forEach((pre) => {
            const editor = pre.env?.editor;
            if (!editor) return;
            this.fitEditor(pre, editor, Math.floor(window.innerHeight * 0.5));
        });
    },
    setupResizeHandle: function (pre, editor) {
        let handle = pre.querySelector<HTMLElement>(":scope > .resize-handle");
        if (!handle) {
            handle = document.createElement("span");
            handle.className = "resize-handle";
            pre.appendChild(handle);
        }
        handle.onpointerdown = function (e: PointerEvent) {
            e.preventDefault();
            e.stopPropagation();
            const startY = e.clientY;
            const startHeight = pre.getBoundingClientRect().height;
            const maximum = pre.closest(".fullscreen")
                ? Math.floor(window.innerHeight * 0.5)
                : window.innerHeight;
            const minimum = pre.classList.contains("tar_code") ? 110 : 25;

            const move = function (moveEvent: PointerEvent) {
                const height = Math.min(
                    maximum,
                    Math.max(minimum, startHeight + moveEvent.clientY - startY)
                );
                pre.style.height = `${height}px`;
                editor.resize();
            };
            const stop = function () {
                document.removeEventListener("pointermove", move);
                document.removeEventListener("pointerup", stop);
            };
            document.addEventListener("pointermove", move);
            document.addEventListener("pointerup", stop);
        };
    },
    setupRegexTest: function (pre, editor) {
        let button = pre.parentElement?.querySelector<HTMLElement>(":scope > .regex-test-button");
        if (!button && pre.parentElement) {
            buildNodes(pre.parentElement, [
                {
                    tag: "button",
                    attrs: {
                        type: "button",
                        class: "regex-test-button",
                        title: _("SIV_TEST_REGEX"),
                        "aria-label": _("SIV_TEST_REGEX")
                    },
                    text: ".*"
                }
            ]);
            button = pre.parentElement.querySelector<HTMLElement>(":scope > .regex-test-button");
        }
        if (button) {
            button.onclick = function (e: MouseEvent) {
                e.preventDefault();
                e.stopPropagation();
                SieveUI.openRegexTest(pre, editor);
            };
        }
    },
    openRegexTest: function (pre, editor) {
        buildNodes(document.body, [
            {
                tag: "dialog",
                attrs: { class: "regex-test-dialog" },
                nodes: [
                    {
                        tag: "div",
                        attrs: { class: "regex-test-header" },
                        nodes: [
                            { tag: "h3", text: _("SIV_TEST_REGEX") },
                            {
                                tag: "div",
                                attrs: { class: "regex-test-buttons" },
                                nodes: [
                                    {
                                        tag: "button",
                                        attrs: { type: "button", class: "regex-test-apply" },
                                        text: _("SIV_APPLY")
                                    },
                                    {
                                        tag: "button",
                                        attrs: { type: "button", class: "regex-test-cancel" },
                                        text: _("SIV_CANCEL")
                                    }
                                ]
                            }
                        ]
                    },
                    {
                        tag: "label",
                        nodes: [
                            _("SIV_REGEX"),
                            { tag: "pre", attrs: { class: "regex-test-pattern" } }
                        ]
                    },
                    {
                        tag: "label",
                        nodes: [
                            _("SIV_TEST_STRING"),
                            { tag: "textarea", attrs: { class: "regex-test-input" } }
                        ]
                    },
                    {
                        tag: "div",
                        attrs: { class: "regex-test-results", "aria-live": "polite" }
                    }
                ]
            }
        ]);

        const dialog = document.body.lastElementChild as HTMLDialogElement;
        const regexField = dialog.querySelector(".regex-test-pattern") as HTMLElement;
        const testField = dialog.querySelector(".regex-test-input") as HTMLTextAreaElement;
        const results = dialog.querySelector(".regex-test-results") as HTMLElement;
        const applyButton = dialog.querySelector(".regex-test-apply") as HTMLButtonElement;
        const closeButton = dialog.querySelector(".regex-test-cancel") as HTMLButtonElement;

        const fieldName = pre.dataset.name;
        const opened = pre.closest(".opened") as SieveRuleElement | null;
        const testKey = `${opened?.rule || ""}|${fieldName}`;
        const caseInsensitive = true;
        testField.value = SieveUI.regexTestStrings[testKey] || "";

        const regexEditor = ace.edit(regexField, {
            mode: "ace/mode/regex",
            theme: "ace/theme/chrome",
            useWorker: false,
            selectionStyle: "text",
            wrap: true,
            cursorStyle: "slim",
            printMargin: false,
            showGutter: false,
            highlightActiveLine: true,
            value: editor.getValue(),
            tabSize: 2,
            enableBasicAutocompletion: true,
            enableLiveAutocompletion: true
        });
        regexEditor.session.setOptions({
            wrap: true,
            wrapMethod: "text"
        });
        regexEditor.setKeyboardHandler("ace/keyboard/vscode");

        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");

        const closeDialog = function () {
            SieveUI.regexTestStrings[testKey] = testField.value;
            regexEditor.destroy();
            if (typeof dialog.close === "function") dialog.close();
            else dialog.removeAttribute("open");
            dialog.remove();
        };

        const runTest = function () {
            results.textContent = "";
            const pattern = regexEditor.getValue();
            const testStrings = testField.value.split(/\r\n|\r|\n/);

            let regex: RegExp;
            try {
                regex = new RegExp(pattern, caseInsensitive ? "gi" : "g");
            } catch (error: unknown) {
                const msg = error instanceof Error ? error.message : String(error);
                buildNodes(results, [
                    {
                        tag: "div",
                        attrs: { class: "regex-test-error" },
                        text: _("SIV_INVALID_REGEX") + ": " + msg
                    }
                ]);
                return;
            }

            testStrings.forEach(function (testString, index) {
                regex.lastIndex = 0;
                const matches: RegExpExecArray[] = [];
                let match: RegExpExecArray | null;
                let count = 0;
                while ((match = regex.exec(testString)) && count < 100) {
                    matches.push(match);
                    ++count;
                    if (match[0] === "") regex.lastIndex++;
                }

                buildNodes(results, [
                    {
                        tag: "div",
                        attrs: { class: "regex-test-row" },
                        nodes: [
                            {
                                tag: "div",
                                attrs: { class: "regex-test-sample" },
                                text: `${index + 1}: ${testString}`
                            },
                            {
                                tag: "div",
                                attrs: {
                                    class:
                                        "regex-test-status" +
                                        (matches.length ? " matched" : " no-match")
                                }
                            }
                        ]
                    }
                ]);

                const row = results.lastElementChild as HTMLElement;
                const status = row.querySelector(".regex-test-status") as HTMLElement;
                if (!matches.length) {
                    status.textContent = _("SIV_NO_MATCH");
                } else {
                    status.textContent = _("SIV_MATCH") + ` (${matches.length})`;
                    const matchNodes: Array<{
                        tag: string;
                        attrs: { class: string };
                        text: string;
                    }> = [];
                    matches.forEach(function (item) {
                        let matchText = item[0]
                            ? `${_("SIV_MATCHED_TEXT")}: ${item[0]}`
                            : _("SIV_MATCHED_EMPTY");
                        if (item.length > 1) {
                            matchText +=
                                "\n" +
                                item
                                    .slice(1)
                                    .map(function (group, groupIndex) {
                                        return `${_("SIV_GROUP")} ${groupIndex + 1}: ${group === undefined ? _("SIV_UNDEFINED") : group}`;
                                    })
                                    .join("\n");
                        }
                        matchNodes.push({
                            tag: "div",
                            attrs: { class: "regex-test-match" },
                            text: matchText
                        });
                    });
                    buildNodes(status, matchNodes);
                }
            });
        };

        testField.addEventListener("input", runTest);
        regexEditor.on("change", runTest);
        const applyRegex = function () {
            const value = regexEditor.getValue();
            editor.setValue(value, -1);
            editor.resize();

            const textArea = pre.querySelector<HTMLTextAreaElement>(":scope > textarea");
            if (textArea) {
                textArea.value = value;
                onValueChange({
                    target: textArea,
                    stopPropagation: function () {}
                } as unknown as Event);
            }

            closeDialog();
        };
        applyButton.addEventListener("click", applyRegex);
        closeButton.addEventListener("click", function () {
            closeDialog();
        });
        dialog.addEventListener("close", function () {
            dialog.remove();
        });
        dialog.addEventListener("cancel", function (event) {
            event.preventDefault();
            closeDialog();
        });
        dialog.addEventListener(
            "keydown",
            function (event) {
                if (event.ctrlKey && event.key === "Enter") {
                    event.preventDefault();
                    event.stopPropagation();
                    applyRegex();
                }
            },
            true
        );
        let backdropPressed = false;
        dialog.addEventListener("pointerdown", function (event) {
            const rect = dialog.getBoundingClientRect();
            backdropPressed =
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom;
        });
        dialog.addEventListener("pointerup", function (event) {
            if (!backdropPressed) return;
            const rect = dialog.getBoundingClientRect();
            const outside =
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom;
            if (outside) closeDialog();
            backdropPressed = false;
        });

        regexEditor.resize();
        regexEditor.focus();
        runTest();
    },
    fitEditor: function (pre, editor, maximum) {
        if (!pre || !editor) return;
        editor.resize();
        const lineHeight = editor.renderer.lineHeight || 16;
        const screenLines = editor.session.getScreenLength();
        const minimum = pre.classList.contains("tar_code") ? 110 : 25;
        const needed = Math.ceil(screenLines * lineHeight + 12);
        const height = maximum
            ? Math.min(maximum, Math.max(minimum, needed))
            : Math.max(minimum, needed);
        pre.style.height = `${height}px`;
        editor.resize();
    },
    move: function (e) {
        e.stopPropagation();
        SieveUI.lastXY = [e.clientX, e.clientY];
        const rawTarget = e.target as HTMLElement | null;
        let div = rawTarget?.closest("#sieve_container > div") as HTMLElement | null;
        let list: NodeListOf<HTMLElement>;
        if (
            !div ||
            !rawTarget ||
            rawTarget.isContentEditable ||
            !rawTarget.matches("[data-action='rule']") ||
            div.classList.contains("opened") ||
            e.button !== 0
        ) {
            return;
        }
        if (div.classList.contains("selected")) {
            div = sieve_container.querySelector(".selected") as HTMLElement | null;
            if (!div) return;
        }
        const dragDiv = div;
        const placeholder = document.createElement("div");
        placeholder.className = "move-target";
        e.preventDefault();

        document.onmousemove = function (ev: MouseEvent) {
            if (
                Math.abs(SieveUI.lastXY[0] - ev.clientX) < 4 &&
                Math.abs(SieveUI.lastXY[1] - ev.clientY) < 4
            ) {
                return;
            }
            dragDiv.style.cssText = `left: ${ev.clientX + 15}px; top: ${ev.clientY + 15}px`;
            const evTarget = ev.target as HTMLElement | null;
            if (evTarget === placeholder) return;
            const target = evTarget?.closest("#sieve_container > div:not(.opened)") || dragDiv;
            if (target) {
                sieve_container.insertBefore(
                    placeholder,
                    target.previousElementSibling === placeholder
                        ? target.nextElementSibling
                        : target
                );
            }
            if (dragDiv.classList.contains("move")) return;
            sieve_container.classList.add("moving");
            dragDiv.classList.add("move");
            list = sieve_container.querySelectorAll<HTMLElement>(
                (dragDiv.classList.contains("selected") ? ".selected, " : "") + ".move"
            );
            for (let index = 0; index < list.length; ++index)
                if (dragDiv !== list[index]) {
                    list[index].classList.add("move_multi");
                    list[index].classList.remove("opened");
                }
        };

        document.onmouseup = function (ev: MouseEvent) {
            const evTarget = ev.target as HTMLElement | null;
            const target = evTarget?.closest("#sieve_container > div:not(.opened)");
            if (dragDiv.classList.contains("move") && target) {
                const listSet = new Set<Element>(list);
                let ref = target.nextElementSibling;
                while (ref && listSet.has(ref)) ref = ref.nextElementSibling;
                const dcfr = document.createDocumentFragment();
                for (let index = 0; index < list.length; ++index) {
                    sieve_container.removeChild(list[index]);
                    dcfr.appendChild(list[index]);
                }
                sieve_container.insertBefore(dcfr, ref);
                input_changes["sieve_order"] = true;
                syncSaveAlert();
            }
            sieve_container.classList.remove("moving");
            placeholder.remove();
            dragDiv.classList.remove("move");
            dragDiv.style.top = dragDiv.style.left = "";
            const multiList = sieve_container.querySelectorAll<HTMLElement>(".move_multi");
            for (let index = 0; index < multiList.length; ++index) {
                multiList[index].classList.remove("move_multi");
            }
            document.onmouseup = document.onmousemove = null;
        };
    },
    export: function (event, rules, copy) {
        if (!sieve_container.childElementCount) return;
        let selected: ArrayLike<SieveRuleElement> =
            rules || sieve_container.querySelectorAll<SieveRuleElement>("div.selected");
        const sieve = SieveUI.prepareRules(true);
        let exp: Record<string, SieveRule> = {};

        if (!selected?.length) {
            selected = sieve_container.querySelectorAll<SieveRuleElement>(
                ":scope > div:not(.hidden)"
            );
        }

        if (!sieve) return;
        const getRuleName = (node: SieveRuleElement) =>
            node
                .querySelector(":scope > [data-action='rule']")
                ?.textContent?.trim()
                .replace(/\s+/g, " ") ||
            node.rule ||
            "";
        if (selected.length) {
            for (let index = 0; index < selected.length; ++index) {
                const ruleName = getRuleName(selected[index]);
                exp[ruleName] = sieve[ruleName];
            }
        } else {
            exp = sieve;
        }
        const serialized = JSON.stringify(exp, null, 2);
        const name = !selected.length
            ? `sieve`
            : selected.length === 1
              ? `${getRuleName(selected[0])}`
              : `rules`;
        if (serialized !== "{}") {
            if (copy) {
                navigator.clipboard.writeText(serialized).catch((err) => {
                    console.error("Failed to copy to clipboard:", err);
                    alert("Failed to copy to clipboard.");
                });
            } else {
                const keyEv = event as KeyboardEvent | MouseEvent | undefined;
                download(
                    serialized,
                    `Imagus_${name}.json`,
                    Boolean(keyEv?.ctrlKey || keyEv?.metaKey)
                );
            }
        }
    },
    disable: function (rules) {
        let list: ArrayLike<SieveRuleElement> =
            rules || sieve_container.querySelectorAll<SieveRuleElement>("div.selected");
        if (!list?.length) {
            list = sieve_container.querySelectorAll<SieveRuleElement>(":scope > div:not(.hidden)");
        }
        for (let index = 0; index < list.length; ++index) {
            list[index].classList.toggle("disabled");
            list[index].classList.remove("selected");
            SieveUI.syncRuleDirty(list[index]);
        }
    },
    remove: function (rules) {
        let list: ArrayLike<SieveRuleElement> =
            rules || sieve_container.querySelectorAll<SieveRuleElement>("div.selected");
        if (!list?.length) {
            list = sieve_container.querySelectorAll<SieveRuleElement>(":scope > div:not(.hidden)");
            if (list.length === sieve_container.children.length) {
                // no search and no selected rules - all will be removed
                list = [];
            }
        }
        const names =
            Array.from(list)
                .map((ruleEl) => ruleEl.querySelector('[data-action="rule"]')?.textContent || "")
                .join(", ") || _("ALLRULES");
        if (!confirm(_("DELITEMS") + "\n\n" + names)) return;

        let removedSavedRule = false;
        if (list?.length) {
            for (let index = 0; index < list.length; ++index) {
                if (list[index].dataset.newRule !== "1" && list[index].rule)
                    removedSavedRule = true;
                SieveUI.clearRuleDirty(list[index]);
                sieve_container.removeChild(list[index]);
            }
        } else {
            removedSavedRule = Object.keys(SieveUI.sieve).length > 0;
            for (const key of Object.keys(input_changes)) {
                if (key.startsWith("sieve_rule_")) delete input_changes[key];
            }
            sieve_container.textContent = "";
        }
        if (removedSavedRule) input_changes["sieve_remove"] = true;
        syncSaveAlert();
        this.countRules();
    },
    rightClick: function (e) {
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        const action = target?.dataset?.action;

        if (action === "rule" && target?.parentElement) {
            e.preventDefault();
            document.getSelection()?.removeAllRanges();
            const parentRule = target.parentElement as SieveRuleElement;
            if (e.shiftKey) {
                SieveUI.disable([parentRule]);
            } else if (e.ctrlKey || e.metaKey) {
                SieveUI.remove([parentRule]);
            } else if (e.altKey) {
                SieveUI.export(e, [parentRule]);
            } else {
                SieveUI.renameRule(parentRule);
            }
        }
    },
    renameRule: function (ruleNode) {
        const span = ruleNode.querySelector<HTMLElement>("[data-action='rule']");
        if (!span) return;
        span.textContent = (span.textContent || "").trim();
        span.contentEditable = span.isContentEditable ? "false" : "true";
        span.className = span.isContentEditable ? "focus" : "";
        if (span.isContentEditable) {
            span.focus();
            const sel = window.getSelection();
            if (sel) {
                sel.selectAllChildren(span);
                sel.collapseToEnd();
            }
        }
    },
    formatEditor: function (pre) {
        const editor = pre?.env?.editor;
        if (!editor) return;
        const value = editor.getValue() || "";
        if (!value.startsWith(":")) return;

        const cur = editor.selection.getCursor();
        editor.setValue(
            // options: https://beautifier.io
            js_beautify(value, {
                indent_size: "2",
                keep_array_indentation: true,
                space_before_conditional: true,
                brace_style: "none,preserve-inline"
            }),
            -1
        );
        editor.gotoLine(cur.row + 1, cur.column);
    },
    flashAction: function (ruleNode, action) {
        const button = ruleNode?.querySelector<HTMLElement>(
            `.action_buttons [data-action="${action}"]`
        );
        if (!button) return;
        button.classList.remove("action-flash");
        void button.offsetWidth;
        button.classList.add("action-flash");
        button.addEventListener("animationend", () => button.classList.remove("action-flash"), {
            once: true
        });
    },

    openSiteRule: function (domain, expand) {
        if (!domain) return;
        this.search_f.value = domain;
        this.search();
        const visibleRules = sieve_container.querySelectorAll<SieveRuleElement>(
            "#sieve_container > div:not(.hidden)"
        );
        if (visibleRules.length !== 1) return;

        const rule = visibleRules[0];
        if (!rule.classList.contains("opened")) {
            rule.classList.add("opened");
            if (!rule.querySelector(":scope > .action_buttons")) this.genData(rule);
        }
        if (expand) this.toggleFullscreen(rule, true);
    },

    updateFilterUrl: function (filter) {
        const hashParts = location.hash.slice(1).split("?");
        if (hashParts[0] !== "sieve") return;
        const params = new URLSearchParams(hashParts[1] || "");
        if (filter.trim()) params.set("filter", filter);
        else params.delete("filter");
        const query = params.toString();
        const hash = `sieve${query ? `?${query}` : ""}`;
        history.replaceState(null, "", `${location.pathname}${location.search}#${hash}`);
    },

    search: function () {
        try {
            let str = SieveUI.search_f.value;
            SieveUI.updateFilterUrl(str);
            const invert = str.startsWith("!");
            str = invert ? str.slice(1) : str;
            const what = RegExp(str.trim() || ".", "i");

            const list = sieve_container.children;
            let itemIdx = list.length;

            const isOneSpaceAdded = str.endsWith(" ");
            const isTwoSpaceAdded = str.endsWith("  ");
            while (itemIdx--) {
                const item = list[itemIdx] as SieveRuleElement;
                const name = item.querySelector(":scope > [data-action='rule']")?.textContent;
                if (name) {
                    const cfgSieve =
                        cfg.sieve && typeof cfg.sieve === "object"
                            ? (cfg.sieve as Record<string, SieveRule>)
                            : undefined;
                    const rule: SieveRule =
                        SieveUI.sieve[item.dataset.origRule || item.rule || name] ||
                        cfgSieve?.[name] ||
                        {};
                    let matched = isTwoSpaceAdded
                        ? what.test(
                              [name, rule.to, rule.url, rule.img, rule.link, rule.res, rule.note]
                                  .filter(Boolean)
                                  .join(" ")
                                  .replace(/\n/g, " ")
                          )
                        : isOneSpaceAdded
                          ? what.test(`${name} ${rule.note}`.replace(/\n/g, " "))
                          : what.test(name);
                    if (invert) matched = !matched;
                    item.classList[matched ? "remove" : "add"]("hidden");
                }
            }
            if (/^\d+$/.test(str)) {
                sieve_container
                    .querySelectorAll(":scope > div:not(.disabled)")
                    ?.[parseInt(str, 10)]?.classList.remove("hidden");
            }
            SieveUI.countRules();
            const clearBtn = document.querySelector<HTMLElement>(".clear_search");
            if (clearBtn) clearBtn.style.visibility = str ? "visible" : "hidden";
            SieveUI.search_f.style.color = "";
        } catch (error) {
            console.error(error);
            SieveUI.search_f.style.color = "red";
        }
    },

    update: async function (local) {
        if ($("save_button")?.classList.contains("alert")) {
            alert(_("SAVE_ALERT"));
            return;
        }

        if (local || !cfg.sieve || !Object.keys(cfg.sieve).length || confirm(_("SIV_UPDALERT"))) {
            sieve_container.textContent = "";
            SieveUI.countRules("LOADING");
            const res = (await Port.send({ cmd: "update_sieve", local: !!local })) as
                | { updated_sieve?: Record<string, SieveRule>; error?: string }
                | undefined;
            if (res?.updated_sieve) {
                SieveUI.load(res.updated_sieve);
            } else if (res?.error) {
                alert(res.error);
                if (confirm(_("SIV_LOCALALERT"))) {
                    SieveUI.update(true);
                    return;
                }
                SieveUI.load((cfg.sieve || {}) as Record<string, SieveRule>);
            } else {
                SieveUI.load((cfg.sieve || {}) as Record<string, SieveRule>);
            }
            await readCfg();
            await SieveUI.checkUpdate();
        }
    },

    checkUpdate: async function () {
        // assume that Sieve updates from GitHub repo
        const [, user, repo] =
            /https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)/i.exec(
                String(cfg.sieveRepository || "")
            ) || [];
        if (!user || !repo) return;
        const conf = await chrome.storage.local.get({ sieveUpdateLast: 0 });
        const lastCheck = new Date(Number(conf.sieveUpdateLast));

        // get date of last commit
        let data: Array<{ commit?: { committer?: { date?: string } } }>;
        try {
            const res = await fetch(
                `https://api.github.com/repos/${user}/${repo}/commits?per_page=1`
            );
            if (!res.ok) return;
            data = (await res.json()) as Array<{
                commit?: { committer?: { date?: string } };
            }>;
        } catch {
            return;
        }
        const commitDate = new Date(data[0]?.commit?.committer?.date || "");

        const updBtn = sieve_sec.querySelector<HTMLElement>("[data-action='update-rules']");
        if (!updBtn) return;
        updBtn.title = updBtn.title.split("\n")[0];
        if (commitDate > lastCheck) {
            updBtn.style.outline = "#ffaaaa solid 2px";
            updBtn.style.filter = "none";
            updBtn.title += "\nSieve update is available";
        } else {
            updBtn.style.outline = "";
            updBtn.title += "\nSieve is up to date";
        }
    }
};
