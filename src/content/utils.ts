"use strict";

export const RESIZE_MODE = {
    FIT: "fit",
    ORIG: "orig",
    FITW: "fitw",
    FITH: "fith",
    FITBOTH: "fitboth",
    ZOOMLOCK: "zoomlock"
};

export const rgxHash = /#(?![?!].).*/;
export const rgxIsSVG = /\.svgz?$/i;

export function shouldResetForStyleChange(
    oldValue: string | null,
    bgImage: string,
    currentCssText = ""
): boolean {
    if (bgImage && !(oldValue && oldValue.indexOf(bgImage.slice(5, -2)) !== -1)) {
        return true;
    }
    if (oldValue && oldValue.indexOf("opacity") !== -1) {
        return true;
    }
    return currentCssText.indexOf("opacity") !== -1;
}

export function serializeEvent(event: Record<string, unknown>) {
    return {
        type: event.type,
        isTrusted: event.isTrusted,
        timeStamp: event.timeStamp,
        key: event.key,
        keyCode: event.keyCode,
        code: event.code,
        charCode: event.charCode,
        which: event.which,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        repeat: event.repeat,
        clientX: event.clientX,
        clientY: event.clientY,
        pageX: event.pageX,
        pageY: event.pageY,
        screenX: event.screenX,
        screenY: event.screenY,
        offsetX: event.offsetX,
        offsetY: event.offsetY,
        button: event.button,
        buttons: event.buttons,
        x: event.x,
        y: event.y
    };
}

export function pdsp(
    event: Event | null | undefined,
    preventDefault?: boolean,
    stopPropagation?: boolean
): void {
    if (!event || !event.preventDefault) return;
    if (preventDefault === undefined || preventDefault === true) event.preventDefault();
    if (stopPropagation !== false && event.stopImmediatePropagation) {
        event.stopImmediatePropagation();
    }
}

export function isTextInput(target: EventTarget | null | undefined): boolean {
    if (!(target instanceof Element)) return false;
    const nodeName = target.nodeName.toUpperCase();
    return (
        (target instanceof HTMLElement && target.isContentEditable) ||
        nodeName === "INPUT" ||
        nodeName === "TEXTAREA"
    );
}

export function isVideoControlBarTarget(target: Element | null | undefined): boolean {
    return Boolean(
        target?.closest?.(".imagus-sidebar, .vjs-control-bar") &&
        !target?.closest?.(".vjs-progress-control, .vjs-volume-panel")
    );
}

export function normalizeMediaUrl(raw: string, httpPrepend: (u: string) => string): string {
    let url = raw[0] === "#" ? raw.slice(1) : raw;
    if (url[1] === "/") url = httpPrepend(url);
    return url.includes("&amp;") ? url.replace(/&amp;/g, "&") : url;
}

export function checkBG(imgs: string | null | undefined): string[] | null {
    if (imgs) {
        const matches = imgs.match(
            /\burl\(([^'")][^)]*|"[^"\\]+(?:\\.[^"\\]*)*|'[^'\\]+(?:\\.[^'\\]*)*)(?=['"]?\))/g
        );
        if (Array.isArray(matches)) {
            let index = matches.length;
            while (index--) {
                matches[index] = matches[index].slice(/'|"/.test(matches[index][4]) ? 5 : 4);
            }
            return matches;
        }
    }
    return null;
}

export function checkIMG(node: Element, doc: Document = document): string | null {
    const nname = node.nodeName.toUpperCase();
    const el = node as HTMLImageElement &
        HTMLInputElement &
        HTMLObjectElement &
        HTMLVideoElement &
        HTMLCanvasElement;
    if (nname === "IMG" || el.type === "image" || nname === "EMBED") return el.src;
    else if (nname === "CANVAS") return el.toDataURL();
    else if (nname === "OBJECT" && el.data) return el.data;
    else if (nname === "AREA") {
        const mapName = (node.parentNode as HTMLMapElement | null)?.name;
        const img = doc.querySelector<HTMLImageElement>('img[usemap="#' + mapName + '"]');
        return img ? img.src : null;
    } else if (nname === "VIDEO") {
        const canvas = doc.createElement("canvas");
        canvas.width = node.clientWidth;
        canvas.height = node.clientHeight;
        canvas.getContext("2d")?.drawImage(el, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg");
    } else if (nname === "SVG") {
        const svg = new XMLSerializer().serializeToString(node);
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } else if (el.poster) {
        return el.poster;
    }
    return null;
}

export function getElementsFromPoint(
    x: number,
    y: number,
    importantFirst = true,
    doc: Document = document
): Element[] {
    let limit = 20;
    const elements = doc.elementsFromPoint(x, y);
    while (elements?.[0]?.shadowRoot && limit-- > 0) {
        const sr = elements[0].shadowRoot;
        let newElems = sr.elementsFromPoint(x, y);
        newElems = newElems.filter((elem) => sr.contains(elem));
        if (!newElems.length) break;
        elements.unshift(...newElems);
    }

    if (importantFirst) {
        const importantTags = ["VIDEO", "IMG", "A"];
        elements.sort((leftEl, rightEl) => {
            const leftName = leftEl?.nodeName?.toUpperCase() || "";
            const rightName = rightEl?.nodeName?.toUpperCase() || "";
            const leftImportant =
                importantTags.includes(leftName) || leftName.includes("PLAYER") ? 1 : 0;
            const rightImportant =
                importantTags.includes(rightName) || rightName.includes("PLAYER") ? 1 : 0;
            return rightImportant - leftImportant;
        });
    }

    // TODO: perhaps we should also get elements with "pointer-events: none"
    return elements;
}
