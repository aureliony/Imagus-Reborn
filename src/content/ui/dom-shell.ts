"use strict";

import { cfg, sendCommand } from "../../common/app.ts";
import type { ViewerSlices } from "../../types/viewer.ts";
import { pdsp } from "../runtime/utils.ts";
import { ensureTargetState, setLegacy } from "../resolver/rule-host.ts";

/**
 * Owns popup shadow-DOM creation, style/animation metrics, CSS/JS injection,
 * and toast messages.
 */
interface DomShellDeps {
    timers: {
        setTimeout(name: string, fn: () => void, ms: number): void;
        clear(name: string): void;
    };
    content_onerror: EventListener;
    content_onload: EventListener;
    isVideo(): boolean;
    setCursorHint(show?: boolean | Event | null): void;
    resize(mode?: string | number | boolean | null): void;
    createCAP(): void;
    galleryClick: EventListener;
    reset(): void;
}

export type DomShellViewer = Pick<ViewerSlices, "dom" | "popup">;

export function createDomShell(
    slices: DomShellViewer,
    win: Window,
    doc: Document,
    {
        timers,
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
    function injectCss(text?: string, inHead?: boolean) {
        if (!text) return;
        const style = doc.createElement("style");
        style.textContent = text;
        if (inHead) {
            doc.head.appendChild(style);
        } else {
            slices.dom.root?.shadowRoot?.appendChild(style);
        }
    }

    async function injectJs(file: string) {
        const code = await sendCommand({ cmd: "get_file", file });
        if (typeof code !== "string" || !code) return;
        Function(code)();
    }

    function transitionOnce() {
        const div = slices.dom.popup;
        if (!div) return;
        div.classList.add("transition-all");
        timers.setTimeout("transitionOnce", () => div.classList.remove("transition-all"), 100);
    }

    function computeStyles() {
        const div = slices.dom.popup;
        if (!div) return;
        div.style.border = "";
        div.style.boxShadow = "";

        const style = win.getComputedStyle(div);

        // temporarely until EXT rule is updated
        div.style.border = style.border;
        div.style.boxShadow = style.boxShadow;

        const px = (value: string) => parseInt(value, 10) || 0;
        const marginTop = px(style.marginTop);
        const marginRight = px(style.marginRight);
        const marginBottom = px(style.marginBottom);
        const marginLeft = px(style.marginLeft);
        const borderTop = px(style.borderTopWidth);
        const borderRight = px(style.borderRightWidth);
        const borderBottom = px(style.borderBottomWidth);
        const borderLeft = px(style.borderLeftWidth);
        const paddingTop = px(style.paddingTop);
        const paddingRight = px(style.paddingRight);
        const paddingBottom = px(style.paddingBottom);
        const paddingLeft = px(style.paddingLeft);

        slices.popup.boxMetrics = {
            marginTop,
            marginRight,
            marginBottom,
            marginLeft,
            paddingTop,
            paddingBottom,
            topInset: marginTop + borderTop,
            bottomInset: marginBottom + borderBottom,
            marginX: marginLeft + marginRight,
            marginY: marginTop + marginBottom,
            paddingBorderX: borderLeft + borderRight + paddingLeft + paddingRight,
            paddingBorderY: borderTop + borderBottom + paddingTop + paddingBottom
        };
        slices.popup.anim = {
            maxDelay: 0
        };
        if (style.transitionProperty) {
            const sep = /,\s*/;
            const parts: [string[], string[]] = [
                style.transitionProperty.split(sep),
                style.transitionDuration.replace(/initial/g, "0s").split(sep)
            ];
            slices.popup.anim.css = style.transition || div.style.transition;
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

        let elemStyle = win.getComputedStyle(slices.dom.cursorIndicator!);
        slices.popup.loaderSize.cursorWidth =
            parseInt(elemStyle.width, 10) || slices.popup.loaderSize.cursorWidth;
        slices.popup.loaderSize.cursorHeight =
            parseInt(elemStyle.height, 10) || slices.popup.loaderSize.cursorHeight;
        elemStyle = win.getComputedStyle(slices.dom.loader!);
        slices.popup.loaderSize.loaderWidth =
            parseInt(elemStyle.width, 10) || slices.popup.loaderSize.loaderWidth;
        slices.popup.loaderSize.loaderHeight =
            parseInt(elemStyle.height, 10) || slices.popup.loaderSize.loaderHeight;
    }

    function create() {
        if (slices.dom.popup || slices.popup.state < 0) return;

        const root = doc.createElement("div");
        slices.dom.root = root;
        root.classList.add("imagus");
        const docEl = root.attachShadow({ mode: "open" });
        root.style.display = "none";
        doc.documentElement.appendChild(root);

        const hlp = doc.createElement("a");
        const div = doc.createElement("div") as HTMLElement & {
            rotationDeg?: number;
            opacity?: string;
            cursor_hide?: () => void;
        };
        const vid = doc.createElement("video");
        const img = doc.createElement("img");
        const ldr = img.cloneNode(false) as HTMLImageElement;
        const cur = doc.createElement("div");
        const hvr = doc.createElement("div");
        const glr = doc.createElement("div");
        const msg = doc.createElement("div");
        const preview = doc.createElement("div");
        const postview = doc.createElement("div");
        slices.dom.helperLink = hlp;
        slices.dom.popup = div;
        slices.dom.video = vid;
        slices.dom.image = img;
        slices.dom.media = img;
        slices.dom.loader = ldr;
        slices.dom.cursorIndicator = cur;
        slices.dom.hoverMark = hvr;
        slices.dom.gallery = glr;
        slices.dom.message = msg;
        slices.dom.preview = preview;
        slices.dom.postview = postview;
        for (const el of [div, vid, img]) {
            ensureTargetState(el).isPopup = true;
            setLegacy(el, "candidates", true);
        }

        div.id = "imagus-popup";
        if (!cfg.hz.displayMessages) div.classList.add("no-messages");
        if (!cfg.hz.useAnimations) div.classList.add("no-animations");
        div.rotationDeg = 0;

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
                if (slices.dom.media) slices.dom.media.style.cursor = "none";
                setCursorHint(false);
                timers.clear("cursor_hide");
            };
            div.addEventListener("mousemove", function (event: MouseEvent) {
                if (
                    !(event.target instanceof Node) ||
                    !slices.dom.media?.contains(event.target) ||
                    (isVideo() &&
                        slices.dom.videojs &&
                        slices.dom.videojs.clientHeight - 35 < (event.offsetY || 0))
                ) {
                    timers.clear("cursor_hide");
                    return;
                }
                if (slices.dom.media) slices.dom.media.style.cursor = "";
                timers.setTimeout("cursor_hide", div.cursor_hide!, idleDelay);
            });
            div.addEventListener(
                "mouseout",
                function (event: MouseEvent) {
                    if (event.target !== slices.dom.media) return;
                    timers.clear("cursor_hide");
                    if (slices.dom.media) slices.dom.media.style.cursor = "";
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

        injectCss(typeof __IMAGUS_STYLES_CSS__ === "string" ? __IMAGUS_STYLES_CSS__ : "");
        injectCss(cfg.hz.customCss);
        computeStyles();
        createCAP();
        root.style.display = "";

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

        // append message container
        msg.id = "imagus-message-area";
        docEl.appendChild(msg);

        if (!slices.popup.iFrame) reset();
    }

    function showMsg(text: string) {
        if (slices.popup.iFrame) {
            sendCommand({ cmd: "from_frame", message: text });
            return;
        }
        if (!slices.dom.message) return;
        const msg = doc.createElement("p");
        msg.classList.add("imagus-message");
        msg.textContent = text;
        slices.dom.message.appendChild(msg);
        timers.setTimeout("msg_" + Date.now() + "_" + Math.random(), () => msg.remove(), 10_000);
    }

    return {
        injectCss,
        injectJs,
        transitionOnce,
        computeStyles,
        create,
        showMsg
    };
}
