"use strict";

import { buildNodes, Port, cfg, sendCommand, sendRuntimeMessage } from "../common/app.ts";
import { pdsp } from "./utils.ts";

/**
 * Owns popup shadow-DOM creation, style/animation metrics, CSS/JS injection,
 * toast messages, and toolbar button clicks.
 */
interface DomShellDeps {
    _: (msg: string) => string;
    timers: {
        setTimeout(name: string, fn: () => void, ms: number): void;
        clear(name: string): void;
    };
    rotate(cw?: boolean): void;
    copyImg(): void;
    copyUrls(e?: Event | null, caption?: boolean): void;
    openTab(e?: Event | null, how?: string): void;
    download(): void;
    gallery(): void;
    runShortcutAction(action: string): void;
    toggleFullscreen(): void;
    content_onerror: EventListener;
    content_onload: EventListener;
    isVideo(): boolean;
    setCursorHint(show: boolean): void;
    resize(mode?: string | boolean): void;
    createCAP(): void;
    galleryClick: EventListener;
    reset(): void;
}

export interface DomShellViewer {
    dom: {
        ROOT: HTMLElement | null;
        DIV: (HTMLElement & { curdeg?: number; opacity?: string; cursor_hide?: () => void }) | null;
        VID: HTMLElement | null;
        IMG: (HTMLElement & { IMGS_?: boolean; IMGS_c?: boolean | string | string[] }) | null;
        CNT: HTMLElement | null;
        LDR: HTMLElement | null;
        CUR: HTMLElement | null;
        HVR: HTMLElement | null;
        GLR: HTMLElement | null;
        MSG: HTMLElement | null;
        TBAR: HTMLElement | null;
        HLP: HTMLElement | null;
        PREVIEW: HTMLElement | null;
        POSTVIEW: HTMLElement | null;
        VIDEOJS: HTMLElement | null;
    };
    popup: {
        DBOX: Record<string, number | undefined> | undefined;
        anim: { maxDelay: number; css?: string; [key: string]: number | string | undefined };
        wh: { curW: number; curH: number; ldrW: number; ldrH: number };
        state: number;
        iFrame?: boolean;
        resizeMode?: string;
    };
}

export function createDomShell(
    slices: DomShellViewer,
    win: Window,
    doc: Document,
    {
        _,
        timers,
        rotate,
        copyImg,
        copyUrls,
        openTab,
        download,
        gallery,
        runShortcutAction,
        toggleFullscreen,
        content_onerror,
        content_onload,
        isVideo,
        setCursorHint,
        resize,
        createCAP,
        galleryClick,
        reset
    }: DomShellDeps
) {
    async function injectCss(file?: string, text?: string, inHead?: boolean) {
        let css = "";
        if (file) {
            const loaded = await sendCommand({ cmd: "get_file", file });
            css = typeof loaded === "string" ? loaded : "";
        }
        if (text) {
            css += text;
        }

        const style = doc.createElement("style");
        style.textContent = css;
        if (inHead) {
            doc.head.appendChild(style);
        } else {
            slices.dom.ROOT?.shadowRoot?.appendChild(style);
        }
    }

    async function injectJs(file: string) {
        const code = await sendCommand({ cmd: "get_file", file });
        if (typeof code !== "string" || !code) return;
        Function(code)();
    }

    function transitionOnce() {
        const div = slices.dom.DIV;
        if (!div) return;
        div.classList.add("transition-all");
        timers.setTimeout("transitionOnce", () => div.classList.remove("transition-all"), 100);
    }

    function computeStyles() {
        const div = slices.dom.DIV;
        if (!div) return;
        slices.popup.DBOX = {};
        div.style.border = "";
        div.style.boxShadow = "";

        const style = win.getComputedStyle(div) as CSSStyleDeclaration & Record<string, string>;

        // temporarely until EXT rule is updated
        div.style.border = style.border;
        div.style.boxShadow = style.boxShadow;

        const boxPropMap: Record<string, string> = {
            mt: "marginTop",
            mr: "marginRight",
            mb: "marginBottom",
            ml: "marginLeft",
            bt: "borderTopWidth",
            br: "borderRightWidth",
            bb: "borderBottomWidth",
            bl: "borderLeftWidth",
            pt: "paddingTop",
            pr: "paddingRight",
            pb: "paddingBottom",
            pl: "paddingLeft"
        };
        let metricKey: string;
        for (const shortKey in boxPropMap) {
            const metricValue = parseInt(style[boxPropMap[shortKey]], 10);
            if (shortKey[0] === "m") slices.popup.DBOX[shortKey] = metricValue;
            if (shortKey[1] === "t" || shortKey[1] === "b") {
                metricKey = shortKey[1] + (shortKey[0] === "p" ? "p" : "bm");
                slices.popup.DBOX[metricKey] = (slices.popup.DBOX[metricKey] || 0) + metricValue;
            }
            metricKey =
                (shortKey[1] === "l" || shortKey[1] === "r" ? "w" : "h") +
                (shortKey[0] === "m" ? "m" : "pb");
            slices.popup.DBOX[metricKey] = (slices.popup.DBOX[metricKey] || 0) + metricValue;
        }
        slices.popup.anim = {
            maxDelay: 0
        };
        const prop = "transition";
        if (style[prop + "Property"]) {
            const sep = /,\s*/;
            const parts: [string[], string[]] = [
                style[prop + "Property"].split(sep),
                style[prop + "Duration"].replace(/initial/g, "0s").split(sep)
            ];
            slices.popup.anim.css = style[prop] || div.style[prop];
            ["opacity", "left", "top", "width", "height"].forEach(function (el) {
                const idx = parts[0].indexOf(el),
                    val = parseFloat(parts[1][idx]) * 1e3;
                if (val > 0 && idx > -1) {
                    slices.popup.anim[el] = val;
                    if (val > slices.popup.anim.maxDelay) slices.popup.anim.maxDelay = val;
                    if (el === "opacity" && style.opacity)
                        div.opacity = "" + Math.max(0.01, Number(style.opacity));
                }
            });
        }

        let elemStyle = win.getComputedStyle(slices.dom.CUR!);
        slices.popup.wh.curW = parseInt(elemStyle.width, 10) || slices.popup.wh.curW;
        slices.popup.wh.curH = parseInt(elemStyle.height, 10) || slices.popup.wh.curH;
        elemStyle = win.getComputedStyle(slices.dom.LDR!);
        slices.popup.wh.ldrW = parseInt(elemStyle.width, 10) || slices.popup.wh.ldrW;
        slices.popup.wh.ldrH = parseInt(elemStyle.height, 10) || slices.popup.wh.ldrH;
    }

    function tbarClick(event: Event) {
        const target = event.target instanceof Element ? event.target : null;
        const action = target?.closest<HTMLElement>("[data-action]")?.dataset?.action;
        if (event.type === "mousedown") {
            if ("button" in event && event.button === 1 && action === "open") {
                openTab(event);
            }
            return pdsp(event);
        }

        switch (action) {
            case "hide":
                if (slices.dom.TBAR) slices.dom.TBAR.style.display = "none";
                break;
            case "gallery":
                gallery();
                break;
            case "download":
                download();
                break;
            case "goto":
                runShortcutAction("album.jump");
                break;
            case "preferences":
                Port.send({ cmd: "options" });
                break;
            case "rotate":
                rotate(true);
                break;
            case "fullscreen":
                toggleFullscreen();
                break;
            case "open":
                openTab(event);
                break;
            case "copy":
                copyUrls(event);
                break;
            case "copy_caption":
                copyUrls(event, true);
                break;
            case "copy_image":
                copyImg();
                break;
            default:
                break;
        }
        pdsp(event);
    }

    function create() {
        if (slices.dom.DIV || slices.popup.state < 0) return;

        const root = doc.createElement("div");
        slices.dom.ROOT = root;
        root.classList.add("imagus");
        const docEl = root.attachShadow({ mode: "open" });
        root.style.display = "none";
        doc.documentElement.appendChild(root);

        const hlp = doc.createElement("a");
        const div = doc.createElement("div") as HTMLElement & {
            curdeg: number;
            opacity?: string;
            cursor_hide?: () => void;
        };
        const vid = doc.createElement("video");
        const img = doc.createElement("img") as HTMLImageElement & {
            IMGS_?: boolean;
            IMGS_c?: boolean | string | string[];
        };
        const ldr = img.cloneNode(false) as HTMLImageElement;
        const cur = doc.createElement("div");
        const hvr = doc.createElement("div");
        const glr = doc.createElement("div");
        const msg = doc.createElement("div");
        const preview = doc.createElement("div");
        const postview = doc.createElement("div");
        slices.dom.HLP = hlp;
        slices.dom.DIV = div;
        slices.dom.VID = vid;
        slices.dom.IMG = img;
        slices.dom.CNT = img;
        slices.dom.LDR = ldr;
        slices.dom.CUR = cur;
        slices.dom.HVR = hvr;
        slices.dom.GLR = glr;
        slices.dom.MSG = msg;
        slices.dom.PREVIEW = preview;
        slices.dom.POSTVIEW = postview;
        (div as HTMLElement & { IMGS_?: boolean; IMGS_c?: boolean }).IMGS_ =
            (div as HTMLElement & { IMGS_?: boolean; IMGS_c?: boolean }).IMGS_c =
            (vid as HTMLElement & { IMGS_?: boolean; IMGS_c?: boolean }).IMGS_ =
            (vid as HTMLElement & { IMGS_?: boolean; IMGS_c?: boolean }).IMGS_c =
            img.IMGS_ =
            img.IMGS_c =
                true;

        div.id = "imagus-popup";
        if (!cfg.hz.displayMessages) div.classList.add("no-messages");
        if (!cfg.hz.useAnimations) div.classList.add("no-animations");
        div.curdeg = 0;

        ldr.alt = "";
        ldr.id = "imagus-loader";
        ldr.draggable = false;
        ldr.src =
            "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOng9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHZpZXdCb3g9IjAgMCAxMDAgMTAwIiBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJ4TWluWU1pbiBub25lIj48Zz48cGF0aCBpZD0icCIgZD0iTTMzIDQyYTEgMSAwIDAgMSA1NS0yMCAzNiAzNiAwIDAgMC01NSAyMCIvPjx1c2UgeDpocmVmPSIjcCIgdHJhbnNmb3JtPSJyb3RhdGUoNzIgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgxNDQgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgyMTYgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgyODggNTAgNTApIi8+PGFuaW1hdGVUcmFuc2Zvcm0gYXR0cmlidXRlTmFtZT0idHJhbnNmb3JtIiB0eXBlPSJyb3RhdGUiIHZhbHVlcz0iMzYwIDUwIDUwOzAgNTAgNTAiIGR1cj0iMS44cyIgcmVwZWF0Q291bnQ9ImluZGVmaW5pdGUiLz48L2c+PC9zdmc+";

        cur.id = "imagus-cursor";

        img.alt = "";
        img.id = "imagus-img";
        img.addEventListener("error", content_onerror);
        img.addEventListener("load", content_onload);
        preview.id = "imagus-preview";
        postview.id = "imagus-postview";
        div.appendChild(postview);
        div.appendChild(preview);
        div.appendChild(img);

        vid.style.display = "none";
        vid.id = "imagus-videojs";
        vid.classList.add("video-js");
        div.appendChild(vid);

        const idleDelay = cfg.hz.hideIdleCursor ?? -1;
        if (idleDelay >= 50) {
            div.cursor_hide = function () {
                if (slices.dom.CNT) slices.dom.CNT.style.cursor = "none";
                setCursorHint(false);
                timers.clear("cursor_hide");
            };
            div.addEventListener("mousemove", function (event: MouseEvent) {
                if (
                    !(event.target instanceof Node) ||
                    !slices.dom.CNT?.contains(event.target) ||
                    (isVideo() &&
                        slices.dom.VIDEOJS &&
                        slices.dom.VIDEOJS.clientHeight - 35 < (event.offsetY || 0))
                ) {
                    timers.clear("cursor_hide");
                    return;
                }
                if (slices.dom.CNT) slices.dom.CNT.style.cursor = "";
                timers.setTimeout("cursor_hide", div.cursor_hide!, idleDelay);
            });
            div.addEventListener(
                "mouseout",
                function (event: MouseEvent) {
                    if (event.target !== slices.dom.CNT) return;
                    timers.clear("cursor_hide");
                    if (slices.dom.CNT) slices.dom.CNT.style.cursor = "";
                },
                false
            );
        } else if (idleDelay >= 0) img.style.cursor = "none";

        div.addEventListener("dragstart", (event: Event) => pdsp(event, false), true);
        root.addEventListener("fullscreenchange", () => {
            div.classList.toggle("fs", doc.fullscreenElement === root);
            computeStyles();
            resize(slices.popup.resizeMode || false);
        });

        docEl.appendChild(ldr);
        docEl.appendChild(div);
        docEl.appendChild(cur);

        injectCss("content/styles.css")
            .then(() => {
                injectCss("", cfg.hz.customCss);
                computeStyles();
                createCAP();
                root.style.display = "";
            })
            .catch((err) => console.error(err));

        if (doc.querySelector("embed, object")) {
            const iframe = doc.createElement("iframe");
            iframe.style.cssText =
                "z-index: -1; width: 100%; height: 100%; position: absolute; left: 0; top: 0; border: 0";
            div.insertBefore(iframe, div.firstElementChild);
        }

        // mark over the hovered object
        hvr.id = "imagus-hover";
        hvr.style.cssText = `display: none;`;
        docEl.appendChild(hvr);

        // gallery container
        glr.id = "imagus-gallery";
        glr.style.display = "none";
        div.appendChild(glr);
        glr.addEventListener("mousedown", pdsp, true);
        glr.addEventListener("click", galleryClick, true);

        // create popup toolbar
        const BUTTONS = {
            X: {
                tag: "button",
                attrs: { "data-action": "hide", title: _("HIDE_TOOLBAR") },
                nodes: [
                    { tag: "span", attrs: { class: "icon-menu" } },
                    { tag: "span", attrs: { class: "icon-close" } }
                ]
            },
            S: {
                tag: "button",
                attrs: { class: "icon-download", "data-action": "download", title: _("SAVE") }
            },
            O: {
                tag: "button",
                attrs: {
                    class: "icon-open",
                    "data-action": "open",
                    title: _("OPEN_IN_NEW_TAB")
                }
            },
            C: {
                tag: "button",
                attrs: { class: "icon-copy", "data-action": "copy", title: _("COPY_URL") }
            },
            T: {
                tag: "button",
                attrs: {
                    class: "icon-copy-caption",
                    "data-action": "copy_caption",
                    title: _("COPY_CAPTION")
                }
            },
            I: {
                tag: "button",
                attrs: {
                    class: "icon-copy-image",
                    "data-action": "copy_image",
                    title: _("COPY_IMG")
                }
            },
            G: {
                tag: "button",
                attrs: { class: "icon-gallery", "data-action": "gallery", title: _("GALLERY") }
            },
            "#": {
                tag: "button",
                attrs: { class: "icon-goto", "data-action": "goto", title: _("GOTO_SEARCH") }
            },
            R: {
                tag: "button",
                attrs: {
                    class: "icon-rotate",
                    "data-action": "rotate",
                    title: _("ROTATE_RIGHT")
                }
            },
            F: {
                tag: "button",
                attrs: {
                    class: "icon-fullscreen",
                    "data-action": "fullscreen",
                    title: _("FULLSCREEN")
                }
            },
            P: {
                tag: "button",
                attrs: {
                    class: "icon-preferences",
                    "data-action": "preferences",
                    title: _("PREFERENCES")
                }
            }
        };
        const buttonsMap: Record<string, import("../types/config.ts").BuildNodeSpec> = BUTTONS;
        const btns = (cfg.hz.toolbarButtons ?? "")
            .toUpperCase()
            .split("")
            .map((btnKey: string) => buttonsMap[btnKey] || null)
            .filter((btn): btn is import("../types/config.ts").BuildNodeSpec => Boolean(btn));
        buildNodes(div, [
            {
                tag: "div",
                attrs: { id: "imagus-toolbar", "data-mode": cfg.hz.toolbar },
                nodes: btns
            }
        ]);
        const tbar = div.querySelector<HTMLElement>("#imagus-toolbar")!;
        slices.dom.TBAR = tbar;
        tbar.addEventListener("click", tbarClick);
        tbar.addEventListener("mousedown", tbarClick);

        // append message container
        msg.id = "imagus-message-area";
        docEl.appendChild(msg);

        if (!slices.popup.iFrame) reset();
    }

    function showMsg(text: string) {
        if (slices.popup.iFrame) {
            sendRuntimeMessage({ cmd: "from_frame", message: text });
            return;
        }
        if (!slices.dom.MSG) return;
        const msg = doc.createElement("p");
        msg.classList.add("imagus-message");
        msg.textContent = text;
        slices.dom.MSG.appendChild(msg);
        setTimeout(() => msg.remove(), 10_000);
    }

    return {
        injectCss,
        injectJs,
        transitionOnce,
        computeStyles,
        create,
        showMsg,
        tbarClick
    };
}
