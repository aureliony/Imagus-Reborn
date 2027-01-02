"use strict";

import {
    sanitizeSidebarDom,
    splitBannerTextLines,
    type ParsedExtensionCaption
} from "./extension-tags.ts";
import { CSS_CLASSES, DOM_IDS } from "../ui/dom-tokens.ts";
import type { DomRefs, MediaPlaybackState } from "../../types/viewer.ts";

/**
 * Native shadow-DOM renderer for `<imagus-extension>` overlays (`sidebar`, `iframe`, `banner`).
 * Replaces the legacy `[EXT]` sieve rule without executing remote JS or unsafe innerHTML.
 */
export function createExtensionUi(
    slices: {
        dom: Pick<DomRefs, "popup" | "root">;
        media: Pick<MediaPlaybackState, "extension">;
    },
    win: Window,
    doc: Document
) {
    let container: HTMLElement | null = null;
    let styleEl: HTMLStyleElement | null = null;
    let iframeControl: HTMLElement | null = null;
    let activeKey = "";

    function ensureContainer(): HTMLElement | null {
        const div = slices.dom.popup;
        if (!div) return null;
        if (container && container.parentNode === div) return container;

        container = doc.createElement("div");
        container.id = DOM_IDS.extension;
        div.appendChild(container);

        styleEl = doc.createElement("style");
        styleEl.id = DOM_IDS.extensionCustomStyle;
        div.appendChild(styleEl);

        return container;
    }

    function removeIframeControl() {
        iframeControl?.remove();
        iframeControl = null;
    }

    function reset() {
        removeIframeControl();
        if (container) {
            container.textContent = "";
            container.className = "";
            container.style.display = "none";
            container.classList.remove(CSS_CLASSES.iframePassthrough);
        }
        if (styleEl) {
            styleEl.textContent = "";
        }
        slices.dom.popup?.style.setProperty("--sbar-translate", "");
        slices.media.extension = undefined;
        activeKey = "";
    }

    function positionSidebar() {
        if (!container || !slices.dom.popup || !container.classList.contains(CSS_CLASSES.sidebar)) {
            return;
        }
        const rect = container.getBoundingClientRect();
        if (!rect.width && !rect.height) return;
        const tfX =
            rect.left < 0
                ? -rect.left
                : rect.right > win.innerWidth
                  ? win.innerWidth - rect.right
                  : 0;
        const tfY =
            rect.top < 0
                ? -rect.top
                : rect.bottom > win.innerHeight
                  ? win.innerHeight - rect.bottom
                  : 0;
        slices.dom.popup.style.setProperty(
            "--sbar-translate",
            `${Math.round(tfX)}px ${Math.round(tfY)}px`
        );
    }

    function render(ext: ParsedExtensionCaption | null | undefined) {
        if (!ext || (!ext.sidebar && !ext.iframeUrl && !ext.banner)) {
            if (activeKey) reset();
            return;
        }

        const nextKey = JSON.stringify([
            ext.iframeUrl ?? "",
            ext.sidebar ?? "",
            ext.banner?.url ?? "",
            ext.banner?.text ?? ""
        ]);
        if (nextKey === activeKey && container?.parentNode === slices.dom.popup) {
            positionSidebar();
            return;
        }

        reset();
        const el = ensureContainer();
        if (!el) return;
        activeKey = nextKey;

        if (ext.iframeUrl) {
            el.className = CSS_CLASSES.iframe;
            el.style.display = "block";

            const iframe = doc.createElement("iframe");
            iframe.setAttribute(
                "sandbox",
                "allow-scripts allow-same-origin allow-presentation allow-popups"
            );
            iframe.setAttribute("allow", "autoplay; fullscreen");
            iframe.setAttribute("referrerpolicy", "no-referrer");
            iframe.src = ext.iframeUrl;
            el.appendChild(iframe);

            const control = doc.createElement("div");
            control.className = CSS_CLASSES.iframeControl;
            control.textContent = "Click to toggle iframe control";
            control.addEventListener(
                "click",
                (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    const passthrough = el.classList.toggle(CSS_CLASSES.iframePassthrough);
                    control.classList.toggle(CSS_CLASSES.active, passthrough);
                },
                true
            );
            slices.dom.root?.shadowRoot?.appendChild(control);
            iframeControl = control;
            slices.media.extension = { iframe: iframe };
        } else if (ext.sidebar !== undefined) {
            el.className = CSS_CLASSES.sidebar;
            el.style.display = "block";

            const { fragment, styles } = sanitizeSidebarDom(ext.sidebar, doc);
            if (styleEl && styles.length) {
                styleEl.textContent = styles.join("\n");
            }
            el.appendChild(fragment);
            el.scrollTop = 0;
            slices.media.extension = {};
            positionSidebar();
        } else if (ext.banner) {
            el.className = CSS_CLASSES.banner;
            el.style.display = "flex";

            const link = doc.createElement("a");
            link.href = ext.banner.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";

            const textSpan = doc.createElement("span");
            const lines = splitBannerTextLines(ext.banner.text);
            lines.forEach((line, idx) => {
                if (idx > 0) textSpan.appendChild(doc.createElement("br"));
                textSpan.appendChild(doc.createTextNode(line));
            });
            link.appendChild(textSpan);
            el.appendChild(link);
            slices.media.extension = {};
        }
    }

    return {
        render,
        reset,
        positionSidebar
    };
}
