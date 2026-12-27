"use strict";

import { buildNodes } from "../../common/app.ts";
import { element } from "../dom-helpers.ts";
import type { AceEditorLike, AcePreElement, AceStatic, SieveRuleElement } from "./sieve-types.ts";

declare const ace: AceStatic;

export const ACE_BASE_OPTIONS: Record<string, unknown> = {
    theme: "ace/theme/chrome",
    useWorker: false,
    selectionStyle: "text",
    wrap: true,
    cursorStyle: "slim",
    printMargin: false,
    tabSize: 2,
    enableBasicAutocompletion: true
};

export interface RegexTesterDeps {
    regexTestStrings: Record<string, string>;
    translate: (key: string) => string;
    onDirty: (ruleNode: HTMLElement | null) => void;
    onOpen: (pre: AcePreElement, editor: AceEditorLike) => void;
}

export function setupRegexTest(
    pre: AcePreElement,
    editor: AceEditorLike,
    { translate, onOpen }: Pick<RegexTesterDeps, "translate" | "onOpen">
): void {
    let button = pre.parentElement?.querySelector<HTMLElement>(":scope > .regex-test-button");
    if (!button && pre.parentElement) {
        button = element("button", {
            type: "button",
            className: "regex-test-button",
            title: translate("SIV_TEST_REGEX"),
            "aria-label": translate("SIV_TEST_REGEX"),
            text: ".*"
        });
        pre.parentElement.append(button);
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
    { regexTestStrings, translate, onDirty }: Omit<RegexTesterDeps, "onOpen">
): void {
    const regexField = element("pre", { className: "regex-test-pattern" });
    const testField = element("textarea", { className: "regex-test-input" });
    const results = element("div", { className: "regex-test-results", "aria-live": "polite" });
    const applyButton = element("button", {
        type: "button",
        className: "regex-test-apply",
        text: translate("SIV_APPLY")
    });
    const closeButton = element("button", {
        type: "button",
        className: "regex-test-cancel",
        text: translate("SIV_CANCEL")
    });
    const dialog = element("dialog", { className: "regex-test-dialog" }, [
        element("div", { className: "regex-test-header" }, [
            element("h3", { text: translate("SIV_TEST_REGEX") }),
            element("div", { className: "regex-test-buttons" }, [applyButton, closeButton])
        ]),
        element("label", {}, [translate("SIV_REGEX"), regexField]),
        element("label", {}, [translate("SIV_TEST_STRING"), testField]),
        results
    ]);
    document.body.append(dialog);

    const fieldName = pre.dataset.name;
    const opened = pre.closest(".opened") as SieveRuleElement | null;
    const testKey = `${opened?.rule || ""}|${fieldName}`;
    testField.value = regexTestStrings[testKey] || "";

    const regexEditor = ace.edit(regexField, {
        ...ACE_BASE_OPTIONS,
        mode: "ace/mode/regex",
        showGutter: false,
        highlightActiveLine: true,
        value: editor.getValue(),
        enableLiveAutocompletion: true
    });
    regexEditor.session.setOptions({
        wrap: true,
        wrapMethod: "text"
    });
    regexEditor.setKeyboardHandler("ace/keyboard/vscode");

    dialog.showModal();

    const closeDialog = function () {
        regexTestStrings[testKey] = testField.value;
        regexEditor.destroy();
        dialog.close();
    };

    const runTest = function () {
        results.textContent = "";
        const pattern = regexEditor.getValue();
        const testStrings = testField.value.split(/\r\n|\r|\n/);

        let regex: RegExp;
        try {
            regex = new RegExp(pattern, "gi");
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
            onDirty(opened);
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
    const isOutsideDialog = (event: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
        );
    };
    dialog.addEventListener("pointerdown", function (event) {
        backdropPressed = isOutsideDialog(event);
    });
    dialog.addEventListener("pointerup", function (event) {
        if (!backdropPressed) return;
        if (isOutsideDialog(event)) closeDialog();
        backdropPressed = false;
    });

    regexEditor.resize();
    regexEditor.focus();
    runTest();
}
