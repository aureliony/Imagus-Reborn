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
import { app, cfg, buildNodes, readCfg, sendCommand } from "../common/app.ts";
import {
    input_changes,
    $,
    _,
    color_trans,
    download,
    onValueChange,
    registerRuleDirtySync,
    restartAnimation,
    syncSaveAlert
} from "./dom-helpers.ts";
import { ImprtHandler } from "./importer.ts";
import { hasRuleFlag, setRuleFlagBit } from "./sieve_flags.ts";
import { startRuleDrag } from "./sieve-drag.ts";
import {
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
import type { RawSieveRule } from "../types/config.ts";
import type {
    AceEditorLike,
    AcePreElement,
    AceStatic,
    SaveButtonClone,
    SieveRuleElement
} from "./sieve-types.ts";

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
        registerRuleDirtySync((ruleNode) => SieveUI.syncRuleDirty(ruleNode as SieveRuleElement));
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
    load: function (
        local_sieve?: Record<string, SieveRule>,
        options?: { clear?: boolean; overwrite?: boolean }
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
    prepareRules: function (ignore_dupes?: boolean): Record<string, SieveRule> | null {
        const ruleNames: string[] = [];
        const output: Record<string, SieveRule> = {};
        const rules = sieve_sec.querySelectorAll<SieveRuleElement>("#sieve_container > div");
        const some_func = function (el: Element) {
            const aceEl = el as AcePreElement;
            return aceEl.env?.editor?.getValue().trim() !== "" || (aceEl.value ?? "").trim() !== "";
        };
        for (let ruleIdx = 0; ruleIdx < rules.length; ++ruleIdx) {
            const rule = rules[ruleIdx].querySelector<HTMLElement>(":scope > [data-action='rule']");
            if (!rule) continue;
            const opt_name = normalizeRuleName(rule.textContent || "");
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
            ruleNames.push(opt_name);
        }
        if (!ignore_dupes) {
            const dupes = findDuplicateRuleNames(ruleNames);
            if (dupes.length) {
                alert(_("SIV_ERR_DUPENAME"));
                SieveUI.search_f.value = dupes.join("|");
                SieveUI.search();
                return null;
            }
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
                                const check = validateRegexPattern(normalized);
                                if (!check.valid) {
                                    rules[ruleIdx].classList.remove("hidden");
                                    rules[ruleIdx].classList.add("opened");
                                    params[paramIdx].style.outline = "2px solid #e53935";
                                    params[paramIdx].scrollIntoView({ block: "center" });
                                    alert(
                                        `Invalid "${name}" in rule "${opt_name}":\n${check.error}`
                                    );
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
                el.defChecked = el.checked = hasRuleFlag(sd, inp_name[0], inp_name[1]);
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
    genEntry: function (name?: string, data?: SieveRule, open?: boolean): SieveRuleElement {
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
    clearRuleDirty: function (ruleNode: SieveRuleElement | null | undefined) {
        if (!ruleNode?.dataset?.uid) return;
        delete input_changes["sieve_rule_" + ruleNode.dataset.uid];
        syncSaveAlert();
    },
    syncRuleDirty: function (ruleNode: SieveRuleElement | null | undefined) {
        if (!ruleNode) return;
        if (!ruleNode.dataset.uid) ruleNode.dataset.uid = String(++this.cntr);
        const key = "sieve_rule_" + ruleNode.dataset.uid;
        const nameEl = ruleNode.querySelector(':scope > [data-action="rule"]');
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
    toggleFullscreen: function (ruleNode: SieveRuleElement | null, expanded?: boolean) {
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
    fitFullscreenEditors: function (ruleNode: SieveRuleElement | null) {
        if (!ruleNode?.classList.contains("fullscreen")) return;
        ruleNode.querySelectorAll<AcePreElement>(".ace_editor").forEach((pre) => {
            const editor = pre.env?.editor;
            if (!editor) return;
            this.fitEditor(pre, editor, Math.floor(window.innerHeight * 0.5));
        });
    },
    setupResizeHandle: function (pre: AcePreElement, editor: AceEditorLike) {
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
            onValueChange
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
                input_changes["sieve_order"] = true;
                syncSaveAlert();
            }
        });
    },
    export: function (
        event?: Event | Record<string, unknown>,
        rules?: ArrayLike<SieveRuleElement> | null,
        copy?: boolean
    ) {
        if (!sieve_container.childElementCount) return;
        let selected: ArrayLike<SieveRuleElement> =
            rules || sieve_container.querySelectorAll<SieveRuleElement>("div.selected");
        const sieve = SieveUI.prepareRules(true);

        if (!selected?.length) {
            selected = sieve_container.querySelectorAll<SieveRuleElement>(
                ":scope > div:not(.hidden)"
            );
        }

        if (!sieve) return;
        const getRuleName = (node: SieveRuleElement) =>
            normalizeRuleName(
                node.querySelector(":scope > [data-action='rule']")?.textContent || node.rule || ""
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
    remove: function (rules?: ArrayLike<SieveRuleElement>) {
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
    rightClick: function (e: MouseEvent) {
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
            if (!rule.querySelector(":scope > .action_buttons")) this.genData(rule);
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

    update: async function (local?: boolean) {
        if ($("save_button")?.classList.contains("alert")) {
            alert(_("SAVE_ALERT"));
            return;
        }

        if (local || !cfg.sieve || !Object.keys(cfg.sieve).length || confirm(_("SIV_UPDALERT"))) {
            sieve_container.textContent = "";
            SieveUI.countRules("LOADING");
            const res = await sendCommand({ cmd: "update_sieve", local: !!local });
            if (res?.updated_sieve) {
                SieveUI.load(res.updated_sieve as Record<string, SieveRule>);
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
