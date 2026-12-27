"use strict";

import { shortcut, cfg, sendCommand } from "../../common/app.ts";
import * as Keybindings from "../../common/keybindings.ts";
import { RESIZE_MODE, pdsp, isTextInput, serializeEvent } from "./utils.ts";
import { createListenerScope } from "./listener-scope.ts";
import { getLegacy } from "../resolver/rule-host.ts";
import type { ViewerContext } from "../viewer-context.ts";
import type { KeyboardLikeEvent } from "../../types/config.ts";
import type { AlbumList, ViewerSlices } from "../../types/viewer.ts";

type ShortcutEvent = KeyboardLikeEvent & {
    target?: EventTarget | null;
    defaultPrevented?: boolean;
    timeStamp?: number;
    preventDefault?(): void;
    stopImmediatePropagation?(): void;
};

type ShortcutActionHandler = (e: ShortcutEvent) => boolean | void;

type ShortcutViewer = ViewerSlices;

export function createShortcutMethods(slices: ShortcutViewer, win: Window, ctx: ViewerContext) {
    const { isDisabled, enableUntilPageReload, modules } = ctx;
    const modifierTapScope = createListenerScope();
    const freezeScope = createListenerScope();

    const shortcutMethods = {
        abortTransientListeners: function () {
            slices.input.tappedModifier = null;
            modifierTapScope.abort();
            slices.input.freezeOnKeyUp = false;
            freezeScope.abort();
        },
        trackModifierTap: function (e: ShortcutEvent) {
            if (e.repeat) return;
            // a new modifier press ends any earlier tap, so a second modifier makes it a chord
            shortcutMethods.cancelModifierTap();

            if (!shortcut.isLoneModifier(e)) return;
            const modifier = shortcut.key(e);
            if (modifier === cfg.hz.actTrigger || !slices.input.keymap?.entriesFor(modifier).length)
                return;

            slices.input.tappedModifier = modifier;
            const signal = modifierTapScope.signal();
            win.addEventListener("keyup", shortcutMethods.keyup_modifierTap, {
                capture: true,
                signal
            });
            win.addEventListener("mousedown", shortcutMethods.cancelModifierTap, {
                capture: true,
                signal
            });
            win.addEventListener("wheel", shortcutMethods.cancelModifierTap, {
                capture: true,
                passive: true,
                signal
            });
        },
        cancelModifierTap: function () {
            if (!slices.input.tappedModifier) return;
            slices.input.tappedModifier = null;
            modifierTapScope.abort();
        },
        keyup_modifierTap: function (e: ShortcutEvent) {
            const chord = slices.input.tappedModifier;
            if (!chord || shortcut.key(e) !== chord) return;
            shortcutMethods.cancelModifierTap();
            if (slices.popup.iFrame) {
                sendCommand({
                    cmd: "from_frame",
                    event: serializeEvent(e as unknown as Record<string, unknown>)
                });
                return;
            }
            const match = shortcutMethods.resolveShortcut(chord, e);
            if (match) ctx.shortcutActions[match.action.id](e);
        },
        keyup_freeze: function (e?: ShortcutEvent) {
            if (!e || shortcut.key(e) === cfg.hz.actTrigger) {
                slices.input.freeze = !isDisabled();
                slices.input.tempFreeze = false;
                slices.input.freezeOnKeyUp = false;
                freezeScope.abort();
            }
        },

        keyup_pause: function (e: ShortcutEvent) {
            if (!slices.input.pauseIsDown) return;
            if (shortcut.key(e) !== slices.input.pauseKey) return;

            const player = slices.media.player;
            if (!player) {
                slices.input.pauseIsDown = 0;
                ctx.scopes.pause.abort();
                return;
            }
            const hideDelay = cfg.hz.hideControlsDelay ?? 0;
            player.options({
                inactivityTimeout: player._isAudio ? 0 : hideDelay
            });
            player.controls(hideDelay >= 0 || Boolean(player._isAudio));
            player.userActive(Boolean(player._isAudio) || hideDelay === 0);
            if (slices.input.pauseIsDown === 1) {
                slices.media.playerIsPaused = !player.paused();
            } else if (slices.input.pauseIsDown === 2) {
                player.playbackRate(1);
            }
            if (slices.media.playerIsPaused) {
                player.pause();
            } else {
                player.play();
            }
            slices.input.pauseIsDown = 0;
            ctx.scopes.pause.abort();
        },

        key_action: function (e: ShortcutEvent) {
            if (!cfg) return;
            if (e?.type) slices.hover.lastEvent = e as unknown as Event;

            if (slices.popup.iFrame) {
                if (slices.popup.state >= 0 && !e.defaultPrevented) {
                    sendCommand({
                        cmd: "from_frame",
                        action: "key_action",
                        event: serializeEvent(e as unknown as Record<string, unknown>)
                    });
                    // a release ends a tap in its own listener (keyup_modifierTap)
                    if (e.type !== "keyup") {
                        if (shortcut.isModifier(e)) shortcutMethods.trackModifierTap(e);
                        else shortcutMethods.cancelModifierTap();
                    }
                }
                return;
            }

            if (e.type === "keyup") {
                modules.cursor.setCursorHint(e as unknown as Event);
                return;
            }

            if (shortcut.isModifier(e)) {
                shortcutMethods.trackModifierTap(e);
                if (slices.input.freezeOnKeyUp || slices.input.tempFreeze) return;
                if (
                    !e.repeat &&
                    slices.popup.fullZoomMode !== "off" &&
                    (e.shiftKey || e.altKey || e.ctrlKey)
                )
                    modules.events.methods.onMouseMove(e as unknown as Event);
                if (e.repeat || shortcut.key(e) !== cfg.hz.actTrigger) return;
                if (slices.popup.hidePending && slices.popup.state < 3)
                    if (isDisabled())
                        modules.events.methods.onMouseOver({ relatedTarget: slices.hover.target });
                    else
                        modules.events.methods.load(
                            slices.media.source === null
                                ? getLegacy(slices.hover.target, "remaining")
                                : slices.media.source
                        );
                enableUntilPageReload();
                slices.input.freezeOnKeyUp = true;
                win.addEventListener(
                    "keyup",
                    (ev) => shortcutMethods.keyup_freeze(ev as KeyboardEvent),
                    { capture: true, signal: freezeScope.signal() }
                );
                return;
            }

            shortcutMethods.cancelModifierTap();

            if (!e.repeat) {
                if (slices.input.freezeOnKeyUp) shortcutMethods.keyup_freeze();
            } else if (
                slices.input.freeze === false &&
                slices.popup.fullZoomMode === "off" &&
                slices.hover.lastScrollTarget instanceof HTMLElement
            ) {
                modules.events.methods.mover({ target: slices.hover.lastScrollTarget });
            }

            const chord = shortcut.chord(e);
            if (!chord || !slices.input.keymap) return;
            const match = shortcutMethods.resolveShortcut(chord, e);
            if (!match) return;
            if (ctx.shortcutActions[match.action.id](e) !== false) pdsp(e as unknown as Event);
        },

        shortcutContext: function () {
            return {
                pending: slices.popup.state < 3 && !!slices.popup.hidePending,
                popup: slices.popup.state > 2 || !!slices.popup.loaderMessage,
                visible: slices.popup.state === 4,
                fullZm: slices.popup.fullZoomMode !== "off",
                album: !!getLegacy(slices.hover.target, "albumId"),
                video: modules.events.methods.isVideo(),
                image: slices.dom.media === slices.dom.image,
                singleArrowSeek: !!cfg.hz.singleArrowTimeJumpInAlbum
            };
        },

        // Finds the binding a chord runs right now, if any, for the key event `e`.
        resolveShortcut: function (chord: string, e: ShortcutEvent) {
            const inTextInput = !!cfg.hz.scOffInInput && isTextInput(e.target);
            return (
                slices.input.keymap?.resolve(chord, shortcutMethods.shortcutContext(), {
                    inTextInput
                }) ?? null
            );
        },

        // Runs an action directly, for the mouse wheel and right-click full-zoom,
        // so they keep working however the action's keys are bound.  Like a key press, it's
        // forwarded from an iframe to the top frame, and it does nothing outside the action's
        // context.
        runShortcutAction: function (actionId: string, e: ShortcutEvent = { which: 0 }) {
            if (slices.popup.iFrame) {
                sendCommand({
                    cmd: "from_frame",
                    shortcutAction: actionId,
                    event: serializeEvent(e as unknown as Record<string, unknown>)
                });
                return;
            }
            if (!e.repeat && slices.input.freezeOnKeyUp) shortcutMethods.keyup_freeze();
            if (!Keybindings.getAction(actionId)) return;
            if (!Keybindings.isActionActive(actionId, shortcutMethods.shortcutContext())) return;
            return ctx.shortcutActions[actionId](e);
        },

        loadKeymap: function () {
            slices.input.keymap = Keybindings.createKeymap(cfg.keybindings);
            // [EXT] in Imagus-Sieve-RuBoard reads `cfg.keys.hz_open` ("" disables its
            // duplicate open-tab handler).
            cfg.keys = Object.freeze({ hz_open: "" });
        }

        // for backward compatibility with Extension rule
    };
    return shortcutMethods;
}

export function createShortcutActions(
    slices: ShortcutViewer,
    win: Window,
    ctx: ViewerContext
): Record<string, ShortcutActionHandler> {
    const { cache, scopes, actions, modules } = ctx;
    const shortcutActions: Record<string, ShortcutActionHandler> = {
        "popup.reset": function () {
            if (slices.popup.state < 3 && slices.popup.hidePending) {
                modules.events.methods.onMouseOver({ relatedTarget: slices.hover.target });
                return;
            }
            // leave the key to the browser, so it can exit fullscreen
            if (modules.events.methods.isFullscreenVideo()) return false;
            modules.mediaLoader.reset(true);
        },
        "media.playPause": function (e: ShortcutEvent) {
            const player = slices.media.player;
            if (!player) return;
            if (e.repeat) {
                // held down: play at double speed until it's released (see keyup_pause)
                if (slices.input.pauseIsDown === 1) {
                    slices.input.pauseIsDown = 2;
                    slices.media.playerIsPaused = player.paused();
                    player.play();
                    player.playbackRate(2);
                    player.options({ inactivityTimeout: 0 });
                    player.controls(true);
                    player.userActive(true);
                }
            } else {
                slices.input.pauseIsDown = 1;
                slices.input.pauseKey = shortcut.key(e);
                win.addEventListener("keyup", (event) => modules.shortcuts.keyup_pause(event), {
                    capture: true,
                    signal: scopes.pause.signal()
                });
            }
        },
        "general.preload": function () {
            modules.preload.preload();
        },
        "save.copyImage": function () {
            actions.copyImg();
        },
        "save.copyUrl": function (e: ShortcutEvent) {
            actions.copyUrls(e as unknown as Event);
        },
        "view.zoomIn": function () {
            modules.fullzoom.resize("+");
        },
        "view.zoomOut": function () {
            modules.fullzoom.resize("-");
        },
        "album.grid": function () {
            modules.gallery.gallery();
        },
        "view.hiRes": function () {
            modules.gallery.hiResToggle({ shiftKey: false });
        },
        "view.hiResDefault": function () {
            modules.gallery.hiResToggle({ shiftKey: true });
        },
        "view.fullZoom": function () {
            if (slices.popup.fullZoomMode !== "off") modules.fullzoom.fzDisable();
            else modules.fullzoom.fzEnable({ shiftKey: false });
        },
        "view.fullZoomOtherMode": function () {
            modules.fullzoom.fzEnable({ shiftKey: true });
        },
        "media.controls": function () {
            if (slices.media.player) slices.media.player.controls(!slices.media.player.controls());
        },
        "media.forward": function (e: ShortcutEvent) {
            actions.seekMediaBy(5, e as unknown as Event);
        },
        "media.back": function (e: ShortcutEvent) {
            actions.seekMediaBy(-5, e as unknown as Event);
        },
        "media.forwardLong": function (e: ShortcutEvent) {
            actions.seekMediaBy(15, e as unknown as Event);
        },
        "media.backLong": function (e: ShortcutEvent) {
            actions.seekMediaBy(-15, e as unknown as Event);
        },
        "media.volumeUp": function () {
            actions.changeMediaVolume(0.05);
        },
        "media.volumeDown": function () {
            actions.changeMediaVolume(-0.05);
        },
        "media.faster": function () {
            actions.changeMediaSpeed(0.05);
        },
        "media.slower": function () {
            actions.changeMediaSpeed(-0.05);
        },
        "album.next": function () {
            modules.gallery.album(1, true);
        },
        "album.previous": function () {
            modules.gallery.album(-1, true);
        },
        "album.forward5": function () {
            modules.gallery.album(5, true);
        },
        "album.back5": function () {
            modules.gallery.album(-5, true);
        },
        "album.first": function () {
            modules.gallery.album(true, true);
        },
        "album.last": function () {
            modules.gallery.album(false, true);
        },
        "album.jump": function () {
            const albumData = cache.getAlbum(getLegacy(slices.hover.target, "albumId")) as
                | (AlbumList & { search?: string })
                | undefined;
            if (!albumData) return;
            const search = prompt("#", albumData.search || "") || null;
            if (search) {
                albumData.search = search;
                modules.gallery.album(search, true);
            } else {
                // cancelling the prompt goes to the last item
                modules.gallery.album(false, true);
            }
        },
        "media.nextFrame": function () {
            actions.stepMediaFrame(1);
        },
        "media.previousFrame": function () {
            actions.stepMediaFrame(-1);
        },
        ...Object.fromEntries(
            [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((tenths) => [
                "media.jumpTo" + tenths * 10,
                function () {
                    if (!slices.media.player) return;
                    slices.media.player.currentTime(slices.media.player.duration() * (tenths / 10));
                    slices.media.player.userActive(true);
                }
            ])
        ),
        "view.sizeNatural": function (e: ShortcutEvent) {
            modules.fullzoom.setResizeMode(RESIZE_MODE.ORIG, e as unknown as Event);
        },
        "view.sizeFit": function (e: ShortcutEvent) {
            modules.fullzoom.setResizeMode(RESIZE_MODE.FIT, e as unknown as Event);
        },
        "view.sizeFitWidth": function (e: ShortcutEvent) {
            modules.fullzoom.setResizeMode(RESIZE_MODE.FITW, e as unknown as Event);
        },
        "view.sizeFitHeight": function (e: ShortcutEvent) {
            modules.fullzoom.setResizeMode(RESIZE_MODE.FITH, e as unknown as Event);
        },
        "view.sizeFitBoth": function (e: ShortcutEvent) {
            modules.fullzoom.setResizeMode(RESIZE_MODE.FITBOTH, e as unknown as Event);
        },
        "view.sizeZoomLock": function (e: ShortcutEvent) {
            modules.fullzoom.setResizeMode(RESIZE_MODE.ZOOMLOCK, e as unknown as Event);
        },
        "view.scaleUp": function () {
            if (slices.popup.fullZoomMode === "off" && slices.popup.state > 2) {
                cfg.hz.scaleUp = !cfg.hz.scaleUp;
                ctx.show();
            }
        },
        "view.fullSpace": function () {
            cfg.hz.fullspace = !cfg.hz.fullspace;
            ctx.show();
        },
        "view.fullscreen": function () {
            modules.fullzoom.toggleFullscreen();
        },
        "view.flipVertical": function () {
            actions.flip(false);
        },
        "view.flipHorizontal": function () {
            actions.flip(true);
        },
        "view.rotateLeft": function () {
            actions.rotate(false);
        },
        "view.rotateRight": function () {
            actions.rotate(true);
        },
        "caption.wrap": function () {
            modules.caption.toggleCaptionWrap();
            cfg.hz.capWrapByDef = !cfg.hz.capWrapByDef;
        },
        "caption.cycle": function () {
            modules.caption.cycleCaptionState();
        },
        "media.mute": function () {
            if (slices.dom.media !== slices.dom.videojs || !slices.media.player) return false;
            slices.media.player.muted(!slices.media.player.muted());
        }
    };

    return shortcutActions;
}
