"use strict";

import { targetMeta } from "../resolver/rule-host.ts";
import type { MediaCache, TimerRegistry, ViewerSlices } from "../../types/viewer.ts";

type MediaActionViewer = Pick<ViewerSlices, "dom" | "hover" | "media" | "popup">;

interface MediaActionDeps {
    _: (msg: string) => string;
    cache: MediaCache;
    timers: TimerRegistry;
    popupRotation(): number;
    setPlayerNaturalSize(): void;
    show(): void;
    showMsg(msg: string): void;
    onMouseMove(xyImg?: Array<number | boolean | null>): void;
    isVideo(): boolean;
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
        onMouseMove,
        isVideo
    }: MediaActionDeps
) {
    const flip = function (ori?: boolean) {
        const el = slices.dom.media === slices.dom.videojs ? slices.dom.video : slices.dom.media;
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
        if (el.rotationDeg) transform += " rotate(" + el.rotationDeg + "deg)";
        el.style.transform = transform;
    };

    const rotate = function (deg?: number | boolean) {
        const div = slices.dom.popup;
        if (!div) return;
        const delta = typeof deg === "number" ? deg : deg ? 90 : -90;
        div.rotationDeg = ((((div.rotationDeg ?? 0) + delta) % 360) + 360) % 360;
        // a video turns inside its player instead, so the player's controls stay upright
        const popupDegrees = popupRotation();
        if (
            slices.dom.caption &&
            slices.dom.caption.textContent &&
            slices.dom.caption.state !== 0
        ) {
            slices.dom.caption.style.display = popupDegrees ? "none" : "block";
        }
        div.style.transform = popupDegrees ? "rotate(" + popupDegrees + "deg)" : "";
        div.dataset.rotate = String(popupDegrees);
        if (slices.dom.videojs)
            slices.dom.videojs.dataset.rotate = String(
                slices.dom.media === slices.dom.videojs ? div.rotationDeg : 0
            );
        if (delta === 0) return;
        const isVideoPopup = slices.dom.media === slices.dom.videojs;
        if (isVideoPopup) setPlayerNaturalSize();
        if (!slices.popup.fullZoom) {
            show();
        } else if (isVideoPopup && delta % 180) {
            // a quarter turn reshapes a video's player, which keeps its zoom by swapping its size
            onMouseMove([
                true,
                null,
                parseInt(div.style.height, 10),
                parseInt(div.style.width, 10)
            ]);
        } else {
            onMouseMove();
        }
    };

    const copyImg = async function () {
        try {
            showMsg(_("COPY_IMG_START"));
            let blob: Blob;
            if (isVideo()) {
                blob = await vidToPngBlob(slices.dom.video as HTMLVideoElement, doc);
            } else {
                blob = await imgToPngBlob(slices.dom.image as HTMLImageElement, doc);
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
            text = targetMeta.getCaption(slices.hover.target) || "";
            msg = "COPY_CAPTION_DONE";
        } else if (
            targetMeta.getAlbumId(slices.hover.target) &&
            (slices.popup.galleryState === 2 || isDouble)
        ) {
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
            slices.media.extension?.iframe?.src ||
            (isVideo() ? slices.media.player?.src() : slices.dom.media?.src);
        return typeof raw === "string" ? raw : undefined;
    };

    const getAlbumClean = function (): string[] {
        const album = cache.getAlbum(targetMeta.getAlbumId(slices.hover.target)) || [];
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

    return {
        flip,
        rotate,
        copyImg,
        copyToClipboard,
        copyUrls,
        getSrc,
        getAlbumClean
    };
}
