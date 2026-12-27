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
import "./ace-mode-regex.ts";
import beautify from "js-beautify";
import { cfg, buildNodes, readCfg } from "../../common/app.ts";
import { storage } from "../../common/storage.ts";
import { updateSieve } from "../../common/sieve-store.ts";
import {
    $,
    _,
    bindSearchInput,
    clearDirtyByPrefix,
    color_trans,
    download,
    restartAnimation,
    setDirty
} from "../dom-helpers.ts";
import { ImprtHandler } from "../importer.ts";
import { hasRuleFlag, setRuleFlagBit } from "./sieve-flags.ts";
import { startRuleDrag } from "./sieve-drag.ts";
import {
    ACE_BASE_OPTIONS,
    openRegexTest as openRegexTestDialog,
    setupRegexTest as setupRegexTestButton
} from "./sieve-regex-tester.ts";
import {
    findDuplicateRuleNames,
    matchesRuleSearch,
    normalizeRuleName,
    parseRuleSearchQuery,
    serializeRuleExport,
    validateRegexPattern
} from "./sieve-validation.ts";
import type { RawSieveRule } from "../../types/config.ts";
import type { AceEditorLike, AcePreElement, AceStatic, SieveRuleElement } from "./sieve-types.ts";

type SearchFieldElement = HTMLInputElement & { timer?: ReturnType<typeof setTimeout> };
type SieveRule = RawSieveRule;

declare const ace: AceStatic;

const js_beautify =
    (
        beautify as unknown as {
            js?: (code: string, opts?: Record<string, unknown>) => string;
        } & ((code: string, opts?: Record<string, unknown>) => string)
    ).js ?? (beautify as unknown as (code: string, opts?: Record<string, unknown>) => string);

export let sieve_sec: HTMLElement;
export let sieve_container: HTMLElement;
let saveButtonHome: { parent: Node; nextSibling: ChildNode | null } | null = null;
const editorResizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
        const pre = entry.target as AcePreElement;
        pre.env?.editor?.resize();
    }
});

const TOOLBAR_ACTIONS: Record<string, (e: MouseEvent) => void> = {
    "new-rule": () => SieveUI.add(),
    "delete-rules": () => SieveUI.remove(),
    "toggle-rules": () => SieveUI.disable(),
    "import-rules": () =>
        ImprtHandler(_("NAV_SIEVE"), (data, opts) =>
            SieveUI.load(data as Record<string, SieveRule>, opts)
        ),
    "export-rules": (e) => SieveUI.export(e),
    "copy-rules": (e) => SieveUI.export(e, null, true),
    "update-rules": () => SieveUI.update(),
    "show-details": () => {
        const tips = $("sieve_tips");
        if (tips) {
            tips.style.display = "none" === tips.style.display ? "block" : "none";
        }
    }
};

export const SieveUI = {
    loaded: false,
    lastClicked: null as number | null,
    lastXY: [] as number[],
    cntr: 0,
    sieve: {} as Record<string, SieveRule>,
    regexTestStrings: {} as Record<string, string>,
    search_f: null as unknown as SearchFieldElement,
    info_container: null as unknown as HTMLElement,
    init: function () {
        this.loaded = true;
        this.search_f = document.getElementById("sieve_search") as SearchFieldElement;
        this.info_container = sieve_sec.querySelector(".container_info") as HTMLElement;
        this.countRules();
        bindSearchInput(this.search_f, document.querySelector<HTMLElement>(".clear_search"), {
            onSearch: () => SieveUI.search(),
            onClear: () => {
                SieveUI.search_f.value = "";
                SieveUI.search();
            },
            onInput: () => SieveUI.updateFilterUrl(SieveUI.search_f.value),
            onEnter: () => {
                const visibles = document.querySelectorAll<SieveRuleElement>(
                    "#sieve_container > div:not(.hidden)"
                );
                if (visibles.length === 1) {
                    visibles[0].classList.toggle("opened");
                    if (!visibles[0].querySelector(".action_buttons")) SieveUI.genData(visibles[0]);
                } else if (visibles.length > 1) {
                    visibles[0].querySelector<HTMLElement>('[data-action="rule"]')?.click();
                }
            }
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
            if (
                !document.location.hash.startsWith("#sieve") ||
                (e.target as HTMLElement | null)?.closest("dialog")
            )
                return;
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
                const ruleNode = target.closest(
                    "#sieve_container > div"
                ) as SieveRuleElement | null;
                if (!ruleNode) return;
                let rname = (target.textContent || "").trim();
                if (
                    e.key === "Escape" &&
                    rname === "" &&
                    !ruleNode.rule &&
                    ruleNode.querySelector(":scope > [data-form]")?.textContent &&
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
                                        .querySelector('[data-action="rule"]')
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
            if (target?.closest("[data-name], [data-action='rule']")) {
                SieveUI.syncRuleDirty(
                    target.closest("#sieve_container > div") as SieveRuleElement | null
                );
            }
        });
        sieve_container.addEventListener("change", function (e: Event) {
            const target = e.target as HTMLElement | null;
            if (target?.closest("[data-name]")) {
                SieveUI.syncRuleDirty(
                    target.closest("#sieve_container > div") as SieveRuleElement | null
                );
            }
        });
        sieve_container.onmousedown = SieveUI.move;
        sieve_container.onclick = SieveUI.click;
        sieve_container.oncontextmenu = SieveUI.rightClick;
        const actionButtons = sieve_sec.querySelector(".action_buttons") as HTMLElement | null;
        if (actionButtons) {
            actionButtons.onclick = function (e: MouseEvent) {
                const action = (e.target as HTMLElement | null)?.dataset.action;
                if (action) TOOLBAR_ACTIONS[action]?.(e);
            };
        }
    },
    load: function (
        local_sieve?: Record<string, SieveRule>,
        options?: { clear?: boolean; overwrite?: boolean; ignoreChanges?: boolean }
    ) {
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
                    if (SieveUI.loaded && options?.ignoreChanges !== true) {
                        rule.dataset.uid = String(++SieveUI.cntr);
                        setDirty("sieve_rule_" + rule.dataset.uid, true);
                    }
                }
                if (sfrag.childNodes.length)
                    if (sieve_container.firstElementChild)
                        sieve_container.insertBefore(sfrag, sieve_container.firstElementChild);
                    else sieve_container.appendChild(sfrag);
            }
            if (SieveUI.loaded) {
                SieveUI.countRules();
                SieveUI.sieve = SieveUI.collectSieveRules();
            } else SieveUI.sieve = local_sieve;
            if (ignored_rules && ignored_rules.length)
                console.log(chrome.runtime.getManifest().name, "Ignored rules:", ignored_rules);
        } catch (ex) {
            console.error(ex);
        }
        if (!SieveUI.loaded) SieveUI.init();
    },
    markSaved: function (sieve: Record<string, SieveRule>) {
        SieveUI.sieve = sieve;
        sieve_container.querySelectorAll<SieveRuleElement>(":scope > div").forEach((ruleNode) => {
            const nameEl = ruleNode.querySelector('[data-action="rule"]');
            const currentName = (nameEl?.textContent || "").trim();
            if (currentName) ruleNode.rule = currentName;
            delete ruleNode.dataset.newRule;
            delete ruleNode.dataset.origRule;
        });
    },
    getTargetRules: function (
        explicit?: ArrayLike<SieveRuleElement> | null
    ): ArrayLike<SieveRuleElement> {
        if (explicit) return explicit;
        const selected = sieve_container.querySelectorAll<SieveRuleElement>("div.selected");
        if (selected.length) return selected;
        return sieve_container.querySelectorAll<SieveRuleElement>(":scope > div:not(.hidden)");
    },
    serializeRuleNode: function (
        ruleNode: SieveRuleElement,
        name: string,
        mutateDom: boolean
    ): SieveRule | null {
        const params = ruleNode.querySelectorAll<AcePreElement>("[data-name]");
        if (!params.length) {
            const lookupName = ruleNode.dataset.origRule || ruleNode.rule || "";
            const existing = SieveUI.sieve[lookupName];
            if (!existing) return null;
            const copy: SieveRule = { ...existing };
            if (ruleNode.classList.contains("disabled")) copy.off = 1;
            else delete copy.off;
            return copy;
        }
        const rule: SieveRule = {};
        if (ruleNode.classList.contains("disabled")) rule.off = 1;
        for (const param of params) {
            const fieldName = param.dataset.name;
            switch (fieldName) {
                case "useimg":
                    if (param.checked) rule[fieldName] = 1;
                    break;
                case "note": {
                    const trimmed = (param.value ?? "").trim();
                    if (mutateDom) param.value = trimmed;
                    rule[fieldName] = trimmed.replace(/\r\n?/g, "\n");
                    break;
                }
                case "link":
                case "url":
                case "res":
                case "img":
                case "to": {
                    if (mutateDom) param.style.outline = "";
                    const value = param.env?.editor?.getValue();
                    if (typeof value === "string" && value !== "") {
                        rule[fieldName] = value.replace(/\r\n?/g, "\n");
                    }
                    break;
                }
                case "link_dc":
                case "img_dc":
                case "link_loop":
                case "img_loop": {
                    const [target, flag] = fieldName.split("_") as ["link" | "img", "dc" | "loop"];
                    setRuleFlagBit(rule, target, flag, Boolean(param.checked));
                    break;
                }
            }
        }
        void name;
        rule.ci = 3; // for backward compatibility
        return rule;
    },
    collectSieveRules: function (): Record<string, SieveRule> {
        const output: Record<string, SieveRule> = {};
        const rules = sieve_sec.querySelectorAll<SieveRuleElement>("#sieve_container > div");
        for (const ruleNode of rules) {
            const nameEl = ruleNode.querySelector<HTMLElement>("[data-action='rule']");
            if (!nameEl) continue;
            const optName = normalizeRuleName(nameEl.textContent || "");
            if (!optName) continue;
            const rule = SieveUI.serializeRuleNode(ruleNode, optName, false);
            if (rule) output[optName] = rule;
        }
        return output;
    },
    prepareRules: function (): Record<string, SieveRule> | null {
        const ruleNames: string[] = [];
        const output: Record<string, SieveRule> = {};
        const rules = sieve_sec.querySelectorAll<SieveRuleElement>("#sieve_container > div");
        const hasNonEmptyField = (el: Element) => {
            const aceEl = el as AcePreElement;
            return aceEl.env?.editor?.getValue().trim() !== "" || (aceEl.value ?? "").trim() !== "";
        };
        const focusRuleError = (
            ruleNode: SieveRuleElement,
            message: string,
            scrollTarget: HTMLElement = ruleNode
        ) => {
            ruleNode.classList.remove("hidden");
            ruleNode.classList.add("opened");
            if (!ruleNode.querySelector(".action_buttons")) SieveUI.genData(ruleNode);
            scrollTarget.scrollIntoView({ block: "center" });
            alert(message);
        };
        for (const ruleNode of rules) {
            const nameEl = ruleNode.querySelector<HTMLElement>("[data-action='rule']");
            if (!nameEl) continue;
            const optName = normalizeRuleName(nameEl.textContent || "");
            nameEl.textContent = optName;
            const params = ruleNode.querySelectorAll<AcePreElement>("[data-name]");
            let hasMatch = false;
            if (!params.length) {
                const lookupName = ruleNode.dataset.origRule || ruleNode.rule || "";
                const existing = SieveUI.sieve[lookupName];
                hasMatch = Boolean(existing && (existing.link || existing.img));
            } else {
                for (const param of params) {
                    if (param.dataset.name === "link" || param.dataset.name === "img") {
                        const val = param.env?.editor?.getValue();
                        if (typeof val === "string" && val.trim() !== "") {
                            hasMatch = true;
                            break;
                        }
                    }
                }
            }
            if (!optName && !hasMatch) {
                focusRuleError(ruleNode, _("SIV_ERR_EMPTYRULE"));
                nameEl.contentEditable = "true";
                nameEl.focus();
                return null;
            }
            const form = ruleNode.querySelector(":scope > [data-form]");
            if (
                !optName &&
                (!form?.textContent?.trim() ||
                    [...ruleNode.querySelectorAll('input[type="text"], textarea, pre')].some(
                        hasNonEmptyField
                    ))
            ) {
                alert(_("SIV_ERR_EMPTYNAME"));
                nameEl.contentEditable = "true";
                nameEl.focus();
                return null;
            }
            ruleNames.push(optName);
        }
        const dupes = findDuplicateRuleNames(ruleNames);
        if (dupes.length) {
            alert(_("SIV_ERR_DUPENAME"));
            SieveUI.search_f.value = dupes.join("|");
            SieveUI.search();
            return null;
        }
        for (const ruleNode of rules) {
            const optName = ruleNode.querySelector("[data-action='rule']")?.textContent;
            if (!optName) continue;
            const rule = SieveUI.serializeRuleNode(ruleNode, optName, true);
            if (!rule || !(rule.link || rule.img)) {
                focusRuleError(ruleNode, _("SIV_ERR_MISSINGFIELDS"));
                return null;
            }
            const params = ruleNode.querySelectorAll<AcePreElement>("[data-name]");
            for (const param of params) {
                const fieldName = param.dataset.name;
                if (
                    fieldName !== "link" &&
                    fieldName !== "url" &&
                    fieldName !== "res" &&
                    fieldName !== "img"
                ) {
                    continue;
                }
                const normalized = rule[fieldName];
                if (typeof normalized === "string" && normalized && !normalized.startsWith(":")) {
                    const check = validateRegexPattern(normalized);
                    if (!check.valid) {
                        param.style.outline = "2px solid #e53935";
                        focusRuleError(
                            ruleNode,
                            `Invalid "${fieldName}" in rule "${optName}":\n${check.error}`,
                            param
                        );
                        param.env?.editor?.focus();
                        return null;
                    }
                }
            }
            output[optName] = rule;
        }
        return output;
    },
    countRules: function (msg?: string) {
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
    genData: function (container: SieveRuleElement, data?: SieveRule) {
        const header = container.querySelector(":scope > .rule-header") as HTMLElement | null;
        if (!header || header.querySelector(":scope > .action_buttons")) return;
        ++this.cntr;
        const formContainer = container.querySelector(":scope > [data-form]") as HTMLElement;
        const idSuffix = "[" + this.cntr + "]";
        const sd: SieveRule =
            data || (container.rule ? this.sieve[container.rule] : undefined) || {};

        buildNodes(header, [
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

        const ruleFieldLine = (name: string, label: string, cls: string, withFlags = false) => ({
            tag: "div",
            attrs: { class: "rule_line" },
            nodes: [
                { tag: "label", nodes: [label] },
                {
                    tag: "div",
                    attrs: { class: "regex-editor-field" },
                    nodes: [
                        {
                            tag: "pre",
                            attrs: { "data-name": name, placeholder: name, class: cls }
                        }
                    ]
                },
                ...(withFlags
                    ? [
                          {
                              tag: "input",
                              attrs: {
                                  type: "checkbox",
                                  id: `${name}_dc`,
                                  "data-name": `${name}_dc`
                              }
                          },
                          { tag: "label", attrs: { class: "checkbox" } },
                          {
                              tag: "input",
                              attrs: {
                                  type: "checkbox",
                                  id: `${name}_loop`,
                                  "data-name": `${name}_loop`
                              }
                          },
                          { tag: "label", attrs: { class: "checkbox" } }
                      ]
                    : [])
            ]
        });
        buildNodes(formContainer, [
            ruleFieldLine("link", "Link:", "tar_small", true),
            ruleFieldLine("url", "Url:", "tar_small"),
            ruleFieldLine("res", "Res:", "tar_code"),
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
            ruleFieldLine("img", "Img:", "tar_small", true),
            ruleFieldLine("to", "To:", "tar_code"),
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
            AcePreElement & HTMLInputElement & HTMLTextAreaElement
        >("input, textarea, [data-name]");
        for (const el of vals) {
            if (el.id?.includes("_")) {
                const inp_name = el.id.split("_");
                el.checked = hasRuleFlag(sd, inp_name[0], inp_name[1]);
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
                    ...ACE_BASE_OPTIONS,
                    mode: !isCode ? "ace/mode/regex" : "ace/mode/javascript",
                    animatedScroll: true,
                    showGutter: isCode,
                    highlightActiveLine: !small,
                    value: value,
                    indentedSoftWrap: isCode,
                    enableSnippets: true,
                    enableLiveAutocompletion: !small
                });
                editor.session.setOptions({
                    wrap: true,
                    wrapMethod: isCode ? "code" : "text"
                });
                editor.renderer.setScrollMargin(4, 4, 0, 0);
                editor.setKeyboardHandler("ace/keyboard/vscode");

                const textArea = el.querySelector<HTMLTextAreaElement>(":scope > textarea");
                if (textArea) {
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
                editorResizeObserver.observe(el);
                if (!isCode) SieveUI.setupRegexTest(el, editor);
            } else if (el.dataset.name) {
                if (el.type === "checkbox") {
                    el.checked = !!sd[el.dataset.name];
                } else if (sd[el.dataset.name]) {
                    el.value = String(sd[el.dataset.name] || "");
                }
            }
        }
    },
    genEntry: function (name?: string, data?: SieveRule, open?: boolean): SieveRuleElement {
        const container = document.createElement("div") as SieveRuleElement;
        if (data?.off) container.classList.add("disabled");
        if (open) container.classList.add("opened");
        container.rule = name;
        buildNodes(container, [
            {
                tag: "div",
                attrs: { class: "rule-header" },
                nodes: [{ tag: "span", attrs: { "data-action": "rule" } }]
            },
            { tag: "div", attrs: { "data-form": "1" } }
        ]);
        const nameEl = container.querySelector(":scope > .rule-header > span");
        if (name && nameEl) nameEl.textContent = name;
        if (open) this.genData(container, data);
        return container;
    },
    clearRuleDirty: function (ruleNode: SieveRuleElement | null | undefined) {
        if (!ruleNode?.dataset?.uid) return;
        setDirty("sieve_rule_" + ruleNode.dataset.uid, false);
    },
    syncRuleDirty: function (ruleNode: SieveRuleElement | null | undefined) {
        if (!ruleNode) return;
        if (!ruleNode.dataset.uid) ruleNode.dataset.uid = String(++this.cntr);
        const key = "sieve_rule_" + ruleNode.dataset.uid;
        const nameEl = ruleNode.querySelector('[data-action="rule"]');
        const name = (nameEl?.textContent || "").trim();
        const isNew = ruleNode.dataset.newRule === "1";
        const savedName = isNew ? "" : ruleNode.dataset.origRule || ruleNode.rule || "";
        const cfgSieve =
            cfg?.sieve && typeof cfg.sieve === "object"
                ? (cfg.sieve as Record<string, SieveRule>)
                : null;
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

        setDirty(key, isDirty);
    },
    add: function () {
        const entry = this.genEntry();
        entry.dataset.newRule = "1";
        entry.dataset.uid = String(++this.cntr);
        sieve_container.insertBefore(entry, sieve_container.firstElementChild);
        const rd = sieve_container.firstElementChild as SieveRuleElement;
        const rd_fc = rd.querySelector<HTMLElement>("[data-action='rule']");
        rd_fc?.click();
        rd.querySelector<HTMLElement>('[data-action="rename"]')?.click();
        this.countRules();
    },
    select: function (type: "add" | "remove", i?: number, until?: number) {
        let start = i || 0;
        const end = until || sieve_container.childElementCount;
        for (; start < end; ++start) {
            const cl = sieve_container.children[start].classList;
            if (!cl.contains("hidden")) cl[type]("selected");
        }
    },
    click: function (e: MouseEvent) {
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        const action = target?.dataset?.action;
        if (!target || !action || e.button !== 0) return;

        if (action === "rule") {
            const ruleNode = target.closest("#sieve_container > div") as SieveRuleElement | null;
            if (!ruleNode) return;
            if (e.shiftKey && SieveUI.lastClicked !== null) {
                let child: Element | null = ruleNode;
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
                let child: Element | null = ruleNode;
                while ((child = child.previousElementSibling)) SieveUI.lastClicked++;
                ruleNode.classList.toggle("selected");
                e.preventDefault();
            } else if (
                !target.isContentEditable &&
                (!e.clientX || Math.abs(SieveUI.lastXY[0] - e.clientX) < 4) &&
                (!e.clientY || Math.abs(SieveUI.lastXY[1] - e.clientY) < 4)
            ) {
                if (ruleNode.classList.contains("fullscreen")) {
                    SieveUI.toggleFullscreen(ruleNode, false);
                }
                ruleNode.classList.toggle("opened");
                if (!ruleNode.querySelector(".action_buttons")) SieveUI.genData(ruleNode);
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
    toggleFullscreen: function (ruleNode: SieveRuleElement | null, expanded?: boolean) {
        if (!ruleNode) return;
        const isExpanded =
            typeof expanded === "boolean" ? expanded : !ruleNode.classList.contains("fullscreen");
        ruleNode.classList.toggle("fullscreen", isExpanded);
        document.documentElement.classList.toggle("sieve-fullscreen", isExpanded);

        const saveButton = $("save_button");
        if (saveButton) {
            if (isExpanded) {
                if (!saveButtonHome && saveButton.parentNode) {
                    saveButtonHome = {
                        parent: saveButton.parentNode,
                        nextSibling: saveButton.nextSibling
                    };
                }
                ruleNode.querySelector(".action_buttons")?.appendChild(saveButton);
            } else if (saveButtonHome) {
                saveButtonHome.parent.insertBefore(saveButton, saveButtonHome.nextSibling);
                saveButtonHome = null;
            }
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
    fitFullscreenEditors: function (ruleNode: SieveRuleElement | null) {
        if (!ruleNode?.classList.contains("fullscreen")) return;
        ruleNode.querySelectorAll<AcePreElement>(".ace_editor").forEach((pre) => {
            const editor = pre.env?.editor;
            if (!editor) return;
            this.fitEditor(pre, editor, Math.floor(window.innerHeight * 0.5));
        });
    },
    setupRegexTest: function (pre: AcePreElement, editor: AceEditorLike) {
        setupRegexTestButton(pre, editor, {
            translate: _,
            onOpen: (targetPre, targetEditor) => SieveUI.openRegexTest(targetPre, targetEditor)
        });
    },
    openRegexTest: function (pre: AcePreElement, editor: AceEditorLike) {
        openRegexTestDialog(pre, editor, {
            regexTestStrings: SieveUI.regexTestStrings,
            translate: _,
            onDirty: (ruleNode) => SieveUI.syncRuleDirty(ruleNode as SieveRuleElement | null)
        });
    },
    fitEditor: function (pre: AcePreElement, editor: AceEditorLike, maximum?: number) {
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
    move: function (e: MouseEvent) {
        startRuleDrag(e, {
            container: sieve_container,
            setLastXY: (xy) => {
                SieveUI.lastXY = xy;
            },
            getLastXY: () => SieveUI.lastXY,
            onOrderChanged: () => {
                setDirty("sieve_order", true);
            }
        });
    },
    export: function (
        event?: Event | Record<string, unknown>,
        rules?: ArrayLike<SieveRuleElement> | null,
        copy?: boolean
    ) {
        if (!sieve_container.childElementCount) return;
        const selected = SieveUI.getTargetRules(rules);
        const sieve = SieveUI.collectSieveRules();
        const getRuleName = (node: SieveRuleElement) =>
            normalizeRuleName(
                node.querySelector("[data-action='rule']")?.textContent || node.rule || ""
            );
        const selectedNames = Array.from(selected, getRuleName);
        const exported = serializeRuleExport(sieve, selectedNames);
        if (exported) {
            if (copy) {
                navigator.clipboard.writeText(exported.json).catch((err) => {
                    console.error("Failed to copy to clipboard:", err);
                    alert("Failed to copy to clipboard.");
                });
            } else {
                const keyEv = event as KeyboardEvent | MouseEvent | undefined;
                download(
                    exported.json,
                    `Imagus_${exported.fileStem}.json`,
                    Boolean(keyEv?.ctrlKey || keyEv?.metaKey)
                );
            }
        }
    },
    disable: function (rules?: ArrayLike<SieveRuleElement>) {
        const list = SieveUI.getTargetRules(rules);
        for (let index = 0; index < list.length; ++index) {
            list[index].classList.toggle("disabled");
            list[index].classList.remove("selected");
            SieveUI.syncRuleDirty(list[index]);
        }
    },
    remove: function (rules?: ArrayLike<SieveRuleElement>) {
        let list = SieveUI.getTargetRules(rules);
        if (!rules && !sieve_container.querySelector("div.selected")) {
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
            clearDirtyByPrefix("sieve_rule_");
            sieve_container.textContent = "";
        }
        if (removedSavedRule) setDirty("sieve_remove", true);
        this.countRules();
    },
    rightClick: function (e: MouseEvent) {
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        const action = target?.dataset?.action;

        const ruleNode = target?.closest("#sieve_container > div") as SieveRuleElement | null;
        if (action === "rule" && ruleNode) {
            e.preventDefault();
            document.getSelection()?.removeAllRanges();
            if (e.shiftKey) {
                SieveUI.disable([ruleNode]);
            } else if (e.ctrlKey || e.metaKey) {
                SieveUI.remove([ruleNode]);
            } else if (e.altKey) {
                SieveUI.export(e, [ruleNode]);
            } else {
                SieveUI.renameRule(ruleNode);
            }
        }
    },
    renameRule: function (ruleNode: SieveRuleElement) {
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
    formatEditor: function (pre: AcePreElement | null) {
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
    flashAction: function (ruleNode: Element | null | undefined, action: string) {
        const button = ruleNode?.querySelector<HTMLElement>(
            `.action_buttons [data-action="${action}"]`
        );
        if (!button) return;
        restartAnimation(button, "action-flash");
        button.addEventListener("animationend", () => button.classList.remove("action-flash"), {
            once: true
        });
    },

    openSiteRule: function (domain: string, expand?: boolean) {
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
            if (!rule.querySelector(".action_buttons")) this.genData(rule);
        }
        if (expand) this.toggleFullscreen(rule, true);
    },

    updateFilterUrl: function (filter: string) {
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
            const rawStr = SieveUI.search_f.value;
            SieveUI.updateFilterUrl(rawStr);
            const query = parseRuleSearchQuery(rawStr);

            const list = sieve_container.children;
            let itemIdx = list.length;

            while (itemIdx--) {
                const item = list[itemIdx] as SieveRuleElement;
                const name = item.querySelector("[data-action='rule']")?.textContent;
                if (name) {
                    const cfgSieve =
                        cfg.sieve && typeof cfg.sieve === "object"
                            ? (cfg.sieve as Record<string, SieveRule>)
                            : undefined;
                    const rule: SieveRule =
                        SieveUI.sieve[item.dataset.origRule || item.rule || name] ||
                        cfgSieve?.[name] ||
                        {};
                    const matched = matchesRuleSearch(name, rule, query);
                    item.classList[matched ? "remove" : "add"]("hidden");
                }
            }
            if (/^\d+$/.test(query.body)) {
                sieve_container
                    .querySelectorAll(":scope > div:not(.disabled)")
                    ?.[parseInt(query.body, 10)]?.classList.remove("hidden");
            }
            SieveUI.countRules();
            const clearBtn = document.querySelector<HTMLElement>(".clear_search");
            if (clearBtn) clearBtn.style.visibility = query.body ? "visible" : "hidden";
            SieveUI.search_f.style.color = "";
        } catch (error) {
            console.error(error);
            SieveUI.search_f.style.color = "red";
        }
    },

    update: async function () {
        if ($("save_button")?.classList.contains("alert")) {
            alert(_("SAVE_ALERT"));
            return;
        }

        if (!cfg.sieve || !Object.keys(cfg.sieve).length || confirm(_("SIV_UPDALERT"))) {
            sieve_container.textContent = "";
            SieveUI.countRules("LOADING");
            const res = await updateSieve({
                manifestName: chrome.runtime.getManifest().name,
                updatePrefs: async (prefs) => {
                    if (prefs?.sieve !== undefined) {
                        await storage.set({ sieve: prefs.sieve });
                    }
                }
            });
            if (res?.updated_sieve) {
                SieveUI.load(res.updated_sieve as Record<string, SieveRule>, {
                    ignoreChanges: true
                });
            } else if (res?.error) {
                alert(res.error);
                SieveUI.load((cfg.sieve || {}) as Record<string, SieveRule>);
            } else {
                SieveUI.load((cfg.sieve || {}) as Record<string, SieveRule>);
            }
            await readCfg();
        }
    }
};
