"use strict";

import { Port, cfg, platform } from "../common/app.ts";
import { rgxHash } from "./utils.ts";
import type {
    DomRefs,
    HoverState,
    MediaCache,
    MediaPlaybackState,
    PopupState,
    TimerRegistry
} from "../types/viewer.ts";

interface SendToPayload {
    url?: string;
    name?: string;
    host?: number;
    active?: boolean;
}

interface DownloadMessage {
    cmd?: string;
    url?: string;
    urlName?: string;
    alterDownload?: boolean;
    blob?: Blob;
}

type MediaActionViewer = {
    dom: Pick<DomRefs, "CNT" | "VID" | "VIDEOJS" | "IMG" | "DIV" | "CAP">;
    hover: Pick<HoverState, "TRG">;
    media: Pick<MediaPlaybackState, "PLAYER" | "EXTENSION">;
    popup: Pick<PopupState, "fullZm" | "galleryState">;
};

interface MediaActionDeps {
    _: (msg: string) => string;
    cache: MediaCache;
    timers: TimerRegistry;
    popupRotation(): number;
    setPlayerNaturalSize(): void;
    show(): void;
    showMsg(msg: string): void;
    m_move(xyImg?: Array<number | boolean | null>): void;
    isVideo(): boolean;
    reset(): void;
}

async function canvasToPng(
    el: HTMLImageElement | HTMLVideoElement,
    doc: Document = document
): Promise<Blob> {
    const canvas = doc.createElement("canvas");
    const vid = el instanceof HTMLVideoElement ? el : null;
    const img = el instanceof HTMLImageElement ? el : null;
    canvas.width = vid?.videoWidth || img?.naturalWidth || el.clientWidth;
    canvas.height = vid?.videoHeight || img?.naturalHeight || el.clientHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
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

export async function imgToPngBlob(
    imgEl: HTMLImageElement,
    doc: Document = document
): Promise<Blob> {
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

export async function vidToPngBlob(vid: HTMLVideoElement, doc: Document = document): Promise<Blob> {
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
    await new Promise<void>((resolve, reject) => {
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

function copyTextFallback(text: string, doc: Document): void {
    const oncopy = function (ev: ClipboardEvent) {
        doc.removeEventListener("copy", oncopy);
        ev.clipboardData?.setData("text/plain", text);
        ev.preventDefault();
    };
    doc.addEventListener("copy", oncopy);
    doc.execCommand("copy");
}

export function copyTextToClipboard(text: string, doc: Document = document): void {
    if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
        navigator.clipboard.writeText(text).catch(() => copyTextFallback(text, doc));
        return;
    }
    copyTextFallback(text, doc);
}

export function imageSendTo(sf: SendToPayload, translate: (msg: string) => string): void {
    if ((!sf.url && !sf.name) || (sf.url && !sf.url.startsWith("http"))) {
        const scheme = typeof sf.url === "string" ? sf.url.slice(0, sf.url.indexOf(":") + 1) : "";
        alert(translate("INVALID_URL") + (scheme ? ": " + scheme : ""));
        return;
    }
    const urls: string[] = [];
    const hosts = (cfg.tls.sendToHosts ?? []) as unknown as Array<[string, string]>;
    for (let index = 0; index < hosts.length; ++index) {
        if (sf.host === index || (sf.host === undefined && hosts[index][0][0] === "+")) {
            urls.push(
                hosts[index][1]
                    .replace("%url", encodeURIComponent(sf.url || ""))
                    .replace("%raw_url", sf.url || "")
            );
        }
    }
    Port.send({ cmd: "open", url: urls, active: sf.active });
}

export function createMediaActionHelpers(
    slices: MediaActionViewer,
    win: Window,
    doc: Document,
    {
        _,
        cache,
        timers,
        popupRotation,
        setPlayerNaturalSize,
        show,
        showMsg,
        m_move,
        isVideo,
        reset
    }: MediaActionDeps
) {
    const flip = function (ori?: boolean) {
        const el = slices.dom.CNT === slices.dom.VIDEOJS ? slices.dom.VID : slices.dom.CNT;
        if (!el) return;
        const scaleObj = (el.scale as unknown as { h: number; v: number } | undefined) ?? {
            h: 1,
            v: 1
        };
        scaleObj[ori ? "h" : "v"] *= -1;
        el.scale = scaleObj as unknown as number;
        let transform =
            scaleObj.h !== 1 || scaleObj.v !== 1
                ? "scale(" + scaleObj.h + "," + scaleObj.v + ")"
                : "";
        if (el.curdeg) transform += " rotate(" + el.curdeg + "deg)";
        el.style.transform = transform;
    };

    const rotate = function (deg?: number | boolean) {
        const div = slices.dom.DIV;
        if (!div) return;
        const delta = typeof deg === "number" ? deg : deg ? 90 : -90;
        div.curdeg = ((((div.curdeg ?? 0) + delta) % 360) + 360) % 360;
        // a video turns inside its player instead, so the player's controls stay upright
        const popupDegrees = popupRotation();
        if (slices.dom.CAP && slices.dom.CAP.textContent && slices.dom.CAP.state !== 0) {
            slices.dom.CAP.style.display = popupDegrees ? "none" : "block";
        }
        div.style.transform = popupDegrees ? "rotate(" + popupDegrees + "deg)" : "";
        div.dataset.rotate = String(popupDegrees);
        if (slices.dom.VIDEOJS)
            slices.dom.VIDEOJS.dataset.rotate = String(
                slices.dom.CNT === slices.dom.VIDEOJS ? div.curdeg : 0
            );
        if (delta === 0) return;
        const isVideoPopup = slices.dom.CNT === slices.dom.VIDEOJS;
        if (isVideoPopup) setPlayerNaturalSize();
        if (!slices.popup.fullZm) {
            show();
        } else if (isVideoPopup && delta % 180) {
            // a quarter turn reshapes a video's player, which keeps its zoom by swapping its size
            m_move([true, null, parseInt(div.style.height, 10), parseInt(div.style.width, 10)]);
        } else {
            m_move();
        }
    };

    const copyImg = async function () {
        try {
            showMsg(_("COPY_IMG_START"));
            let blob: Blob;
            if (isVideo()) {
                blob = await vidToPngBlob(slices.dom.VID as HTMLVideoElement, doc);
            } else {
                blob = await imgToPngBlob(slices.dom.IMG as HTMLImageElement, doc);
            }

            await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
            showMsg(_("COPY_IMG_DONE"));
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error("Failed to copy image: ", err);
            showMsg(_("COPY_IMG_FAIL") + `: ${msg}`);
        }
    };

    const copyToClipboard = function (text: unknown, msg: unknown) {
        timers.clear("copy");
        if (typeof text !== "string" || !text) return;
        copyTextToClipboard(text, doc);
        showMsg(_(String(msg)));
    };

    const copyUrls = function (e?: Event | null, caption?: boolean) {
        const isDouble = timers.has("copy");
        timers.clear("copy");
        let text = "";
        let msg = "COPY_URL_DONE";

        if ((isDouble && e?.type === "keydown") || caption) {
            text = slices.hover.TRG?.IMGS_caption || "";
            msg = "COPY_CAPTION_DONE";
        } else if (slices.hover.TRG?.IMGS_album && (slices.popup.galleryState === 2 || isDouble)) {
            text = getAlbumClean().join("\n");
            msg = "COPY_URLS_DONE";
        }

        if (!text) {
            text = getSrc() || "";
        }

        timers.setTimeout("copy", copyToClipboard, isDouble || caption ? 0 : 500, text, msg);
    };

    const getSrc = function (): string | undefined {
        const raw =
            slices.media.EXTENSION?.IFRAME?.src ||
            (isVideo() ? slices.media.PLAYER?.src() : slices.dom.CNT?.src);
        return typeof raw === "string" ? raw : undefined;
    };

    const getAlbumClean = function (): string[] {
        const album = cache.getAlbum(slices.hover.TRG?.IMGS_album) || [];
        if (album.length === 0) return [];

        const urls: string[] = [];
        for (let index = 1; index < album.length; index++) {
            let item: unknown = album[index];
            if (!item) continue;
            if (
                Array.isArray(item) &&
                typeof item[1] === "string" &&
                item[1].startsWith("<imagus-extension")
            ) {
                const match = item[1].match(/url="([^"]+)"/);
                if (match) item = match[1];
            }
            let url: unknown = Array.isArray(item) ? item[0] : item;
            url = Array.isArray(url) ? url[0] : url;
            if (typeof url === "string") {
                const cleaned = url.replace(/^#/, "");
                if (cleaned && !cleaned.startsWith("data:image")) {
                    urls.push(cleaned);
                }
            }
        }
        return urls;
    };

    // `how` is "tab", "bg" (background tab), or "popup" (popup window).  Without it, the
    // toolbar click's button and modifiers decide.
    const openTab = async function (e?: MouseEvent | KeyboardEvent | null, how?: string) {
        let src = getSrc();
        const trgHref =
            slices.hover.TRG &&
            "href" in slices.hover.TRG &&
            typeof slices.hover.TRG.href === "string"
                ? slices.hover.TRG.href
                : undefined;
        if (slices.popup.galleryState === 2 && trgHref) {
            src = trgHref;
        }
        if (src) {
            src = src.replace(rgxHash, "");
            if (isVideo() && slices.media.PLAYER) {
                src += "#imagus_time=" + Math.floor(slices.media.PLAYER.currentTime());
            }
            const btn = e && "button" in e ? e.button : undefined;
            how ??=
                (e?.shiftKey && btn === undefined) || (e?.ctrlKey && btn === 0) || btn === 1
                    ? "bg"
                    : (e?.shiftKey && btn === 0) || e?.ctrlKey
                      ? "popup"
                      : "tab";

            if (how === "bg") {
                Port.send({ cmd: "open", url: src, active: false });
            } else if (how === "popup") {
                const width =
                    slices.media.PLAYER?.videoWidth() ||
                    slices.dom.CNT?.naturalWidth ||
                    slices.dom.CNT?.clientWidth ||
                    0;
                const height =
                    slices.media.PLAYER?.videoHeight() ||
                    slices.dom.CNT?.naturalHeight ||
                    slices.dom.CNT?.clientHeight ||
                    0;
                Port.send({
                    cmd: "open",
                    url: src,
                    active: true,
                    inWindow: true,
                    width: Math.min(width, window.screen.width),
                    height: Math.min(height, window.screen.height),
                    top: Math.max(0, Math.floor((window.screen.height - height) / 2)),
                    left: Math.max(0, Math.floor((window.screen.width - width) / 2))
                });
            } else {
                Port.send({ cmd: "open", url: src, active: true });
            }

            if (how !== "bg") reset();
        }
    };

    async function download(msg?: DownloadMessage) {
        if (!msg) showMsg(_("DOWNLOAD_START"));
        let src = msg?.url || getSrc();

        if (slices.popup.galleryState === 2) {
            const album = cache.getAlbum(slices.hover.TRG?.IMGS_album) || [];
            if (album.length) {
                const idx = album[0] as number;
                const entry = album[idx] as unknown[] | undefined;
                if (entry?.[0]) {
                    const candidate = Array.isArray(entry[0]) ? entry[0][0] : entry[0];
                    if (typeof candidate === "string") src = candidate;
                }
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
                const blob = await resp.blob();
                msg.url = URL.createObjectURL(blob);
                msg.urlName = src
                    .substr(src.lastIndexOf("/") + 1)
                    .split("#")[0]
                    .split("?")[0];
                if (platform === "firefox") {
                    msg.blob = blob;
                }

                Port.send(msg);
            } catch (e) {
                const errMsg = e instanceof Error ? e.message : String(e);
                showMsg(_("DOWNLOAD_FAILED") + ": " + errMsg);
            }
        } else {
            const album = cache.getAlbum(slices.hover.TRG?.IMGS_album) || [];
            const activeEntry = album.length
                ? (album[album[0] as number] as unknown[] | undefined)
                : undefined;
            const filename = album.length
                ? activeEntry?.[3]
                : slices.hover.TRG?.IMGS_filename ||
                  slices.dom.CNT?.filename ||
                  slices.dom.VID?.filename ||
                  slices.dom.IMG?.filename;

            const topDomain = /^.*?((?:[^./]*\.)?(?:[^./]{2,3}\.)?[^./?#]+)($|\?|\/|#).*/;
            const urlPrefix = /^(https?:\/\/)?(www\.)?/;
            const getDomain = (rawUrl: unknown) => {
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
            const trgHref =
                slices.hover.TRG &&
                "href" in slices.hover.TRG &&
                typeof slices.hover.TRG.href === "string"
                    ? slices.hover.TRG.href
                    : "";
            const resolvedObj = slices.hover.TRG?.IMGS_c_resolved as { URL?: string } | undefined;
            const link =
                trgHref ||
                (typeof slices.hover.TRG?.IMGS_c === "string" ? slices.hover.TRG.IMGS_c : "") ||
                resolvedObj?.URL ||
                "";

            const pageDomain = win.location.hostname
                .replace(urlPrefix, "")
                .replace(topDomain, "$1")
                .toLowerCase();
            const linkDomain = getDomain(link);
            const fileDomain = getDomain(src);

            const hasAudio =
                slices.dom.CNT &&
                "audio" in slices.dom.CNT &&
                Boolean((slices.dom.CNT as { audio?: unknown }).audio);
            const type = isVideo() ? "video" : hasAudio ? "audio" : "img";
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
