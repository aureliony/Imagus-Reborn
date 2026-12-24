"use strict";

import { Port, cfg } from "../common/app.js";

export async function canvasToPng(el, doc = document) {
    const canvas = doc.createElement("canvas");
    canvas.width = el.videoWidth || el.naturalWidth || el.clientWidth;
    canvas.height = el.videoHeight || el.naturalHeight || el.clientHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => {
        try {
            canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Image export failed")), "image/png");
        } catch (error) {
            reject(error);
        }
    });
}

export async function imgToPngBlob(imgEl, doc = document) {
    try {
        return await canvasToPng(imgEl, doc);
    } catch { }

    // try workaround with CORS
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => canvasToPng(img, doc).then(resolve).catch(reject);
        img.onerror = () => reject(new Error("Failed to load image"));
        img.src = imgEl.src;
    });
}

export async function vidToPngBlob(vid, doc = document) {
    try {
        return await canvasToPng(vid, doc);
    } catch { }

    // try workaround with CORS
    const offscreenVid = doc.createElement("video");
    offscreenVid.crossOrigin = "anonymous";
    offscreenVid.src = vid.currentSrc || vid.src;
    offscreenVid.currentTime = vid.currentTime;
    await new Promise((resolve, reject) => {
        offscreenVid.onseeked = resolve;
        offscreenVid.onerror = () => reject(new Error("CORS or load failure"));
    });
    setTimeout(() => {
        offscreenVid.removeAttribute("src");
        offscreenVid.load();
    }, 100);

    return await canvasToPng(offscreenVid, doc);
}

export function copyTextToClipboard(text, doc = document) {
    const oncopy = function (ev) {
        this.removeEventListener(ev.type, oncopy);
        ev.clipboardData.setData("text/plain", text);
        ev.preventDefault();
    };
    doc.addEventListener("copy", oncopy);
    doc.execCommand("copy");
}

export function imageSendTo(sf, translate) {
    if ((!sf.url && !sf.name && !sf.url) || (sf.url && !/^http/.test(sf.url))) {
        alert(translate("INVALID_URL") + ": " + sf.url.slice(0, sf.url.indexOf(":") + 1));
        return;
    }
    const urls = [];
    const hosts = cfg.tls.sendToHosts;
    for (let i = 0; i < hosts.length; ++i) {
        if (sf.host === i || (sf.host === undefined && hosts[i][0][0] === "+")) {
            urls.push(hosts[i][1].replace("%url", encodeURIComponent(sf.url)).replace("%raw_url", sf.url));
        }
    }
    Port.send({ cmd: "open", url: urls, active: sf.active });
}
