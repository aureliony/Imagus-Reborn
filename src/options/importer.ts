"use strict";

import { $, _, color_trans, input_changes, syncSaveAlert } from "./dom-helpers.ts";
import type { OptionDataHandler } from "./dom-helpers.ts";

export interface ImporterElement extends HTMLElement {
    data_handler?: OptionDataHandler;
    visible?: (show?: boolean | Event) => void;
    ondata?: (data: unknown, button: HTMLElement) => void;
    readfile?: (file: File) => void;
}

export const ImprtHandler = function (
    caption: string,
    data_handler: OptionDataHandler,
    hide_opts?: { clear?: boolean | number; overwrite?: boolean | number }
): void {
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
