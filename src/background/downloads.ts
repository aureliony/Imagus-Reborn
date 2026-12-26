"use strict";

import type { ContentMessage, DownloadCommandMessage } from "../types/messages.ts";
import { errMsg } from "./storage.ts";
import type { ServiceRuntimeState } from "./storage.ts";

export interface PendingDownload {
    msg: DownloadCommandMessage;
    sendResponse?: (response?: unknown) => void;
    frameId?: number;
    suggested: boolean;
    url: string;
    blobUrl: string | null;
}

// Media extensions that a sieve-supplied filename may already end with. Any other trailing
// ".something" (e.g., "Mr. Bean") is treated as part of the name.
export const mediaFileExtension =
    /\.(?:jpe?g|jfif|png|apng|gif|webp|avif|heic|heif|bmp|svg|tiff?|ico|mp4|m4v|webm|mov|mkv|ogv|avi|mp3|m4a|aac|ogg|oga|opus|flac|wav)$/i;

// Produces a filename that passes both browsers' downloads API validation, which rejects
// (rather than fixes) names that their own sanitizers would change.
export function sanitizeFilename(filename: string): string {
    return (
        filename
            // Invisible format characters (e.g., the zero-width joiner in emoji sequences)
            .replace(/\p{Cf}/gu, "")
            // Invalid chars (\ / : * ? " < > |), control chars, and line/paragraph separators
            .replace(/[\\/:*?"<>|\p{Cc}\p{Zl}\p{Zp}]/gu, "_")
            // Firefox normalizes other space separators (e.g., no-break space) to a plain space
            .replace(/\p{Zs}/gu, " ")
            // Leading/trailing whitespace, periods, and tildes
            .replace(/^[\s.~]+|[\s.~]+$/gu, "")
    );
}

export function getDownloadDirectory(
    msg: Record<string, unknown>,
    rawSaveDir: string | undefined,
    now: Date = new Date()
): string {
    let dir = (rawSaveDir ?? "").trim();
    if (!dir) return "";

    if (typeof msg.pageDomain === "string" && msg.pageDomain) {
        dir = dir.replace(/\{page_domain\}/gi, msg.pageDomain);
    }
    if (typeof msg.linkDomain === "string" && msg.linkDomain) {
        dir = dir.replace(/\{link_domain\}/gi, msg.linkDomain);
    }
    if (typeof msg.fileDomain === "string" && msg.fileDomain) {
        dir = dir.replace(/\{file_domain\}/gi, msg.fileDomain);
    }

    dir = dir.replace(/\{Y\}/gi, String(now.getFullYear()));
    dir = dir.replace(/\{M\}/gi, String(now.getMonth() + 1).padStart(2, "0"));
    dir = dir.replace(/\{D\}/gi, String(now.getDate()).padStart(2, "0"));

    dir = dir.replace(/^[/.]+/, "").replace(/\/+$/, "");
    dir = dir.replace(/\{[^}]+\}/g, "unknown");

    return dir;
}

export function getFilenameFromUrl(url: string): string | undefined {
    try {
        const urlObj = new URL(url);
        const pathname = urlObj.pathname;
        const lastSegment = pathname.substring(pathname.lastIndexOf("/") + 1);
        return lastSegment || undefined;
    } catch {
        return undefined;
    }
}

export async function getFilenameFromHeaders(url: string): Promise<string | undefined> {
    try {
        const resp = await fetch(url, { method: "HEAD" });
        const disposition = resp.headers.get("Content-Disposition") || "";
        const match = /filename[^;=\n]*=["']?([^"';\n]*)/.exec(disposition);
        return match?.[1];
    } catch {
        return undefined;
    }
}

export function createDownloadManager({
    state,
    manifestName,
    platform,
    sendTabMessage
}: {
    state: ServiceRuntimeState;
    manifestName: string;
    platform: "firefox" | "chrome";
    sendTabMessage: (
        tabId: number,
        message: ContentMessage,
        options?: chrome.tabs.MessageSendOptions
    ) => void;
}) {
    const downloadItems: Record<number, PendingDownload> = {};
    const pendingDownloads: PendingDownload[] = [];

    function enableRenaming() {
        // onDeterminingFilename exists only in Chrome.
        if (platform === "firefox") return;
        chrome.downloads.onDeterminingFilename?.addListener(suggestName);
    }

    function disableRenaming() {
        if (platform === "firefox") return;
        if (
            !pendingDownloads.length &&
            !Object.values(downloadItems).some((item) => !item.suggested)
        ) {
            chrome.downloads.onDeterminingFilename?.removeListener(suggestName);
        }
    }

    function suggestName(
        item: chrome.downloads.DownloadItem,
        suggest: (suggestion?: chrome.downloads.FilenameSuggestion) => void
    ) {
        let entry = downloadItems[item.id];
        if (!entry) {
            const pendingIdx = pendingDownloads.findIndex(
                (pending) =>
                    pending.url === item.url || (item.finalUrl && pending.url === item.finalUrl)
            );
            if (pendingIdx === -1) return;
            entry = pendingDownloads.splice(pendingIdx, 1)[0];
            downloadItems[item.id] = entry;
        }
        const { msg } = entry;

        if (!msg.alterDownload && item.mime === "text/html") {
            // Canceling download of HTML files, most probably an error page.
            chrome.downloads.cancel(item.id);
            chrome.downloads.erase({ id: item.id });

            // Request alternative download method.
            msg.alterDownload = true;
            if (entry.sendResponse) {
                entry.sendResponse(msg);
            } else if (msg.tabId !== undefined) {
                sendTabMessage(
                    msg.tabId,
                    msg,
                    entry.frameId !== undefined ? { frameId: entry.frameId } : undefined
                );
            }
            if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
            delete downloadItems[item.id];
            disableRenaming();
            return;
        }

        const dir = getDownloadDirectory(msg, state.cachedPrefs?.hz?.saveDir);
        const fn = msg.filename || item.filename;
        suggest({
            filename: fn ? (dir ? `${dir}/${fn}` : fn) : "",
            conflictAction: "uniquify"
        });
        entry.suggested = true;
        disableRenaming();
    }

    function handleDownloadChanged(delta: chrome.downloads.DownloadDelta) {
        const entry = downloadItems[delta.id];
        if (!entry) return;
        const { msg, sendResponse } = entry;

        if (
            !msg.alterDownload &&
            ((delta.error && !delta.error.current?.startsWith("USER_")) ||
                /\.html?$/i.exec(delta.filename?.current || ""))
        ) {
            // Canceling download of HTML files, most probably an error page.
            chrome.downloads.cancel(delta.id);
            chrome.downloads.erase({ id: delta.id });

            // Request alternative download method.
            msg.alterDownload = true;
            sendResponse?.(msg);
            if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
            delete downloadItems[delta.id];
            disableRenaming();
        } else if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
            if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
            delete downloadItems[delta.id];
            disableRenaming();
            sendResponse?.({
                cmd: delta.state?.current === "complete" ? "download_done" : "download_failed"
            });
        }
    }

    async function download(
        msg: Record<string, unknown>,
        tab: chrome.tabs.Tab | undefined,
        sendResponse?: (response?: unknown) => void,
        frameId?: number
    ) {
        const url = typeof msg.url === "string" ? msg.url : "";
        if (!url) return;

        const ext = (msg.priorityExt ?? msg.ext) as string | undefined;
        const rawFilename = typeof msg.filename === "string" ? msg.filename : "";
        const urlName = typeof msg.urlName === "string" ? msg.urlName : "";
        const filenameHasExtension = mediaFileExtension.test(rawFilename.trim());

        let filename: string | undefined =
            rawFilename && ext && !filenameHasExtension
                ? `${rawFilename}.${ext}`
                : rawFilename || urlName;

        const dir = getDownloadDirectory(msg, state.cachedPrefs?.hz?.saveDir);
        if (dir && platform === "firefox") {
            if (!filename) {
                filename = (await getFilenameFromHeaders(url)) || getFilenameFromUrl(url);
            }

            filename = filename && sanitizeFilename(filename);
            if (filename) {
                filename = `${dir}/${filename}`;
            }
        } else if (filename) {
            filename = sanitizeFilename(filename);
        }

        const blobUrl =
            msg.blob && typeof URL.createObjectURL === "function"
                ? URL.createObjectURL(msg.blob as Blob)
                : null;
        const params: chrome.downloads.DownloadOptions & { incognito?: boolean } = {
            url: blobUrl || url,
            filename: filename || undefined,
            conflictAction: "uniquify"
        };

        if (platform === "firefox" && tab) {
            params.incognito = tab.incognito;
        }

        msg.tabId = tab?.id;
        msg.filename = filename;
        msg.ext = undefined;
        const pending: PendingDownload = {
            msg: msg as PendingDownload["msg"],
            sendResponse,
            frameId,
            suggested: false,
            url: params.url,
            blobUrl
        };
        pendingDownloads.push(pending);

        if (state.cachedPrefs?.hz?.saveDir) {
            enableRenaming();
        }
        let id: number;
        try {
            id = await chrome.downloads.download(params);
        } catch (error: unknown) {
            const idx = pendingDownloads.indexOf(pending);
            if (idx !== -1) pendingDownloads.splice(idx, 1);
            if (blobUrl) URL.revokeObjectURL(blobUrl);
            console.warn(manifestName + ": download failed:", errMsg(error));
            sendResponse?.({ cmd: "download_failed" });
            disableRenaming();
            return;
        }

        const idx = pendingDownloads.indexOf(pending);
        if (idx !== -1) pendingDownloads.splice(idx, 1);
        downloadItems[id] ||= pending;
    }

    return {
        download,
        suggestName,
        handleDownloadChanged
    };
}
