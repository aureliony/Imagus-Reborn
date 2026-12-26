"use strict";

import { Port, shortcut, cfg, sendRuntimeMessage } from "../common/app.ts";
import { Keybindings } from "../common/keybindings.ts";
import { LegacyKeys } from "../common/keybindings-legacy.ts";
import { RESIZE_MODE, pdsp, isTextInput, serializeEvent } from "./utils.ts";
import type { ListenerScope } from "./listener-scope.ts";
import type { KeyboardLikeEvent } from "../types/config.ts";
import type {
    AlbumList,
    DomRefs,
    HoverState,
    InputState,
    MediaCache,
    MediaPlaybackState,
    PopupState
} from "../types/viewer.ts";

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
    m_move(e?: Event | Array<number | boolean | null>): void;
    m_over(e: { relatedTarget: HTMLElement | null }): void;
    mover(e: { target: HTMLElement }): void;
    load(src: unknown): void;
    isVideo(): boolean;
}

type ShortcutViewer = {
    dom: Pick<DomRefs, "CNT" | "IMG" | "VIDEOJS">;
    hover: Pick<HoverState, "TRG" | "lastEvent" | "lastScrollTRG">;
    input: Pick<
        InputState,
        "freeze" | "keymap" | "keyup_freeze_on" | "pauseIsDown" | "pauseKey" | "tappedModifier"
    >;
    media: Pick<MediaPlaybackState, "PLAYER" | "SRC" | "playerIsPaused">;
    popup: Pick<PopupState, "LDR_msg" | "fireHide" | "fullZm" | "iFrame" | "state">;
};

export function createShortcutMethods(
    slices: ShortcutViewer,
    win: Window,
    {
        isDisabled,
        pauseScope,
        enableUntilPageReload,
        shortcutActions,
        setCursorHint,
        m_move,
        m_over,
        mover,
        load,
        isVideo
    }: ShortcutMethodsDeps
) {
    const shortcutMethods = {
        trackModifierTap: function (e: ShortcutEvent) {
            if (e.repeat) return;
            // a new modifier press ends any earlier tap, so a second modifier makes it a chord
            shortcutMethods.cancelModifierTap();

            const [modifier, combination] = shortcut.key(e);
            if (combination !== modifier || e.metaKey) return;
            if (modifier === cfg.hz.actTrigger || !slices.input.keymap?.entriesFor(modifier).length)
                return;

            slices.input.tappedModifier = modifier;
            win.addEventListener("keyup", shortcutMethods.keyup_modifierTap, true);
            win.addEventListener("mousedown", shortcutMethods.cancelModifierTap, true);
            win.addEventListener("wheel", shortcutMethods.cancelModifierTap, {
                capture: true,
                passive: true
            });
        },
        cancelModifierTap: function () {
            if (!slices.input.tappedModifier) return;
            slices.input.tappedModifier = null;
            win.removeEventListener("keyup", shortcutMethods.keyup_modifierTap, true);
            win.removeEventListener("mousedown", shortcutMethods.cancelModifierTap, true);
            win.removeEventListener("wheel", shortcutMethods.cancelModifierTap, true);
        },
        keyup_modifierTap: function (e: ShortcutEvent) {
            const chord = slices.input.tappedModifier;
            if (!chord || shortcut.key(e)[0] !== chord) return;
            shortcutMethods.cancelModifierTap();
            if (slices.popup.iFrame) {
                sendRuntimeMessage({
                    cmd: "from_frame",
                    event: serializeEvent(e as unknown as Record<string, unknown>)
                });
                return;
            }
            const match = shortcutMethods.resolveShortcut(chord, e);
            if (match) shortcutActions[match.action.id](e);
        },
        keyup_freeze: function (e?: ShortcutEvent) {
            if (!e || shortcut.key(e)[0] === cfg.hz.actTrigger) {
                slices.input.freeze = !isDisabled();
                slices.input.keyup_freeze_on = false;
                win.removeEventListener(
                    "keyup",
                    shortcutMethods.keyup_freeze as unknown as EventListener,
                    true
                );
            }
        },

        keyup_pause: function (e: ShortcutEvent) {
            if (!slices.input.pauseIsDown) return;
            if (shortcut.key(e)[0] !== slices.input.pauseKey) return;

            const player = slices.media.PLAYER;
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
                    sendRuntimeMessage({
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
                if (slices.input.keyup_freeze_on || typeof slices.input.freeze === "number") return;
                if (!e.repeat && slices.popup.fullZm && (e.shiftKey || e.altKey || e.ctrlKey))
                    m_move(e as unknown as Event);
                if (e.repeat || shortcut.key(e)[0] !== cfg.hz.actTrigger) return;
                if (slices.popup.fireHide && slices.popup.state < 3)
                    if (isDisabled()) m_over({ relatedTarget: slices.hover.TRG });
                    else
                        load(
                            slices.media.SRC === null
                                ? slices.hover.TRG?.IMGS_c_resolved
                                : slices.media.SRC
                        );
                enableUntilPageReload();
                slices.input.keyup_freeze_on = true;
                win.addEventListener(
                    "keyup",
                    shortcutMethods.keyup_freeze as unknown as EventListener,
                    true
                );
                return;
            }

            shortcutMethods.cancelModifierTap();

            if (!e.repeat) {
                if (slices.input.keyup_freeze_on) shortcutMethods.keyup_freeze();
            } else if (
                slices.input.freeze === false &&
                !slices.popup.fullZm &&
                slices.hover.lastScrollTRG
            ) {
                mover({ target: slices.hover.lastScrollTRG });
            }

            const chord = shortcut.chord(e);
            if (!chord || !slices.input.keymap) return;
            const match = shortcutMethods.resolveShortcut(chord, e);
            if (!match) return;
            if (shortcutActions[match.action.id](e) !== false) pdsp(e as unknown as Event);
        },

        shortcutContext: function () {
            return {
                pending: slices.popup.state < 3 && !!slices.popup.fireHide,
                popup: slices.popup.state > 2 || !!slices.popup.LDR_msg,
                visible: slices.popup.state === 4,
                fullZm: !!slices.popup.fullZm,
                album: !!slices.hover.TRG?.IMGS_album,
                video: isVideo(),
                image: slices.dom.CNT === slices.dom.IMG,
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

        // Runs an action directly, for the toolbar, the mouse wheel, and right-click full-zoom,
        // so they keep working however the action's keys are bound.  Like a key press, it's
        // forwarded from an iframe to the top frame, and it does nothing outside the action's
        // context.
        runShortcutAction: function (actionId: string, e: ShortcutEvent = { which: 0 }) {
            if (slices.popup.iFrame) {
                sendRuntimeMessage({
                    cmd: "from_frame",
                    shortcutAction: actionId,
                    event: serializeEvent(e as unknown as Record<string, unknown>)
                });
                return;
            }
            if (!e.repeat && slices.input.keyup_freeze_on) shortcutMethods.keyup_freeze();
            const action = Keybindings.getAction(actionId);
            if (!action) return;
            const isActive = Keybindings.compileWhen(action.when);
            if (!isActive(shortcutMethods.shortcutContext())) return;
            return shortcutActions[actionId](e);
        },

        loadKeymap: function () {
            slices.input.keymap = Keybindings.createKeymap(cfg.keybindings);
            // LEGACY-KEYS: sieve rules may read the old single-key settings
            cfg.keys = LegacyKeys.view(slices.input.keymap);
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
    openTab(e?: ShortcutEvent, how?: string): void;
    download(msg: null, e?: ShortcutEvent): void;
    imageSendTo(sf: { url?: string; active?: boolean }): void;
    setResizeMode(mode: string, e?: ShortcutEvent): void;
    album(idx: string | number | boolean, manual?: boolean): void;
    cycleCaptionState(): boolean;
    fzDisable(): void;
    fzEnable(e?: { shiftKey?: boolean }): void;
    gallery(): void;
    hiResToggle(e?: { shiftKey?: boolean }): void;
    history(auto?: boolean): void;
    isFullscreenVideo(): boolean;
    pauseScope: ListenerScope;
    onKeyupPause(e: Event): void;
    m_over(e: { relatedTarget: HTMLElement | null }): void;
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
        openTab,
        download,
        imageSendTo,
        setResizeMode,
        album,
        cycleCaptionState,
        fzDisable,
        fzEnable,
        gallery,
        hiResToggle,
        history,
        isFullscreenVideo,
        pauseScope,
        onKeyupPause,
        m_over,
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
            if (slices.popup.state < 3 && slices.popup.fireHide) {
                m_over({ relatedTarget: slices.hover.TRG });
                return;
            }
            // leave the key to the browser, so it can exit fullscreen
            if (isFullscreenVideo()) return false;
            reset(true);
        },
        "media.playPause": function (e: ShortcutEvent) {
            const player = slices.media.PLAYER;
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
                slices.input.pauseKey = shortcut.key(e)[0];
                win.addEventListener("keyup", (event) => onKeyupPause(event), {
                    capture: true,
                    signal: pauseScope.signal()
                });
            }
        },
        "general.preload": function () {
            preload();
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
            if (slices.popup.fullZm) fzDisable();
            else fzEnable({ shiftKey: false });
        },
        "view.fullZoomOtherMode": function () {
            fzEnable({ shiftKey: true });
        },
        "media.controls": function () {
            if (slices.media.PLAYER) slices.media.PLAYER.controls(!slices.media.PLAYER.controls());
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
            const albumData = cache.getAlbum(slices.hover.TRG?.IMGS_album) as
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
                    if (!slices.media.PLAYER) return;
                    slices.media.PLAYER.currentTime(slices.media.PLAYER.duration() * (tenths / 10));
                    slices.media.PLAYER.userActive(true);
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
            if (!slices.popup.fullZm && slices.popup.state > 2) {
                cfg.hz.scaleUp = !cfg.hz.scaleUp;
                Port.send({ cmd: "savePrefs", prefs: { hz: { scaleUp: cfg.hz.scaleUp } } });
                show();
            }
        },
        "view.fullSpace": function () {
            cfg.hz.fullspace = !cfg.hz.fullspace;
            Port.send({ cmd: "savePrefs", prefs: { hz: { fullspace: cfg.hz.fullspace } } });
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
            Port.send({ cmd: "savePrefs", prefs: { hz: { capWrapByDef: cfg.hz.capWrapByDef } } });
        },
        "caption.cycle": function () {
            cycleCaptionState();
        },
        "general.history": function () {
            history(false);
        },
        "general.autoHistory": function () {
            history(true);
        },
        "open.sendTo": function () {
            if (slices.dom.CNT && slices.dom.CNT === slices.dom.IMG)
                imageSendTo({ url: slices.dom.CNT.src, active: true });
        },
        "open.sendToBackground": function () {
            if (slices.dom.CNT && slices.dom.CNT === slices.dom.IMG)
                imageSendTo({ url: slices.dom.CNT.src, active: false });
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
            if (!slices.popup.fullZm) reset();
        },
        "general.editSiteRule": function () {
            Port.send({ cmd: "edit_site_rule" });
            if (!slices.popup.fullZm) reset();
        },
        "media.mute": function () {
            if (slices.dom.CNT !== slices.dom.VIDEOJS || !slices.media.PLAYER) return false;
            slices.media.PLAYER.muted(!slices.media.PLAYER.muted());
        }
    };

    return shortcutActions;
}
