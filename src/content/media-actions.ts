"use strict";

import { Port, cfg, platform } from "../common/app.ts";
import { rgxHash } from "./utils.ts";

async function canvasToPng(el: any, doc: Document = document) {
    const canvas = doc.createElement("canvas");
    canvas.width = el.videoWidth || el.naturalWidth || el.clientWidth;
    canvas.height = el.videoHeight || el.naturalHeight || el.clientHeight;
    const ctx = canvas.getContext("2d")!;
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

export async function imgToPngBlob(imgEl: any, doc: Document = document) {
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
 * @param {object} viewer
 * @param {Window} win
 * @param {Document} doc
 * @param {{ _: Function, cache: ReturnType<import("./cache.ts").createMediaCache>, timers: ReturnType<import("./timers.ts").createTimerRegistry> }} deps
 */
export function createMediaActionHelpers(viewer, win, doc, { _, cache, timers }) {
    var flip = function (ori) {
        const el = viewer.CNT === viewer.VIDEOJS ? viewer.VID : viewer.CNT;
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
        if (!viewer.DIV) return;
        deg = typeof deg === "number" ? deg : deg ? 90 : -90;
        viewer.DIV.curdeg = (((viewer.DIV.curdeg + deg) % 360) + 360) % 360;
        // a video turns inside its player instead, so the player's controls stay upright
        const popupDegrees = viewer.popupRotation();
        if (viewer.CAP && viewer.CAP.textContent && viewer.CAP.state !== 0) {
            viewer.CAP.style.display = popupDegrees ? "none" : "block";
        }
        viewer.DIV.style.transform = popupDegrees ? "rotate(" + popupDegrees + "deg)" : "";
        viewer.DIV.dataset.rotate = popupDegrees;
        if (viewer.VIDEOJS)
            viewer.VIDEOJS.dataset.rotate = viewer.CNT === viewer.VIDEOJS ? viewer.DIV.curdeg : 0;
        if (deg === 0) return;
        const isVideo = viewer.CNT === viewer.VIDEOJS;
        if (isVideo) viewer.setPlayerNaturalSize();
        if (!viewer.fullZm) {
            viewer.show();
        } else if (isVideo && deg % 180) {
            // a quarter turn reshapes a video's player, which keeps its zoom by swapping its size
            viewer.m_move([
                true,
                null,
                parseInt(viewer.DIV.style.height, 10),
                parseInt(viewer.DIV.style.width, 10)
            ]);
        } else {
            viewer.m_move();
        }
    };

    var copyImg = async function () {
        try {
            viewer.showMsg(_("COPY_IMG_START"));
            let blob;
            if (viewer.isVideo()) {
                blob = await vidToPngBlob(viewer.VID, doc);
            } else {
                blob = await imgToPngBlob(viewer.IMG, doc);
            }

            await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
            viewer.showMsg(_("COPY_IMG_DONE"));
        } catch (err) {
            console.error("Failed to copy image: ", err);
            viewer.showMsg(_("COPY_IMG_FAIL") + `: ${err.message}`);
        }
    };

    var copyToClipboard = function (text, msg) {
        timers.clear("copy");
        if (!text) return;
        copyTextToClipboard(text, doc);
        viewer.showMsg(_(msg));
    };

    var copyUrls = function (e, caption) {
        let isDouble = timers.has("copy");
        timers.clear("copy");
        let text = "";
        let msg = "COPY_URL_DONE";

        if ((isDouble && e?.type === "keydown") || caption) {
            text = viewer.TRG?.IMGS_caption || "";
            msg = "COPY_CAPTION_DONE";
        } else if (viewer.TRG?.IMGS_album && (viewer.galleryState === 2 || isDouble)) {
            text = getAlbumClean().join("\n");
            msg = "COPY_URLS_DONE";
        }

        if (!text) {
            text = getSrc() || "";
        }

        timers.setTimeout("copy", copyToClipboard, isDouble || caption ? 0 : 500, text, msg);
    };

    var getSrc = function () {
        let src =
            viewer.EXTENSION?.IFRAME?.src ||
            (viewer.isVideo() ? viewer.PLAYER?.src() : viewer.CNT.src);
        return src;
    };

    var getAlbumClean = function () {
        const album = cache.getAlbum(viewer.TRG?.IMGS_album) || [];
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
        if (viewer.galleryState === 2 && viewer.TRG?.href) {
            src = viewer.TRG.href;
        }
        if (src) {
            src = src.replace(rgxHash, "");
            if (viewer.isVideo()) {
                src += "#imagus_time=" + Math.floor(viewer.PLAYER.currentTime());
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
                    viewer.PLAYER?.videoWidth() ||
                    viewer.CNT.naturalWidth ||
                    viewer.CNT.clientWidth ||
                    0;
                const h =
                    viewer.PLAYER?.videoHeight() ||
                    viewer.CNT.naturalHeight ||
                    viewer.CNT.clientHeight ||
                    0;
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

            if (how !== "bg") viewer.reset();
        }
    };

    async function download(msg) {
        if (!msg) viewer.showMsg(_("DOWNLOAD_START"));
        let src = msg?.url || getSrc();

        if (viewer.galleryState === 2) {
            let album = cache.getAlbum(viewer.TRG?.IMGS_album) || [];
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
                viewer.showMsg(_("DOWNLOAD_FAILED") + ": " + (e.message || e));
            }
        } else {
            const album = cache.getAlbum(viewer.TRG?.IMGS_album) || [];
            const filename = album.length
                ? album[album[0]]?.[3]
                : viewer.TRG?.IMGS_filename ||
                  viewer.CNT?.filename ||
                  viewer.VID?.filename ||
                  viewer.IMG?.filename;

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
                viewer.TRG?.href ||
                (typeof viewer.TRG?.IMGS_c === "string" ? viewer.TRG.IMGS_c : "") ||
                viewer.TRG?.IMGS_c_resolved?.URL ||
                "";

            const pageDomain = win.location.hostname
                .replace(urlPrefix, "")
                .replace(topDomain, "$1")
                .toLowerCase();
            const linkDomain = getDomain(link);
            const fileDomain = getDomain(src);

            const type = viewer.isVideo() ? "video" : viewer.CNT?.audio ? "audio" : "img";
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
