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

export function serializeEvent(e: Record<string, unknown>) {
    return {
        type: e.type,
        isTrusted: e.isTrusted,
        timeStamp: e.timeStamp,
        key: e.key,
        keyCode: e.keyCode,
        code: e.code,
        charCode: e.charCode,
        which: e.which,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        repeat: e.repeat,
        clientX: e.clientX,
        clientY: e.clientY,
        pageX: e.pageX,
        pageY: e.pageY,
        screenX: e.screenX,
        screenY: e.screenY,
        offsetX: e.offsetX,
        offsetY: e.offsetY,
        button: e.button,
        buttons: e.buttons,
        x: e.x,
        y: e.y
    };
}

export function pdsp(e: Event | null | undefined, d?: boolean, p?: boolean): void {
    if (!e || !e.preventDefault) return;
    if (d === undefined || d === true) e.preventDefault();
    if (p !== false && e.stopImmediatePropagation) e.stopImmediatePropagation();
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

export function checkBG(imgs: string | null | undefined): string[] | null {
    if (imgs) {
        const matches = imgs.match(
            /\burl\(([^'")][^)]*|"[^"\\]+(?:\\.[^"\\]*)*|'[^'\\]+(?:\\.[^'\\]*)*)(?=['"]?\))/g
        );
        if (Array.isArray(matches)) {
            let i = matches.length;
            while (i--) matches[i] = matches[i].slice(/'|"/.test(matches[i][4]) ? 5 : 4);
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
        newElems = newElems.filter((e) => sr.contains(e));
        if (!newElems.length) break;
        elements.unshift(...newElems);
    }

    if (importantFirst) {
        const importantTags = ["VIDEO", "IMG", "A"];
        elements.sort((a, b) => {
            const A = a?.nodeName?.toUpperCase() || "";
            const B = b?.nodeName?.toUpperCase() || "";
            const aImportant = importantTags.includes(A) || A.includes("PLAYER") ? 1 : 0;
            const bImportant = importantTags.includes(B) || B.includes("PLAYER") ? 1 : 0;
            return bImportant - aImportant;
        });
    }

    // TODO: perhaps we should also get elements with "pointer-events: none"
    return elements;
}
