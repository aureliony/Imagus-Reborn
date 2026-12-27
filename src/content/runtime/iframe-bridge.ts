"use strict";

import { cfg } from "../../common/app.ts";
import { ensureTargetState, setLegacy } from "../resolver/rule-host.ts";
import type {
    AlbumList,
    DomRefs,
    HoverState,
    MediaCache,
    PopupState,
    TargetBox
} from "../../types/viewer.ts";

interface IframeMessagePayload {
    event?: Record<string, unknown> & { type?: string };
    shortcutAction?: string;
    action?: string;
    message?: string;
    reset?: boolean;
    hide?: boolean;
    x?: number;
    y?: number;
    x0?: number;
    y0?: number;
    tbox?: TargetBox;
    msg?: string;
    src?: string | string[];
    caption?: string;
    album?: { id: string; list: AlbumList } | string;
    thumb?: [string, boolean];
}

interface IframeBridgeDeps {
    cache: MediaCache;
    onMouseDown(e: MouseEvent & { fromIframe?: boolean }): void;
    onContextMenu(e: MouseEvent & { fromIframe?: boolean }): void;
    create(): void;
    reset(): void;
    resetNode(node: HTMLElement | null): void;
    hide(e: Record<string, unknown>): void;
    show(msg: string): void;
    showMsg(msg: string): void;
    album(idx: string): void;
    set(src: string | string[]): void;
    runShortcutAction(action: string, e: Record<string, unknown>): void;
    key_action(e: Record<string, unknown>): void;
    keyup_modifierTap(e: Record<string, unknown>): void;
}

/**
 * Handles cross-frame messages forwarded through the background service worker.
 */
export function onIframeMessage(
    d: IframeMessagePayload,
    slices: {
        dom: Pick<DomRefs, "popup" | "helperLink">;
        hover: Pick<HoverState, "target">;
        popup: Pick<
            PopupState,
            "targetRect" | "hidePending" | "fullZoomMode" | "x" | "x0" | "y" | "y0"
        >;
    },
    {
        cache,
        onMouseDown,
        onContextMenu,
        create,
        reset,
        resetNode,
        hide,
        show,
        showMsg,
        album,
        set,
        runShortcutAction,
        key_action,
        keyup_modifierTap
    }: IframeBridgeDeps
): void {
    if (d.event) {
        const event = {
            ...d.event,
            fromIframe: true,
            preventDefault: () => {},
            stopPropagation: () => {},
            stopImmediatePropagation: () => {}
        };
        if (d.shortcutAction) {
            runShortcutAction(d.shortcutAction, event);
        } else if (event.type === "keydown" || d.action === "key_action") {
            key_action(event);
        } else if (event.type === "mousedown") {
            onMouseDown(event as unknown as MouseEvent & { fromIframe?: boolean });
        } else if (event.type === "contextmenu") {
            onContextMenu(event as unknown as MouseEvent & { fromIframe?: boolean });
        } else if (event.type === "keyup") {
            keyup_modifierTap(event);
        }
        return;
    }

    if (d.message) {
        showMsg(d.message);
        return;
    }

    if (slices.popup.fullZoomMode !== "off") return;

    if (d.reset) {
        reset();
        return;
    }

    create();
    slices.popup.hidePending = true;
    slices.hover.target = slices.dom.helperLink;
    resetNode(slices.hover.target);
    if (d.hide && slices.dom.popup) {
        hide({
            target: slices.hover.target,
            clientX: slices.dom.popup.offsetWidth / 2 + (cfg.hz.margin ?? 0),
            clientY: slices.dom.popup.offsetHeight / 2 + (cfg.hz.margin ?? 0)
        });
        return;
    }

    if (d.x !== undefined && d.y !== undefined) {
        const iRect = {
            x: (d.x0 ?? 0) - slices.popup.x0 || 0,
            y: (d.y0 ?? 0) - slices.popup.y0 || 0
        };
        slices.popup.x = d.x + iRect.x;
        slices.popup.y = d.y + iRect.y;
        if (d.tbox) {
            slices.popup.targetRect = {
                left: d.tbox.left + iRect.x,
                right: d.tbox.right + iRect.x,
                top: d.tbox.top + iRect.y,
                bottom: d.tbox.bottom + iRect.y,
                width: d.tbox.width,
                height: d.tbox.height
            };
        }
    }

    if (typeof d.msg === "string") {
        show(d.msg);
        return;
    }

    if (!d.src || !slices.hover.target) return;
    setLegacy(slices.hover.target, "caption", d.caption);
    let albumIdx: string | undefined;
    if (d.album && typeof d.album === "object") {
        setLegacy(slices.hover.target, "albumId", d.album.id);
        if (!cache.hasAlbum(d.album.id)) cache.setAlbum(d.album.id, d.album.list);
        albumIdx = "" + (cache.getAlbum(d.album.id)?.[0] ?? 1);
    }
    if (d.thumb && d.thumb[0]) {
        ensureTargetState(slices.hover.target).thumb = d.thumb[0];
        ensureTargetState(slices.hover.target).thumbOk = d.thumb[1];
    }
    if (albumIdx) album(albumIdx);
    else set(d.src);
}
