"use strict";

import { cfg } from "../common/app.mjs";

/**
 * Handles cross-frame messages forwarded through the background service worker.
 */
export function createIframeBridge(viewer, { cache, onMouseDown, onContextMenu }) {
    return {
        onIframeMessage: function (d) {
            if (d.event) {
                const event = {
                    ...d.event,
                    fromIframe: true,
                    preventDefault: () => {},
                    stopPropagation: () => {},
                    stopImmediatePropagation: () => {}
                };
                if (d.shortcutAction) {
                    viewer.runShortcutAction(d.shortcutAction, event);
                } else if (event.type === "keydown" || d.action === "key_action") {
                    viewer.key_action(event);
                } else if (event.type === "mousedown") {
                    onMouseDown(event);
                } else if (event.type === "contextmenu") {
                    onContextMenu(event);
                } else if (event.type === "keyup") {
                    viewer.keyup_modifierTap(event);
                }
                return;
            }

            if (d.message) {
                viewer.showMsg(d.message);
                return;
            }

            if (viewer.fullZm) return;

            if (d.reset) {
                viewer.reset();
                return;
            }

            viewer.create();
            viewer.fireHide = true;
            viewer.TRG = viewer.HLP;
            viewer.resetNode(viewer.TRG);
            if (d.hide) {
                viewer.hide({
                    target: viewer.TRG,
                    clientX: viewer.DIV.offsetWidth / 2 + cfg.hz.margin,
                    clientY: viewer.DIV.offsetHeight / 2 + cfg.hz.margin
                });
                return;
            }

            if (d.x !== undefined) {
                const iRect = {
                    x: d.x0 - viewer.x0 || 0,
                    y: d.y0 - viewer.y0 || 0
                };
                viewer.x = d.x + iRect.x;
                viewer.y = d.y + iRect.y;
                if (d.tbox) {
                    viewer.TBOX = {
                        left: d.tbox.left + iRect.x,
                        right: d.tbox.right + iRect.x,
                        top: d.tbox.top + iRect.y,
                        bottom: d.tbox.bottom + iRect.y
                    };
                }
            }

            if (typeof d.msg === "string") {
                viewer.show(d.msg);
                return;
            }

            if (!d.src) return;
            viewer.TRG.IMGS_caption = d.caption;
            if (d.album) {
                viewer.TRG.IMGS_album = d.album.id;
                if (!cache.hasAlbum(d.album.id)) cache.setAlbum(d.album.id, d.album.list);
                d.album = "" + cache.getAlbum(d.album.id)[0];
            }
            if (d.thumb && d.thumb[0]) {
                viewer.TRG.IMGS_thumb = d.thumb[0];
                viewer.TRG.IMGS_thumb_ok = d.thumb[1];
            }
            if (d.album) viewer.album(d.album);
            else viewer.set(d.src);
        }
    };
}
