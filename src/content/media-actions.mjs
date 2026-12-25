"use strict";

import { Port, cfg, platform } from "../common/app.mjs";
import { rgxHash } from "./utils.mjs";

async function canvasToPng(el, doc = document) {
    const canvas = doc.createElement("canvas");
    canvas.width = el.videoWidth || el.naturalWidth || el.clientWidth;
    canvas.height = el.videoHeight || el.naturalHeight || el.clientHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => {
        try {
            canvas.toBlob(
                (blob) => (blob ? resolve(blob) : reject(new Error("Image export failed"))),
                "image/png"
            );
        } catch (error) {
            reject(error);
        }
    });
}

export async function imgToPngBlob(imgEl, doc = document) {
    try {
        return await canvasToPng(imgEl, doc);
    } catch {
        // Retry with crossOrigin enabled below.
    }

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
    } catch {
        // Retry with crossOrigin enabled below.
    }

    // try workaround with CORS
    const offscreenVid = doc.createElement("video");
    offscreenVid.crossOrigin = "anonymous";
    const targetTime = vid.currentTime;
    const cleanup = () => {
        offscreenVid.onloadeddata = null;
        offscreenVid.onseeked = null;
        offscreenVid.onerror = null;
    };
    await new Promise((resolve, reject) => {
        offscreenVid.onerror = () => {
            cleanup();
            reject(new Error("CORS or load failure"));
        };
        offscreenVid.onloadeddata = () => {
            if (targetTime > 0) {
                offscreenVid.onseeked = () => {
                    cleanup();
                    resolve();
                };
                offscreenVid.currentTime = targetTime;
            } else {
                cleanup();
                resolve();
            }
        };
        offscreenVid.src = vid.currentSrc || vid.src;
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
    if ((!sf.url && !sf.name) || (sf.url && !/^http/.test(sf.url))) {
        const scheme = typeof sf.url === "string" ? sf.url.slice(0, sf.url.indexOf(":") + 1) : "";
        alert(translate("INVALID_URL") + (scheme ? ": " + scheme : ""));
        return;
    }
    const urls = [];
    const hosts = cfg.tls.sendToHosts;
    for (let i = 0; i < hosts.length; ++i) {
        if (sf.host === i || (sf.host === undefined && hosts[i][0][0] === "+")) {
            urls.push(
                hosts[i][1].replace("%url", encodeURIComponent(sf.url)).replace("%raw_url", sf.url)
            );
        }
    }
    Port.send({ cmd: "open", url: urls, active: sf.active });
}

/**
 * @param {object} PVI
 * @param {Window} win
 * @param {Document} doc
 * @param {{ _: Function, cache: ReturnType<import("./cache.mjs").createMediaCache>, timers: ReturnType<import("./timers.mjs").createTimerRegistry> }} deps
 */
export function createMediaActionHelpers(PVI, win, doc, { _, cache, timers }) {
    var flip = function (ori) {
        const el = PVI.CNT === PVI.VIDEOJS ? PVI.VID : PVI.CNT;
        if (!el.scale) el.scale = { h: 1, v: 1 };
        el.scale[ori ? "h" : "v"] *= -1;
        ori =
            el.scale.h !== 1 || el.scale.v !== 1
                ? "scale(" + el.scale.h + "," + el.scale.v + ")"
                : "";
        if (el.curdeg) ori += " rotate(" + el.curdeg + "deg)";
        el.style.transform = ori;
    };

    var rotate = function (deg) {
        if (!PVI.DIV) return;
        deg = typeof deg === "number" ? deg : deg ? 90 : -90;
        PVI.DIV.curdeg = (((PVI.DIV.curdeg + deg) % 360) + 360) % 360;
        // a video turns inside its player instead, so the player's controls stay upright
        const popupDegrees = PVI.popupRotation();
        if (PVI.CAP && PVI.CAP.textContent && PVI.CAP.state !== 0) {
            PVI.CAP.style.display = popupDegrees ? "none" : "block";
        }
        PVI.DIV.style.transform = popupDegrees ? "rotate(" + popupDegrees + "deg)" : "";
        PVI.DIV.dataset.rotate = popupDegrees;
        if (PVI.VIDEOJS) PVI.VIDEOJS.dataset.rotate = PVI.CNT === PVI.VIDEOJS ? PVI.DIV.curdeg : 0;
        if (deg === 0) return;
        const isVideo = PVI.CNT === PVI.VIDEOJS;
        if (isVideo) PVI.setPlayerNaturalSize();
        if (!PVI.fullZm) {
            PVI.show();
        } else if (isVideo && deg % 180) {
            // a quarter turn reshapes a video's player, which keeps its zoom by swapping its size
            PVI.m_move([
                true,
                null,
                parseInt(PVI.DIV.style.height, 10),
                parseInt(PVI.DIV.style.width, 10)
            ]);
        } else {
            PVI.m_move();
        }
    };

    var copyImg = async function () {
        try {
            PVI.showMsg(_("COPY_IMG_START"));
            let blob;
            if (PVI.isVideo()) {
                blob = await vidToPngBlob(PVI.VID, doc);
            } else {
                blob = await imgToPngBlob(PVI.IMG, doc);
            }

            await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
            PVI.showMsg(_("COPY_IMG_DONE"));
        } catch (err) {
            console.error("Failed to copy image: ", err);
            PVI.showMsg(_("COPY_IMG_FAIL") + `: ${err.message}`);
        }
    };

    var copyToClipboard = function (text, msg) {
        timers.clear("copy");
        if (!text) return;
        copyTextToClipboard(text, doc);
        PVI.showMsg(_(msg));
    };

    var copyUrls = function (e, caption) {
        let isDouble = timers.has("copy");
        timers.clear("copy");
        let text = "";
        let msg = "COPY_URL_DONE";

        if ((isDouble && e?.type === "keydown") || caption) {
            text = PVI.TRG?.IMGS_caption || "";
            msg = "COPY_CAPTION_DONE";
        } else if (PVI.TRG?.IMGS_album && (PVI.galleryState === 2 || isDouble)) {
            text = getAlbumClean().join("\n");
            msg = "COPY_URLS_DONE";
        }

        if (!text) {
            text = getSrc() || "";
        }

        timers.setTimeout("copy", copyToClipboard, isDouble || caption ? 0 : 500, text, msg);
    };

    var getSrc = function () {
        let src = PVI.EXTENSION?.IFRAME?.src || (PVI.isVideo() ? PVI.PLAYER?.src() : PVI.CNT.src);
        return src;
    };

    var getAlbumClean = function () {
        const album = cache.getAlbum(PVI.TRG?.IMGS_album) || [];
        if (album.length === 0) return [];

        const urls = [];
        for (let i = 1; i < album.length; i++) {
            let item = album[i];
            if (!item) continue;
            if (item[1]?.startsWith?.("<imagus-extension")) {
                const match = item[1].match(/url="([^"]+)"/);
                if (match) item = match[1];
            }
            let url = Array.isArray(item) ? item[0] : item;
            url = Array.isArray(url) ? url[0] : url;
            url = url?.replace?.(/^#/, "");
            if (url && !url.startsWith("data:image")) {
                urls.push(url);
            }
        }
        return urls;
    };

    // `how` is "tab", "bg" (background tab), or "popup" (popup window).  Without it, the
    // toolbar click's button and modifiers decide.
    var openTab = async function (e, how) {
        let src = getSrc();
        if (PVI.galleryState === 2 && PVI.TRG?.href) {
            src = PVI.TRG.href;
        }
        if (src) {
            src = src.replace(rgxHash, "");
            if (PVI.isVideo()) {
                src += "#imagus_time=" + Math.floor(PVI.PLAYER.currentTime());
            }
            how ??=
                (e.shiftKey && e.button === undefined) ||
                (e.ctrlKey && e.button === 0) ||
                e.button === 1
                    ? "bg"
                    : (e.shiftKey && e.button === 0) || e.ctrlKey
                      ? "popup"
                      : "tab";

            if (how === "bg") {
                Port.send({ cmd: "open", url: src, active: false });
            } else if (how === "popup") {
                const w =
                    PVI.PLAYER?.videoWidth() || PVI.CNT.naturalWidth || PVI.CNT.clientWidth || 0;
                const h =
                    PVI.PLAYER?.videoHeight() || PVI.CNT.naturalHeight || PVI.CNT.clientHeight || 0;
                Port.send({
                    cmd: "open",
                    url: src,
                    active: true,
                    inWindow: true,
                    width: Math.min(w, window.screen.width),
                    height: Math.min(h, window.screen.height),
                    top: Math.max(0, Math.floor((window.screen.height - h) / 2)),
                    left: Math.max(0, Math.floor((window.screen.width - w) / 2))
                });
            } else {
                Port.send({ cmd: "open", url: src, active: true });
            }

            if (how !== "bg") PVI.reset();
        }
    };

    async function download(msg) {
        if (!msg) PVI.showMsg(_("DOWNLOAD_START"));
        let src = msg?.url || getSrc();

        if (PVI.galleryState === 2) {
            let album = cache.getAlbum(PVI.TRG?.IMGS_album) || [];
            if (album.length) {
                src = album[album[0]]?.[0] || src;
                if (Array.isArray(src)) src = src[0];
            }
        }

        if (!src) return;

        if (msg?.alterDownload) {
            try {
                let resp = await fetch(src);
                if (!resp.ok) {
                    resp = await fetch(src, { credentials: "include" });
                }
                if (!resp.ok) {
                    throw new Error(`${resp.status} ${resp.statusText}`);
                }
                resp = await resp.blob();
                msg.url = URL.createObjectURL(resp);
                msg.urlName = src
                    .substr(src.lastIndexOf("/") + 1)
                    .split("#")[0]
                    .split("?")[0];
                if (platform === "firefox") {
                    msg.blob = resp;
                }

                Port.send(msg);
            } catch (e) {
                PVI.showMsg(_("DOWNLOAD_FAILED") + ": " + (e.message || e));
            }
        } else {
            const album = cache.getAlbum(PVI.TRG?.IMGS_album) || [];
            const filename = album.length
                ? album[album[0]]?.[3]
                : PVI.TRG?.IMGS_filename ||
                  PVI.CNT?.filename ||
                  PVI.VID?.filename ||
                  PVI.IMG?.filename;

            const topDomain = /^.*?((?:[^./]*\.)?(?:[^./]{2,3}\.)?[^./?#]+)($|\?|\/|#).*/;
            const urlPrefix = /^(https?:\/\/)?(www\.)?/;
            const getDomain = (rawUrl) => {
                if (typeof rawUrl !== "string" || !rawUrl) return "";
                try {
                    return new URL(rawUrl).hostname
                        .replace(urlPrefix, "")
                        .replace(topDomain, "$1")
                        .toLowerCase();
                } catch {
                    return "";
                }
            };
            const link =
                PVI.TRG?.href ||
                (typeof PVI.TRG?.IMGS_c === "string" ? PVI.TRG.IMGS_c : "") ||
                PVI.TRG?.IMGS_c_resolved?.URL ||
                "";

            const pageDomain = win.location.hostname
                .replace(urlPrefix, "")
                .replace(topDomain, "$1")
                .toLowerCase();
            const linkDomain = getDomain(link);
            const fileDomain = getDomain(src);

            const type = PVI.isVideo() ? "video" : PVI.CNT?.audio ? "audio" : "img";
            Port.send({
                cmd: "download",
                url: src,
                priorityExt: src.match(/#([\da-z]{3,4})$/)?.[1],
                ext: { img: "jpg", video: "mp4", audio: "mp3" }[type],
                filename,
                pageDomain,
                linkDomain,
                fileDomain
            });
        }
    }

    return {
        flip,
        rotate,
        copyImg,
        copyToClipboard,
        copyUrls,
        getSrc,
        getAlbumClean,
        openTab,
        download
    };
}
