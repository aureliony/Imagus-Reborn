"use strict";

import { app, cfg, buildNodes, readCfg, platform } from "../common/app.ts";
import { ShortcutEditor } from "./shortcuts.ts";
import { SieveUI } from "./SieveUI.ts";
import { parseNumericField } from "./numeric.ts";
import {
    $,
    _,
    color_trans,
    download,
    getFieldValue,
    hasUnsavedChanges,
    input_changes,
    onValueChange,
    processLNG,
    syncSaveAlert
} from "./dom-helpers.ts";
import type { LngNode, TrackedFieldElement } from "./dom-helpers.ts";
import { ImprtHandler } from "./importer.ts";
import {
    formatGrantEntries,
    formatPrefSnapshot,
    formatSendToHosts,
    getDefaultSelectIndex,
    parseGrantEntries,
    parseSendToHosts
} from "./prefs-io.ts";
import type { GrantRecord } from "./prefs-io.ts";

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

const fill_output = function (e: Event | HTMLInputElement) {
    const input = ("target" in e && e.target ? e.target : e) as HTMLInputElement;
    const op = input.previousElementSibling as HTMLElement | null;
    if (!op) return;
    op.textContent = op.dataset["as_percent"]
        ? String(parseInt(String(Number(input.value) * 100), 10))
        : input.value;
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
        else if (el.type && /^SELECT/i.test(el.type)) {
            el.selectedIndex = getDefaultSelectIndex(el);
        } else {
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
    const prefs: Record<string, unknown> = {};
    const cfgRecord = cfg as unknown as Record<string, unknown>;
    while (fieldIdx--) {
        const fld = fields[fieldIdx];
        if (fld.disabled || fld.readOnly) continue;
        const pref = fld.name.split("_");
        if (!prefs[pref[0]]) {
            const val = cfgRecord[pref[0]];
            prefs[pref[0]] = val && typeof val === "object" ? val : {};
        }
        const group = prefs[pref[0]] as Record<string, unknown>;
        if (pref[0] === "tls" && pref[1] === "sendToHosts") {
            const hosts = group[pref[1]];
            if (Array.isArray(hosts)) {
                fld.rows = hosts.length || 1;
                fld.value = fld.defValue = formatSendToHosts(hosts as string[][]);
            }
        } else if (pref[0] === "grants" || pref[0] === "grantUrls") {
            fld.value = fld.defValue = formatGrantEntries(
                (Array.isArray(group) ? group : []) as GrantRecord[]
            );
        } else if (group[pref[1]] !== void 0) {
            const fld_type = fld.type;
            if (fld_type === "checkbox") fld.checked = fld.defChecked = !!group[pref[1]];
            else {
                fld.value = fld.defValue = String(group[pref[1]]);
                if (fld_type === "range") {
                    const prevEl = fld.previousElementSibling as HTMLElement | null;
                    if (prevEl && prevEl.nodeName === "OUTPUT") fill_output(fld);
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
                        e.preventDefault();
                        e.stopPropagation();
                    });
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
    if (SieveUI.loaded) {
        const preparedSieve = SieveUI.prepareRules();
        if (!preparedSieve) return false;
        prefs.sieve = preparedSieve;
    }
    for (let fieldIdx = 0; fieldIdx < fields.length; ++fieldIdx) {
        const fld = fields[fieldIdx];
        if (fld.readOnly) continue;
        const pref = fld.name.split("_");
        if (!prefs[pref[0]]) prefs[pref[0]] = {};
        if (pref[0] === "tls" && pref[1] === "sendToHosts") {
            const tlsObj = prefs.tls as Record<string, unknown>;
            tlsObj[pref[1]] = parseSendToHosts(fld.value);
        } else if (pref[0] === "grants" || pref[0] === "grantUrls") {
            const parsed = parseGrantEntries(fld.value);
            prefs[pref[0]] = parsed;
            if (fld.value === "") continue;
            fld.value = formatGrantEntries(parsed);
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
    if (SieveUI.loaded && prefs.sieve) {
        SieveUI.sieve = prefs.sieve as Record<string, import("./sieve-types.ts").SieveRule>;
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
    if (SieveUI.loaded) {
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
            SieveUI.load();
            $("sieve_search")?.focus();
            const filter = hashParams.get("filter");
            if (filter) SieveUI.openSiteRule(filter, hashParams.get("expand") === "1");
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
            if (args[0]) {
                const el = $(args[0] === "0" ? "app_installed" : "app_updated");
                if (el) el.style.display = "block";
            }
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
        const sendToHostsTa = document.querySelector<HTMLTextAreaElement>(
            'textarea[name="tls_sendToHosts"]'
        );
        if (sendToHostsTa) {
            sendToHostsTa.oninput = function () {
                sendToHostsTa.rows = Math.min(
                    (sendToHostsTa.value.match(/(?:\n|\r\n?)/g) || []).length + 1,
                    10
                );
            };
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
                } else if (event.shiftKey) {
                    event.preventDefault();
                    const snapshot = formatPrefSnapshot(
                        cfg as unknown as Record<string, unknown>,
                        target.name
                    );
                    if (snapshot !== null) alert(snapshot);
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
        document.body.style.display = "";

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
