"use strict";

import { shortcut, cfg, sendCommand } from "../../common/app.ts";
import * as Keybindings from "../../common/keybindings.ts";
import { RESIZE_MODE, pdsp, isTextInput, serializeEvent } from "./utils.ts";
import { createListenerScope } from "./listener-scope.ts";
import { getLegacy } from "../resolver/rule-host.ts";
import type { ListenerScope } from "./listener-scope.ts";
import type { KeyboardLikeEvent } from "../../types/config.ts";
import type { AlbumList, MediaCache, ViewerSlices } from "../../types/viewer.ts";

type ShortcutEvent = KeyboardLikeEvent & {
    target?: EventTarget | null;
    defaultPrevented?: boolean;
    timeStamp?: number;
    preventDefault?(): void;
    stopImmediatePropagation?(): void;
};

type ShortcutActionHandler = (e: ShortcutEvent) => boolean | void;

interface ShortcutMethodsDeps {
    isDisabled(): boolean;
    pauseScope: ListenerScope;
    enableUntilPageReload(): boolean;
    shortcutActions: Record<string, ShortcutActionHandler>;
    setCursorHint(e?: Event | null): void;
    onMouseMove(e?: Event | Array<number | boolean | null>): void;
    onMouseOver(e: { relatedTarget: HTMLElement | null }): void;
    mover(e: { target: HTMLElement }): void;
    load(src: unknown): void;
    isVideo(): boolean;
}

type ShortcutViewer = ViewerSlices;

export function createShortcutMethods(
    slices: ShortcutViewer,
    win: Window,
    {
        isDisabled,
        pauseScope,
        enableUntilPageReload,
        shortcutActions,
        setCursorHint,
        onMouseMove,
        onMouseOver,
        mover,
        load,
        isVideo
    }: ShortcutMethodsDeps
) {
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
            if (match) shortcutActions[match.action.id](e);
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
                pauseScope.abort();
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
            pauseScope.abort();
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
                setCursorHint(e as unknown as Event);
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
                    onMouseMove(e as unknown as Event);
                if (e.repeat || shortcut.key(e) !== cfg.hz.actTrigger) return;
                if (slices.popup.hidePending && slices.popup.state < 3)
                    if (isDisabled()) onMouseOver({ relatedTarget: slices.hover.target });
                    else
                        load(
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
                mover({ target: slices.hover.lastScrollTarget });
            }

            const chord = shortcut.chord(e);
            if (!chord || !slices.input.keymap) return;
            const match = shortcutMethods.resolveShortcut(chord, e);
            if (!match) return;
            if (shortcutActions[match.action.id](e) !== false) pdsp(e as unknown as Event);
        },

        shortcutContext: function () {
            return {
                pending: slices.popup.state < 3 && !!slices.popup.hidePending,
                popup: slices.popup.state > 2 || !!slices.popup.loaderMessage,
                visible: slices.popup.state === 4,
                fullZm: slices.popup.fullZoomMode !== "off",
                album: !!getLegacy(slices.hover.target, "albumId"),
                video: isVideo(),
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
            return shortcutActions[actionId](e);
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

interface ShortcutActionsDeps {
    cache: MediaCache;
    seekMediaBy(seconds: number, e?: ShortcutEvent): void;
    changeMediaVolume(delta: number): void;
    changeMediaSpeed(delta: number): void;
    stepMediaFrame(direction: number): void;
    flip(ori: number): void;
    rotate(deg: boolean): void;
    copyImg(): void;
    copyUrls(e?: ShortcutEvent): void;
    setResizeMode(mode: string, e?: ShortcutEvent): void;
    album(idx: string | number | boolean, manual?: boolean): void;
    cycleCaptionState(): boolean;
    fzDisable(): void;
    fzEnable(e?: { shiftKey?: boolean }): void;
    gallery(): void;
    hiResToggle(e?: { shiftKey?: boolean }): void;
    isFullscreenVideo(): boolean;
    pauseScope: ListenerScope;
    onKeyupPause(e: Event): void;
    onMouseOver(e: { relatedTarget: HTMLElement | null }): void;
    preload(): void;
    reset(preventImmediateHover?: boolean): void;
    resize(mode?: string | number | false): void;
    show(): void;
    toggleCaptionWrap(): void;
    toggleFullscreen(): void;
}

export function createShortcutActions(
    slices: ShortcutViewer,
    win: Window,
    {
        cache,
        seekMediaBy,
        changeMediaVolume,
        changeMediaSpeed,
        stepMediaFrame,
        flip,
        rotate,
        copyImg,
        copyUrls,
        setResizeMode,
        album,
        cycleCaptionState,
        fzDisable,
        fzEnable,
        gallery,
        hiResToggle,
        isFullscreenVideo,
        pauseScope,
        onKeyupPause,
        onMouseOver,
        preload,
        reset,
        resize,
        show,
        toggleCaptionWrap,
        toggleFullscreen
    }: ShortcutActionsDeps
): Record<string, ShortcutActionHandler> {
    const shortcutActions: Record<string, ShortcutActionHandler> = {
        "popup.reset": function () {
            if (slices.popup.state < 3 && slices.popup.hidePending) {
                onMouseOver({ relatedTarget: slices.hover.target });
                return;
            }
            // leave the key to the browser, so it can exit fullscreen
            if (isFullscreenVideo()) return false;
            reset(true);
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
                win.addEventListener("keyup", (event) => onKeyupPause(event), {
                    capture: true,
                    signal: pauseScope.signal()
                });
            }
        },
        "general.preload": function () {
            preload();
        },
        "save.copyImage": function () {
            copyImg();
        },
        "save.copyUrl": function (e: ShortcutEvent) {
            copyUrls(e);
        },
        "view.zoomIn": function () {
            resize("+");
        },
        "view.zoomOut": function () {
            resize("-");
        },
        "album.grid": function () {
            gallery();
        },
        "view.hiRes": function () {
            hiResToggle({ shiftKey: false });
        },
        "view.hiResDefault": function () {
            hiResToggle({ shiftKey: true });
        },
        "view.fullZoom": function () {
            if (slices.popup.fullZoomMode !== "off") fzDisable();
            else fzEnable({ shiftKey: false });
        },
        "view.fullZoomOtherMode": function () {
            fzEnable({ shiftKey: true });
        },
        "media.controls": function () {
            if (slices.media.player) slices.media.player.controls(!slices.media.player.controls());
        },
        "media.forward": function (e: ShortcutEvent) {
            seekMediaBy(5, e);
        },
        "media.back": function (e: ShortcutEvent) {
            seekMediaBy(-5, e);
        },
        "media.forwardLong": function (e: ShortcutEvent) {
            seekMediaBy(15, e);
        },
        "media.backLong": function (e: ShortcutEvent) {
            seekMediaBy(-15, e);
        },
        "media.volumeUp": function () {
            changeMediaVolume(0.05);
        },
        "media.volumeDown": function () {
            changeMediaVolume(-0.05);
        },
        "media.faster": function () {
            changeMediaSpeed(0.05);
        },
        "media.slower": function () {
            changeMediaSpeed(-0.05);
        },
        "album.next": function () {
            album(1, true);
        },
        "album.previous": function () {
            album(-1, true);
        },
        "album.forward5": function () {
            album(5, true);
        },
        "album.back5": function () {
            album(-5, true);
        },
        "album.first": function () {
            album(true, true);
        },
        "album.last": function () {
            album(false, true);
        },
        "album.jump": function () {
            const albumData = cache.getAlbum(getLegacy(slices.hover.target, "albumId")) as
                | (AlbumList & { search?: string })
                | undefined;
            if (!albumData) return;
            const search = prompt("#", albumData.search || "") || null;
            if (search) {
                albumData.search = search;
                album(search, true);
            } else {
                // cancelling the prompt goes to the last item
                album(false, true);
            }
        },
        "media.nextFrame": function () {
            stepMediaFrame(1);
        },
        "media.previousFrame": function () {
            stepMediaFrame(-1);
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
            setResizeMode(RESIZE_MODE.ORIG, e);
        },
        "view.sizeFit": function (e: ShortcutEvent) {
            setResizeMode(RESIZE_MODE.FIT, e);
        },
        "view.sizeFitWidth": function (e: ShortcutEvent) {
            setResizeMode(RESIZE_MODE.FITW, e);
        },
        "view.sizeFitHeight": function (e: ShortcutEvent) {
            setResizeMode(RESIZE_MODE.FITH, e);
        },
        "view.sizeFitBoth": function (e: ShortcutEvent) {
            setResizeMode(RESIZE_MODE.FITBOTH, e);
        },
        "view.sizeZoomLock": function (e: ShortcutEvent) {
            setResizeMode(RESIZE_MODE.ZOOMLOCK, e);
        },
        "view.scaleUp": function () {
            if (slices.popup.fullZoomMode === "off" && slices.popup.state > 2) {
                cfg.hz.scaleUp = !cfg.hz.scaleUp;
                show();
            }
        },
        "view.fullSpace": function () {
            cfg.hz.fullspace = !cfg.hz.fullspace;
            show();
        },
        "view.fullscreen": function () {
            toggleFullscreen();
        },
        "view.flipVertical": function () {
            flip(0);
        },
        "view.flipHorizontal": function () {
            flip(1);
        },
        "view.rotateLeft": function () {
            rotate(false);
        },
        "view.rotateRight": function () {
            rotate(true);
        },
        "caption.wrap": function () {
            toggleCaptionWrap();
            cfg.hz.capWrapByDef = !cfg.hz.capWrapByDef;
        },
        "caption.cycle": function () {
            cycleCaptionState();
        },
        "media.mute": function () {
            if (slices.dom.media !== slices.dom.videojs || !slices.media.player) return false;
            slices.media.player.muted(!slices.media.player.muted());
        }
    };

    return shortcutActions;
}
