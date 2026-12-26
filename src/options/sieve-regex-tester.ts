"use strict";

import { buildNodes } from "../common/app.ts";
import type { AceEditorLike, AcePreElement, AceStatic, SieveRuleElement } from "./sieve-types.ts";

declare const ace: AceStatic;

export interface RegexTesterDeps {
    regexTestStrings: Record<string, string>;
    translate: (key: string) => string;
    onValueChange: (event: Event) => void;
    onOpen: (pre: AcePreElement, editor: AceEditorLike) => void;
}

export function setupRegexTest(
    pre: AcePreElement,
    editor: AceEditorLike,
    { translate, onOpen }: Pick<RegexTesterDeps, "translate" | "onOpen">
): void {
    let button = pre.parentElement?.querySelector<HTMLElement>(":scope > .regex-test-button");
    if (!button && pre.parentElement) {
        buildNodes(pre.parentElement, [
            {
                tag: "button",
                attrs: {
                    type: "button",
                    class: "regex-test-button",
                    title: translate("SIV_TEST_REGEX"),
                    "aria-label": translate("SIV_TEST_REGEX")
                },
                text: ".*"
            }
        ]);
        button = pre.parentElement.querySelector<HTMLElement>(":scope > .regex-test-button");
    }
    if (button) {
        button.onclick = function (event: MouseEvent) {
            event.preventDefault();
            event.stopPropagation();
            onOpen(pre, editor);
        };
    }
}

export function openRegexTest(
    pre: AcePreElement,
    editor: AceEditorLike,
    { regexTestStrings, translate, onValueChange }: Omit<RegexTesterDeps, "onOpen">
): void {
    buildNodes(document.body, [
        {
            tag: "dialog",
            attrs: { class: "regex-test-dialog" },
            nodes: [
                {
                    tag: "div",
                    attrs: { class: "regex-test-header" },
                    nodes: [
                        { tag: "h3", text: translate("SIV_TEST_REGEX") },
                        {
                            tag: "div",
                            attrs: { class: "regex-test-buttons" },
                            nodes: [
                                {
                                    tag: "button",
                                    attrs: { type: "button", class: "regex-test-apply" },
                                    text: translate("SIV_APPLY")
                                },
                                {
                                    tag: "button",
                                    attrs: { type: "button", class: "regex-test-cancel" },
                                    text: translate("SIV_CANCEL")
                                }
                            ]
                        }
                    ]
                },
                {
                    tag: "label",
                    nodes: [
                        translate("SIV_REGEX"),
                        { tag: "pre", attrs: { class: "regex-test-pattern" } }
                    ]
                },
                {
                    tag: "label",
                    nodes: [
                        translate("SIV_TEST_STRING"),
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
    testField.value = regexTestStrings[testKey] || "";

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
        regexTestStrings[testKey] = testField.value;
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
                    text: translate("SIV_INVALID_REGEX") + ": " + msg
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
                status.textContent = translate("SIV_NO_MATCH");
            } else {
                status.textContent = translate("SIV_MATCH") + ` (${matches.length})`;
                const matchNodes: Array<{
                    tag: string;
                    attrs: { class: string };
                    text: string;
                }> = [];
                matches.forEach(function (item) {
                    let matchText = item[0]
                        ? `${translate("SIV_MATCHED_TEXT")}: ${item[0]}`
                        : translate("SIV_MATCHED_EMPTY");
                    if (item.length > 1) {
                        matchText +=
                            "\n" +
                            item
                                .slice(1)
                                .map(function (group, groupIndex) {
                                    return `${translate("SIV_GROUP")} ${groupIndex + 1}: ${group === undefined ? translate("SIV_UNDEFINED") : group}`;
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
}
