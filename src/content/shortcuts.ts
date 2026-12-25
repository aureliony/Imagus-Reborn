"use strict";

import { Port, shortcut, cfg, sendRuntimeMessage } from "../common/app.ts";
import { Keybindings } from "../common/keybindings.ts";
import { LegacyKeys } from "../common/keybindings-legacy.ts";
import { RESIZE_MODE, pdsp, isTextInput, serializeEvent } from "./utils.ts";
import type { KeyboardLikeEvent, Keymap, WhenContext } from "../types/config.ts";
import type { AlbumList, MediaCache, ViewerState } from "../types/viewer.ts";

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
    enableUntilPageReload(): boolean;
    shortcutActions: Record<string, ShortcutActionHandler>;
}

type ShortcutViewer = Pick<
    ViewerState,
    | "tappedModifier"
    | "iFrame"
    | "PLAYER"
    | "pauseIsDown"
    | "state"
    | "fireHide"
    | "LDR_msg"
    | "fullZm"
    | "TRG"
    | "CNT"
    | "IMG"
    | "VIDEOJS"
    | "keymap"
    | "lastEvent"
    | "lastScrollTRG"
    | "freeze"
> & {
    pauseKey?: string;
    playerIsPaused?: boolean;
    keyup_freeze_on?: boolean;
    SRC?: unknown;
    cancelModifierTap(): void;
    trackModifierTap(e: ShortcutEvent): void;
    keyup_modifierTap(e: Event): void;
    keyup_freeze(e?: ShortcutEvent): void;
    keyup_pause(e: Event): void;
    resolveShortcut(chord: string, e: ShortcutEvent): ReturnType<Keymap["resolve"]>;
    shortcutContext(): WhenContext;
    setCursorHint(e?: Event | null): void;
    m_move(e?: Event | Array<number | boolean | null>): void;
    m_over(e: { relatedTarget: HTMLElement | null }): void;
    mover(e: { target: HTMLElement }): void;
    load(src: unknown): void;
    isVideo(): boolean;
    isFullscreenVideo(): boolean;
    reset(preventImmediateHover?: boolean): void;
    preload(): void;
    resize(mode?: string | number | false): void;
    gallery(): void;
    hiResToggle(e?: { shiftKey?: boolean }): void;
    fzDisable(): void;
    fzEnable(e?: { shiftKey?: boolean }): void;
    album(idx: string | number | boolean, manual?: boolean): void;
    show(): void;
    toggleFullscreen(): void;
    toggleCaptionWrap(): void;
    cycleCaptionState(): boolean;
    history(auto?: boolean): void;
};

export function createShortcutMethods(
    viewer: ShortcutViewer,
    win: Window,
    { isDisabled, enableUntilPageReload, shortcutActions }: ShortcutMethodsDeps
) {
    return {
        trackModifierTap: function (e: ShortcutEvent) {
            if (e.repeat) return;
            // a new modifier press ends any earlier tap, so a second modifier makes it a chord
            viewer.cancelModifierTap();

            const [modifier, combination] = shortcut.key(e);
            if (combination !== modifier || e.metaKey) return;
            if (modifier === cfg.hz.actTrigger || !viewer.keymap?.entriesFor(modifier).length)
                return;

            viewer.tappedModifier = modifier;
            win.addEventListener("keyup", viewer.keyup_modifierTap, true);
            win.addEventListener("mousedown", viewer.cancelModifierTap, true);
            win.addEventListener("wheel", viewer.cancelModifierTap, {
                capture: true,
                passive: true
            });
        },
        cancelModifierTap: function () {
            if (!viewer.tappedModifier) return;
            viewer.tappedModifier = null;
            win.removeEventListener("keyup", viewer.keyup_modifierTap, true);
            win.removeEventListener("mousedown", viewer.cancelModifierTap, true);
            win.removeEventListener("wheel", viewer.cancelModifierTap, true);
        },
        keyup_modifierTap: function (e: ShortcutEvent) {
            const chord = viewer.tappedModifier;
            if (!chord || shortcut.key(e)[0] !== chord) return;
            viewer.cancelModifierTap();
            if (viewer.iFrame) {
                sendRuntimeMessage({
                    cmd: "from_frame",
                    event: serializeEvent(e as unknown as Record<string, unknown>)
                });
                return;
            }
            const match = viewer.resolveShortcut(chord, e);
            if (match) shortcutActions[match.action.id](e);
        },
        keyup_freeze: function (e?: ShortcutEvent) {
            if (!e || shortcut.key(e)[0] === cfg.hz.actTrigger) {
                viewer.freeze = !isDisabled();
                viewer.keyup_freeze_on = false;
                win.removeEventListener(
                    "keyup",
                    viewer.keyup_freeze as unknown as EventListener,
                    true
                );
            }
        },

        keyup_pause: function (e: ShortcutEvent) {
            if (!viewer.pauseIsDown) return;
            if (shortcut.key(e)[0] !== viewer.pauseKey) return;

            const player = viewer.PLAYER;
            if (!player) {
                viewer.pauseIsDown = 0;
                win.removeEventListener("keyup", viewer.keyup_pause, true);
                return;
            }
            const hideDelay = cfg.hz.hideControlsDelay ?? 0;
            player.options({
                inactivityTimeout: player._isAudio ? 0 : hideDelay
            });
            player.controls(hideDelay >= 0 || Boolean(player._isAudio));
            player.userActive(Boolean(player._isAudio) || hideDelay === 0);
            if (viewer.pauseIsDown === 1) {
                viewer.playerIsPaused = !player.paused();
            } else if (viewer.pauseIsDown === 2) {
                player.playbackRate(1);
            }
            if (viewer.playerIsPaused) {
                player.pause();
            } else {
                player.play();
            }
            viewer.pauseIsDown = 0;
            win.removeEventListener("keyup", viewer.keyup_pause, true);
        },

        key_action: function (e: ShortcutEvent) {
            if (!cfg) return;
            if (e?.type) viewer.lastEvent = e as unknown as Event;

            if (viewer.iFrame) {
                if (viewer.state >= 0 && !e.defaultPrevented) {
                    sendRuntimeMessage({
                        cmd: "from_frame",
                        action: "key_action",
                        event: serializeEvent(e as unknown as Record<string, unknown>)
                    });
                    // a release ends a tap in its own listener (keyup_modifierTap)
                    if (e.type !== "keyup") {
                        if (shortcut.isModifier(e)) viewer.trackModifierTap(e);
                        else viewer.cancelModifierTap();
                    }
                }
                return;
            }

            if (e.type === "keyup") {
                viewer.setCursorHint(e as unknown as Event);
                return;
            }

            if (shortcut.isModifier(e)) {
                viewer.trackModifierTap(e);
                if (viewer.keyup_freeze_on || typeof viewer.freeze === "number") return;
                if (!e.repeat && viewer.fullZm && (e.shiftKey || e.altKey || e.ctrlKey))
                    viewer.m_move(e as unknown as Event);
                if (e.repeat || shortcut.key(e)[0] !== cfg.hz.actTrigger) return;
                if (viewer.fireHide && viewer.state < 3)
                    if (isDisabled()) viewer.m_over({ relatedTarget: viewer.TRG });
                    else
                        viewer.load(viewer.SRC === null ? viewer.TRG?.IMGS_c_resolved : viewer.SRC);
                enableUntilPageReload();
                viewer.keyup_freeze_on = true;
                win.addEventListener(
                    "keyup",
                    viewer.keyup_freeze as unknown as EventListener,
                    true
                );
                return;
            }

            viewer.cancelModifierTap();

            if (!e.repeat) {
                if (viewer.keyup_freeze_on) viewer.keyup_freeze();
            } else if (viewer.freeze === false && !viewer.fullZm && viewer.lastScrollTRG) {
                viewer.mover({ target: viewer.lastScrollTRG });
            }

            const chord = shortcut.chord(e);
            if (!chord || !viewer.keymap) return;
            const match = viewer.resolveShortcut(chord, e);
            if (!match) return;
            if (shortcutActions[match.action.id](e) !== false) pdsp(e as unknown as Event);
        },

        shortcutContext: function () {
            return {
                pending: viewer.state < 3 && !!viewer.fireHide,
                popup: viewer.state > 2 || !!viewer.LDR_msg,
                visible: viewer.state === 4,
                fullZm: !!viewer.fullZm,
                album: !!viewer.TRG?.IMGS_album,
                video: viewer.isVideo(),
                image: viewer.CNT === viewer.IMG,
                singleArrowSeek: !!cfg.hz.singleArrowTimeJumpInAlbum
            };
        },

        // Finds the binding a chord runs right now, if any, for the key event `e`.
        resolveShortcut: function (chord: string, e: ShortcutEvent) {
            const inTextInput = !!cfg.hz.scOffInInput && isTextInput(e.target);
            return viewer.keymap?.resolve(chord, viewer.shortcutContext(), { inTextInput }) ?? null;
        },

        // Runs an action directly, for the toolbar, the mouse wheel, and right-click full-zoom,
        // so they keep working however the action's keys are bound.  Like a key press, it's
        // forwarded from an iframe to the top frame, and it does nothing outside the action's
        // context.
        runShortcutAction: function (actionId: string, e: ShortcutEvent = { which: 0 }) {
            if (viewer.iFrame) {
                sendRuntimeMessage({
                    cmd: "from_frame",
                    shortcutAction: actionId,
                    event: serializeEvent(e as unknown as Record<string, unknown>)
                });
                return;
            }
            if (!e.repeat && viewer.keyup_freeze_on) viewer.keyup_freeze();
            const action = Keybindings.getAction(actionId);
            if (!action) return;
            const isActive = Keybindings.compileWhen(action.when);
            if (!isActive(viewer.shortcutContext())) return;
            return shortcutActions[actionId](e);
        },

        loadKeymap: function () {
            viewer.keymap = Keybindings.createKeymap(cfg.keybindings);
            // LEGACY-KEYS: sieve rules may read the old single-key settings
            cfg.keys = LegacyKeys.view(viewer.keymap);
        }

        // for backward compatibility with Extension rule
    };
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
    openTab(e?: ShortcutEvent, how?: string): void;
    download(msg: null, e?: ShortcutEvent): void;
    imageSendTo(sf: { url?: string; active?: boolean }): void;
    setResizeMode(mode: string, e?: ShortcutEvent): void;
}

export function createShortcutActions(
    viewer: ShortcutViewer,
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
        openTab,
        download,
        imageSendTo,
        setResizeMode
    }: ShortcutActionsDeps
): Record<string, ShortcutActionHandler> {
    const shortcutActions: Record<string, ShortcutActionHandler> = {
        "popup.reset": function () {
            if (viewer.state < 3 && viewer.fireHide) {
                viewer.m_over({ relatedTarget: viewer.TRG });
                return;
            }
            // leave the key to the browser, so it can exit fullscreen
            if (viewer.isFullscreenVideo()) return false;
            viewer.reset(true);
        },
        "media.playPause": function (e: ShortcutEvent) {
            const player = viewer.PLAYER;
            if (!player) return;
            if (e.repeat) {
                // held down: play at double speed until it's released (see keyup_pause)
                if (viewer.pauseIsDown === 1) {
                    viewer.pauseIsDown = 2;
                    viewer.playerIsPaused = player.paused();
                    player.play();
                    player.playbackRate(2);
                    player.options({ inactivityTimeout: 0 });
                    player.controls(true);
                    player.userActive(true);
                }
            } else {
                viewer.pauseIsDown = 1;
                viewer.pauseKey = shortcut.key(e)[0];
                win.addEventListener("keyup", viewer.keyup_pause, true);
            }
        },
        "general.preload": function () {
            viewer.preload();
        },
        "general.toggleSite": function () {
            sendRuntimeMessage({ cmd: "toggle" });
        },
        "save.save": function (e: ShortcutEvent) {
            if (!e.repeat) {
                download(null, e);
            }
        },
        "save.copyImage": function () {
            copyImg();
        },
        "save.copyUrl": function (e: ShortcutEvent) {
            copyUrls(e);
        },
        "view.zoomIn": function () {
            viewer.resize("+");
        },
        "view.zoomOut": function () {
            viewer.resize("-");
        },
        "album.grid": function () {
            viewer.gallery();
        },
        "view.hiRes": function () {
            viewer.hiResToggle({ shiftKey: false });
        },
        "view.hiResDefault": function () {
            viewer.hiResToggle({ shiftKey: true });
        },
        "view.fullZoom": function () {
            if (viewer.fullZm) viewer.fzDisable();
            else viewer.fzEnable({ shiftKey: false });
        },
        "view.fullZoomOtherMode": function () {
            viewer.fzEnable({ shiftKey: true });
        },
        "media.controls": function () {
            if (viewer.PLAYER) viewer.PLAYER.controls(!viewer.PLAYER.controls());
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
            viewer.album(1, true);
        },
        "album.previous": function () {
            viewer.album(-1, true);
        },
        "album.forward5": function () {
            viewer.album(5, true);
        },
        "album.back5": function () {
            viewer.album(-5, true);
        },
        "album.first": function () {
            viewer.album(true, true);
        },
        "album.last": function () {
            viewer.album(false, true);
        },
        "album.jump": function () {
            const album = cache.getAlbum(viewer.TRG?.IMGS_album) as
                | (AlbumList & { search?: string })
                | undefined;
            if (!album) return;
            const search = prompt("#", album.search || "") || null;
            if (search) {
                album.search = search;
                viewer.album(search, true);
            } else {
                // cancelling the prompt goes to the last item
                viewer.album(false, true);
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
                    if (!viewer.PLAYER) return;
                    viewer.PLAYER.currentTime(viewer.PLAYER.duration() * (tenths / 10));
                    viewer.PLAYER.userActive(true);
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
            if (!viewer.fullZm && viewer.state > 2) {
                cfg.hz.scaleUp = !cfg.hz.scaleUp;
                Port.send({ cmd: "savePrefs", prefs: { hz: { scaleUp: cfg.hz.scaleUp } } });
                viewer.show();
            }
        },
        "view.fullSpace": function () {
            cfg.hz.fullspace = !cfg.hz.fullspace;
            Port.send({ cmd: "savePrefs", prefs: { hz: { fullspace: cfg.hz.fullspace } } });
            viewer.show();
        },
        "view.fullscreen": function () {
            viewer.toggleFullscreen();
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
            viewer.toggleCaptionWrap();
            cfg.hz.capWrapByDef = !cfg.hz.capWrapByDef;
            Port.send({ cmd: "savePrefs", prefs: { hz: { capWrapByDef: cfg.hz.capWrapByDef } } });
        },
        "caption.cycle": function () {
            viewer.cycleCaptionState();
        },
        "general.history": function () {
            viewer.history(false);
        },
        "general.autoHistory": function () {
            viewer.history(true);
        },
        "open.sendTo": function () {
            if (viewer.CNT && viewer.CNT === viewer.IMG)
                imageSendTo({ url: viewer.CNT.src, active: true });
        },
        "open.sendToBackground": function () {
            if (viewer.CNT && viewer.CNT === viewer.IMG)
                imageSendTo({ url: viewer.CNT.src, active: false });
        },
        "open.tab": function (e: ShortcutEvent) {
            openTab(e, "tab");
        },
        "open.backgroundTab": function (e: ShortcutEvent) {
            openTab(e, "bg");
        },
        "open.window": function (e: ShortcutEvent) {
            openTab(e, "popup");
        },
        "general.preferences": function () {
            Port.send({ cmd: "options" });
            if (!viewer.fullZm) viewer.reset();
        },
        "general.editSiteRule": function () {
            Port.send({ cmd: "edit_site_rule" });
            if (!viewer.fullZm) viewer.reset();
        },
        "media.mute": function () {
            if (viewer.CNT !== viewer.VIDEOJS || !viewer.PLAYER) return false;
            viewer.PLAYER.muted(!viewer.PLAYER.muted());
        }
    };

    return shortcutActions;
}
