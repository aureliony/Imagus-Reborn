"use strict";

import { $, _, color_trans, input_changes, syncSaveAlert } from "./dom-helpers.ts";
import type { OptionDataHandler } from "./dom-helpers.ts";

let activeHandler: OptionDataHandler | null = null;
let initialized = false;

export const ImprtHandler = function (
    caption: string,
    data_handler: OptionDataHandler,
    hide_opts?: { clear?: boolean | number; overwrite?: boolean | number }
): void {
    const importer = $("importer");
    if (!importer) return;
    const textArea = importer.querySelector("textarea") as HTMLTextAreaElement;
    const clearChk = $("impr_chk_clear") as HTMLInputElement;
    const overwriteChk = $("impr_chk_overwrite") as HTMLInputElement;

    const setVisible = (show?: boolean | Event) => {
        importer.style.display = show === true ? "block" : "none";
        if (show === true) textArea.focus();
    };

    if (activeHandler !== data_handler) {
        activeHandler = data_handler;
        textArea.value = "";
        if (importer.firstElementChild) {
            importer.firstElementChild.textContent = caption + " - " + _("IMPR_IMPORT");
        }
        const opts = hide_opts || {};
        if (clearChk.parentElement) {
            clearChk.parentElement.style.display = opts.clear ? "none" : "";
        }
        if (overwriteChk.parentElement) {
            overwriteChk.parentElement.style.display = opts.overwrite ? "none" : "";
        }
        clearChk.checked = overwriteChk.checked = false;
        overwriteChk.disabled = false;
        const lastEl = overwriteChk.parentElement?.lastElementChild as HTMLElement | null;
        if (lastEl) lastEl.style.color = "";
    }

    if (initialized) {
        setVisible(true);
        return;
    }
    initialized = true;

    const imprt_file = $("imprt_file") as HTMLInputElement;
    clearChk.onchange = function () {
        overwriteChk.disabled = clearChk.checked;
        if (clearChk.checked) overwriteChk.checked = false;
        const lastEl = overwriteChk.parentElement?.lastElementChild as HTMLElement | null;
        if (lastEl) lastEl.style.color = clearChk.checked ? "silver" : "";
    };
    const closeBtn = importer.querySelector("b");
    if (closeBtn) closeBtn.onclick = setVisible;

    const handleData = (data: unknown, button: HTMLElement) => {
        const options = { clear: clearChk.checked, overwrite: overwriteChk.checked };
        if (activeHandler?.(data, options) === false) color_trans(button, "red");
        else {
            setVisible(false);
            input_changes["import_data"] = true;
            syncSaveAlert();
        }
    };

    const readFile = async (file: File) => {
        if (file.size > 5242880) {
            color_trans(imprt_file.parentElement, "red");
            return;
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(await file.text());
        } catch {
            color_trans(imprt_file.parentElement, "red");
            alert(_("INVALIDFORMAT"));
            return;
        }
        if (imprt_file.parentElement) handleData(parsed, imprt_file.parentElement);
    };

    imprt_file.onchange = function () {
        if (imprt_file.files?.[0]) void readFile(imprt_file.files[0]);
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
        if (e.dataTransfer?.files.length) void readFile(e.dataTransfer.files[0]);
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
                }
                val = JSON.parse(raw);
            } catch (ex: unknown) {
                const msg = ex instanceof Error ? ex.message : _("INVALIDFORMAT");
                alert(msg || _("INVALIDFORMAT"));
                color_trans(textBtn, "red");
                textArea.disabled = false;
                return;
            }
            handleData(val, textBtn);
        };
    }
    document.addEventListener("mousedown", function (e: MouseEvent) {
        const target = e.target as HTMLElement | null;
        if (!target?.closest("#importer, [data-action]")) setVisible(false);
    });
    document.addEventListener("keydown", function (e: KeyboardEvent) {
        if (e.key === "Escape") setVisible(false);
    });
    textArea.onkeydown = function (e: KeyboardEvent) {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            $("imprt_text")?.click();
        } else if (e.code === "KeyR" && e.altKey) {
            e.preventDefault();
            overwriteChk.checked = !overwriteChk.checked;
        } else if (e.code === "KeyC" && e.altKey) {
            e.preventDefault();
            clearChk.checked = !clearChk.checked;
        }
    };
    setVisible(true);
};
