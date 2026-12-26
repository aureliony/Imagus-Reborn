"use strict";

import { buildNodes, Port, cfg, sendRuntimeMessage } from "../common/app.ts";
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
}

export interface DomShellViewer {
    ROOT: HTMLElement;
    DIV: HTMLElement & { curdeg: number; opacity?: string; cursor_hide?: () => void };
    VID: HTMLVideoElement;
    IMG: HTMLImageElement & { IMGS_?: boolean; IMGS_c?: boolean | string | string[] };
    CNT: HTMLElement;
    LDR: HTMLImageElement;
    CUR: HTMLElement;
    HVR: HTMLElement;
    GLR: HTMLElement;
    MSG: HTMLElement;
    TBAR: HTMLElement;
    HLP: HTMLAnchorElement;
    PREVIEW: HTMLElement;
    POSTVIEW: HTMLElement;
    VIDEOJS: HTMLElement;
    DBOX: Record<string, number>;
    anim: { maxDelay: number; css?: string; [key: string]: number | string | undefined };
    wh: { curW: number; curH: number; ldrW: number; ldrH: number };
    state: number;
    iFrame?: boolean;
    resizeMode?: string;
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
    [key: string]: unknown;
}

export function createDomShell(
    viewer: DomShellViewer,
    win: Window,
    doc: Document,
    { _, timers, rotate, copyImg, copyUrls, openTab, download }: DomShellDeps
) {
    async function injectCss(file?: string, text?: string, inHead?: boolean) {
        let css = "";
        if (file) {
            const loaded = await sendRuntimeMessage({ cmd: "get_file", file });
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
            viewer.ROOT?.shadowRoot?.appendChild(style);
        }
    }

    async function injectJs(file: string) {
        const code = await sendRuntimeMessage({ cmd: "get_file", file });
        if (typeof code !== "string" || !code) return;
        Function(code)();
    }

    function transitionOnce() {
        if (!viewer.DIV) return;
        viewer.DIV.classList.add("transition-all");
        timers.setTimeout(
            "transitionOnce",
            () => viewer.DIV.classList.remove("transition-all"),
            100
        );
    }

    function computeStyles() {
        const div = viewer.DIV!;
        viewer.DBOX = {};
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
            if (shortKey[0] === "m") viewer.DBOX[shortKey] = metricValue;
            if (shortKey[1] === "t" || shortKey[1] === "b") {
                metricKey = shortKey[1] + (shortKey[0] === "p" ? "p" : "bm");
                viewer.DBOX[metricKey] = (viewer.DBOX[metricKey] || 0) + metricValue;
            }
            metricKey =
                (shortKey[1] === "l" || shortKey[1] === "r" ? "w" : "h") +
                (shortKey[0] === "m" ? "m" : "pb");
            viewer.DBOX[metricKey] = (viewer.DBOX[metricKey] || 0) + metricValue;
        }
        viewer.anim = {
            maxDelay: 0
        };
        const prop = "transition";
        if (style[prop + "Property"]) {
            const sep = /,\s*/;
            const parts: [string[], string[]] = [
                style[prop + "Property"].split(sep),
                style[prop + "Duration"].replace(/initial/g, "0s").split(sep)
            ];
            viewer.anim.css = style[prop] || div.style[prop];
            ["opacity", "left", "top", "width", "height"].forEach(function (el) {
                const idx = parts[0].indexOf(el),
                    val = parseFloat(parts[1][idx]) * 1e3;
                if (val > 0 && idx > -1) {
                    viewer.anim[el] = val;
                    if (val > viewer.anim.maxDelay) viewer.anim.maxDelay = val;
                    if (el === "opacity" && style.opacity)
                        div.opacity = "" + Math.max(0.01, Number(style.opacity));
                }
            });
        }

        let elemStyle = win.getComputedStyle(viewer.CUR!);
        viewer.wh.curW = parseInt(elemStyle.width, 10) || viewer.wh.curW;
        viewer.wh.curH = parseInt(elemStyle.height, 10) || viewer.wh.curH;
        elemStyle = win.getComputedStyle(viewer.LDR!);
        viewer.wh.ldrW = parseInt(elemStyle.width, 10) || viewer.wh.ldrW;
        viewer.wh.ldrH = parseInt(elemStyle.height, 10) || viewer.wh.ldrH;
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
                viewer.TBAR.style.display = "none";
                break;
            case "gallery":
                viewer.gallery();
                break;
            case "download":
                download();
                break;
            case "goto":
                viewer.runShortcutAction("album.jump");
                break;
            case "preferences":
                Port.send({ cmd: "options" });
                break;
            case "rotate":
                rotate(true);
                break;
            case "fullscreen":
                viewer.toggleFullscreen();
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
        if (viewer.DIV || viewer.state < 0) return;

        viewer.ROOT = doc.createElement("div");
        viewer.ROOT.classList.add("imagus");
        viewer.ROOT.attachShadow({ mode: "open" });
        viewer.ROOT.style.display = "none";
        doc.documentElement.appendChild(viewer.ROOT);

        viewer.HLP = doc.createElement("a");
        viewer.DIV = doc.createElement("div") as DomShellViewer["DIV"];
        viewer.VID = doc.createElement("video");
        viewer.IMG = doc.createElement("img") as DomShellViewer["IMG"];
        viewer.CNT = viewer.IMG;
        viewer.LDR = viewer.IMG.cloneNode(false) as HTMLImageElement;
        viewer.CUR = doc.createElement("div");
        viewer.HVR = doc.createElement("div");
        viewer.GLR = doc.createElement("div");
        viewer.MSG = doc.createElement("div");
        viewer.PREVIEW = doc.createElement("div");
        viewer.POSTVIEW = doc.createElement("div");
        viewer.DIV.IMGS_ =
            viewer.DIV.IMGS_c =
            viewer.VID.IMGS_ =
            viewer.VID.IMGS_c =
            viewer.IMG.IMGS_ =
            viewer.IMG.IMGS_c =
                true;

        viewer.DIV.id = "imagus-popup";
        if (!cfg.hz.displayMessages) viewer.DIV.classList.add("no-messages");
        if (!cfg.hz.useAnimations) viewer.DIV.classList.add("no-animations");
        viewer.DIV.curdeg = 0;

        viewer.LDR.alt = "";
        viewer.LDR.id = "imagus-loader";
        viewer.LDR.draggable = false;
        viewer.LDR.src =
            "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOng9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHZpZXdCb3g9IjAgMCAxMDAgMTAwIiBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJ4TWluWU1pbiBub25lIj48Zz48cGF0aCBpZD0icCIgZD0iTTMzIDQyYTEgMSAwIDAgMSA1NS0yMCAzNiAzNiAwIDAgMC01NSAyMCIvPjx1c2UgeDpocmVmPSIjcCIgdHJhbnNmb3JtPSJyb3RhdGUoNzIgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgxNDQgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgyMTYgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgyODggNTAgNTApIi8+PGFuaW1hdGVUcmFuc2Zvcm0gYXR0cmlidXRlTmFtZT0idHJhbnNmb3JtIiB0eXBlPSJyb3RhdGUiIHZhbHVlcz0iMzYwIDUwIDUwOzAgNTAgNTAiIGR1cj0iMS44cyIgcmVwZWF0Q291bnQ9ImluZGVmaW5pdGUiLz48L2c+PC9zdmc+";

        viewer.CUR.id = "imagus-cursor";

        viewer.IMG.alt = "";
        viewer.IMG.id = "imagus-img";
        viewer.IMG.addEventListener("error", viewer.content_onerror);
        viewer.IMG.addEventListener("load", viewer.content_onload);
        viewer.PREVIEW.id = "imagus-preview";
        viewer.POSTVIEW.id = "imagus-postview";
        viewer.DIV.appendChild(viewer.POSTVIEW);
        viewer.DIV.appendChild(viewer.PREVIEW);
        viewer.DIV.appendChild(viewer.IMG);

        viewer.VID.style.display = "none";
        viewer.VID.id = "imagus-videojs";
        viewer.VID.classList.add("video-js");
        viewer.DIV.appendChild(viewer.VID);

        const idleDelay = cfg.hz.hideIdleCursor ?? -1;
        if (idleDelay >= 50) {
            viewer.DIV.cursor_hide = function () {
                viewer.CNT.style.cursor = "none";
                viewer.setCursorHint(false);
                timers.clear("cursor_hide");
            };
            viewer.DIV.addEventListener("mousemove", function (event: MouseEvent) {
                if (
                    !(event.target instanceof Node) ||
                    !viewer.CNT.contains(event.target) ||
                    (viewer.isVideo() && viewer.VIDEOJS.clientHeight - 35 < (event.offsetY || 0))
                ) {
                    timers.clear("cursor_hide");
                    return;
                }
                viewer.CNT.style.cursor = "";
                timers.setTimeout("cursor_hide", viewer.DIV.cursor_hide!, idleDelay);
            });
            viewer.DIV.addEventListener(
                "mouseout",
                function (event: MouseEvent) {
                    if (event.target !== viewer.CNT) return;
                    timers.clear("cursor_hide");
                    viewer.CNT.style.cursor = "";
                },
                false
            );
        } else if (idleDelay >= 0) viewer.IMG.style.cursor = "none";

        viewer.DIV.addEventListener("dragstart", (event: Event) => pdsp(event, false), true);
        viewer.ROOT.addEventListener("fullscreenchange", () => {
            viewer.DIV.classList.toggle("fs", doc.fullscreenElement === viewer.ROOT);
            computeStyles();
            viewer.resize(viewer.resizeMode || false);
        });

        const docEl = viewer.ROOT.shadowRoot!;
        docEl.appendChild(viewer.LDR);
        docEl.appendChild(viewer.DIV);
        docEl.appendChild(viewer.CUR);

        injectCss("content/styles.css")
            .then(() => {
                injectCss("", cfg.hz.customCss);
                computeStyles();
                viewer.createCAP();
                viewer.ROOT.style.display = "";
            })
            .catch((err) => console.error(err));

        if (doc.querySelector("embed, object")) {
            const iframe = doc.createElement("iframe");
            iframe.style.cssText =
                "z-index: -1; width: 100%; height: 100%; position: absolute; left: 0; top: 0; border: 0";
            viewer.DIV.insertBefore(iframe, viewer.DIV.firstElementChild);
        }

        // mark over the hovered object
        viewer.HVR.id = "imagus-hover";
        viewer.HVR.style.cssText = `display: none;`;
        docEl.appendChild(viewer.HVR);

        // gallery container
        viewer.GLR.id = "imagus-gallery";
        viewer.GLR.style.display = "none";
        viewer.DIV.appendChild(viewer.GLR);
        viewer.GLR.addEventListener("mousedown", pdsp, true);
        viewer.GLR.addEventListener("click", viewer.galleryClick, true);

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
        buildNodes(viewer.DIV, [
            {
                tag: "div",
                attrs: { id: "imagus-toolbar", "data-mode": cfg.hz.toolbar },
                nodes: btns
            }
        ]);
        viewer.TBAR = viewer.DIV.querySelector("#imagus-toolbar")!;
        viewer.TBAR.addEventListener("click", tbarClick);
        viewer.TBAR.addEventListener("mousedown", tbarClick);

        // append message container
        viewer.MSG.id = "imagus-message-area";
        docEl.appendChild(viewer.MSG);

        if (!viewer.iFrame) viewer.reset();
    }

    function showMsg(text: string) {
        if (viewer.iFrame) {
            sendRuntimeMessage({ cmd: "from_frame", message: text });
            return;
        }
        if (!viewer.MSG) return;
        const msg = doc.createElement("p");
        msg.classList.add("imagus-message");
        msg.textContent = text;
        viewer.MSG.appendChild(msg);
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
