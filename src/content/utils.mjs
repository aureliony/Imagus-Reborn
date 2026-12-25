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

export function shouldResetForStyleChange(oldValue, bgImage, currentCssText = "") {
    if (bgImage && !(oldValue && oldValue.indexOf(bgImage.slice(5, -2)) !== -1)) {
        return true;
    }
    if (oldValue && oldValue.indexOf("opacity") !== -1) {
        return true;
    }
    return currentCssText.indexOf("opacity") !== -1;
}

export function serializeEvent(e) {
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

export function pdsp(e, d, p) {
    if (!e || !e.preventDefault) return;
    if (d === undefined || d === true) e.preventDefault();
    if (p !== false && e.stopImmediatePropagation) e.stopImmediatePropagation();
}

export function isTextInput(target) {
    const nodeName = target?.nodeName?.toUpperCase();
    return (
        !!target && (!!target.isContentEditable || nodeName === "INPUT" || nodeName === "TEXTAREA")
    );
}

export function checkBG(imgs) {
    if (imgs)
        if (
            Array.isArray(
                (imgs = imgs.match(
                    /\burl\(([^'")][^)]*|"[^"\\]+(?:\\.[^"\\]*)*|'[^'\\]+(?:\\.[^'\\]*)*)(?=['"]?\))/g
                ))
            )
        ) {
            let i = imgs.length;
            while (i--) imgs[i] = imgs[i].slice(/'|"/.test(imgs[i][4]) ? 5 : 4);
            return imgs;
        }
    return null;
}

export function checkIMG(node, doc = document) {
    let nname = node.nodeName.toUpperCase();
    if (nname === "IMG" || node.type === "image" || nname === "EMBED") return node.src;
    else if (nname === "CANVAS") return node.toDataURL();
    else if (nname === "OBJECT" && node.data) return node.data;
    else if (nname === "AREA") {
        const img = doc.querySelector('img[usemap="#' + node.parentNode.name + '"]');
        return img ? img.src : null;
    } else if (nname === "VIDEO") {
        nname = doc.createElement("canvas");
        nname.width = node.clientWidth;
        nname.height = node.clientHeight;
        nname.getContext("2d").drawImage(node, 0, 0, nname.width, nname.height);
        return nname.toDataURL("image/jpeg");
    } else if (nname === "SVG") {
        const svg = new XMLSerializer().serializeToString(node);
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } else if (node.poster) {
        return node.poster;
    }
    return null;
}

export function getElementsFromPoint(x, y, importantFirst = true, doc = document) {
    let limit = 20;
    const elements = doc.elementsFromPoint(x, y);
    while (elements?.[0]?.shadowRoot && limit-- > 0) {
        let newElems = elements[0].shadowRoot.elementsFromPoint(x, y);
        newElems = newElems.filter((e) => elements[0].shadowRoot.contains(e));
        if (!newElems.length) break;
        elements.unshift(...newElems);
    }

    if (importantFirst) {
        const importantTags = ["VIDEO", "IMG", "A"];
        elements.sort((a, b) => {
            const A = a?.nodeName?.toUpperCase() || "";
            const B = b?.nodeName?.toUpperCase() || "";
            const aImportant = importantTags.includes(A) || A.includes("PLAYER");
            const bImportant = importantTags.includes(B) || B.includes("PLAYER");
            return bImportant - aImportant;
        });
    }

    // TODO: perhaps we should also get elements with "pointer-events: none"
    return elements;
}
