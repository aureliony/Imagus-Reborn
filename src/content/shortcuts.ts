"use strict";

import { Port, shortcut, cfg, sendRuntimeMessage } from "../common/app.ts";
import { Keybindings } from "../common/keybindings.ts";
import { LegacyKeys } from "../common/keybindings-legacy.ts";
import { RESIZE_MODE, pdsp, isTextInput, serializeEvent } from "./utils.ts";

export function createShortcutMethods(
    viewer: any,
    win: Window,
    { isDisabled, enableUntilPageReload, shortcutActions }: any
) {
    return {
        trackModifierTap: function (e: any) {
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
        keyup_modifierTap: function (e: any) {
            const chord = viewer.tappedModifier;
            if (!chord || shortcut.key(e)[0] !== chord) return;
            viewer.cancelModifierTap();
            if (viewer.iFrame) {
                sendRuntimeMessage({ cmd: "from_frame", event: serializeEvent(e) });
                return;
            }
            const match = viewer.resolveShortcut(chord, e);
            if (match) shortcutActions[match.action.id](e);
        },
        keyup_freeze: function (e) {
            if (!e || shortcut.key(e)[0] === cfg.hz.actTrigger) {
                viewer.freeze = !isDisabled();
                viewer.keyup_freeze_on = false;
                win.removeEventListener("keyup", viewer.keyup_freeze, true);
            }
        },

        keyup_pause: function (e) {
            if (!viewer.pauseIsDown) return;
            if (shortcut.key(e)[0] !== viewer.pauseKey) return;

            if (!viewer.PLAYER) {
                viewer.pauseIsDown = 0;
                win.removeEventListener("keyup", viewer.keyup_pause, true);
                return;
            }
            viewer.PLAYER.options({
                inactivityTimeout: viewer.PLAYER._isAudio ? 0 : cfg.hz.hideControlsDelay
            });
            viewer.PLAYER.controls(cfg.hz.hideControlsDelay >= 0 || viewer.PLAYER._isAudio);
            viewer.PLAYER.userActive(viewer.PLAYER._isAudio || cfg.hz.hideControlsDelay === 0);
            if (viewer.pauseIsDown === 1) {
                viewer.playerIsPaused = !viewer.PLAYER.paused();
            } else if (viewer.pauseIsDown === 2) {
                viewer.PLAYER.playbackRate(1);
            }
            if (viewer.playerIsPaused) {
                viewer.PLAYER.pause();
            } else {
                viewer.PLAYER.play();
            }
            viewer.pauseIsDown = 0;
            win.removeEventListener("keyup", viewer.keyup_pause, true);
        },

        key_action: function (e) {
            if (!cfg) return;
            if (e?.type) viewer.lastEvent = e;

            if (viewer.iFrame) {
                if (viewer.state >= 0 && !e.defaultPrevented) {
                    sendRuntimeMessage({
                        cmd: "from_frame",
                        action: "key_action",
                        event: serializeEvent(e)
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
                viewer.setCursorHint(e);
                return;
            }

            if (shortcut.isModifier(e)) {
                viewer.trackModifierTap(e);
                if (viewer.keyup_freeze_on || typeof viewer.freeze === "number") return;
                if (!e.repeat && viewer.fullZm && (e.shiftKey || e.altKey || e.ctrlKey))
                    viewer.m_move(e);
                if (e.repeat || shortcut.key(e)[0] !== cfg.hz.actTrigger) return;
                if (viewer.fireHide && viewer.state < 3)
                    if (isDisabled()) viewer.m_over({ relatedTarget: viewer.TRG });
                    else viewer.load(viewer.SRC === null ? viewer.TRG.IMGS_c_resolved : viewer.SRC);
                enableUntilPageReload();
                viewer.keyup_freeze_on = true;
                win.addEventListener("keyup", viewer.keyup_freeze, true);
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
            if (shortcutActions[match.action.id](e) !== false) pdsp(e);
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
        resolveShortcut: function (chord, e) {
            const inTextInput = !!cfg.hz.scOffInInput && isTextInput(e.target);
            return viewer.keymap.resolve(chord, viewer.shortcutContext(), { inTextInput });
        },

        // Runs an action directly, for the toolbar, the mouse wheel, and right-click full-zoom,
        // so they keep working however the action's keys are bound.  Like a key press, it's
        // forwarded from an iframe to the top frame, and it does nothing outside the action's
        // context.
        runShortcutAction: function (actionId, e = {}) {
            if (viewer.iFrame) {
                sendRuntimeMessage({
                    cmd: "from_frame",
                    shortcutAction: actionId,
                    event: serializeEvent(e)
                });
                return;
            }
            if (!e.repeat && viewer.keyup_freeze_on) viewer.keyup_freeze();
            const isActive = Keybindings.compileWhen(Keybindings.getAction(actionId).when);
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

/**
 * @param {object} viewer
 * @param {Window} win
 * @param {{ cache: ReturnType<import("./cache.ts").createMediaCache>, seekMediaBy: Function, changeMediaVolume: Function, changeMediaSpeed: Function, stepMediaFrame: Function, flip: Function, rotate: Function, copyImg: Function, copyUrls: Function, openTab: Function, download: Function, imageSendTo: Function, setResizeMode: Function }} deps
 */
export function createShortcutActions(
    viewer,
    win,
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
    }
) {
    var shortcutActions = {
        "popup.reset": function () {
            if (viewer.state < 3 && viewer.fireHide) {
                viewer.m_over({ relatedTarget: viewer.TRG });
                return;
            }
            // leave the key to the browser, so it can exit fullscreen
            if (viewer.isFullscreenVideo()) return false;
            viewer.reset(true);
        },
        "media.playPause": function (e) {
            if (e.repeat) {
                // held down: play at double speed until it's released (see keyup_pause)
                if (viewer.pauseIsDown === 1) {
                    viewer.pauseIsDown = 2;
                    viewer.playerIsPaused = viewer.PLAYER.paused();
                    viewer.PLAYER.play();
                    viewer.PLAYER.playbackRate(2);
                    viewer.PLAYER.options({ inactivityTimeout: 0 });
                    viewer.PLAYER.controls(true);
                    viewer.PLAYER.userActive(true);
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
        "save.save": function (e) {
            if (!e.repeat) {
                download(null, e);
            }
        },
        "save.copyImage": function () {
            copyImg();
        },
        "save.copyUrl": function (e) {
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
            viewer.PLAYER.controls(!viewer.PLAYER.controls());
        },
        "media.forward": function (e) {
            seekMediaBy(5, e);
        },
        "media.back": function (e) {
            seekMediaBy(-5, e);
        },
        "media.forwardLong": function (e) {
            seekMediaBy(15, e);
        },
        "media.backLong": function (e) {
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
            const album = cache.getAlbum(viewer.TRG.IMGS_album);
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
                    viewer.PLAYER.currentTime(viewer.PLAYER.duration() * (tenths / 10));
                    viewer.PLAYER.userActive(true);
                }
            ])
        ),
        "view.sizeNatural": function (e) {
            setResizeMode(RESIZE_MODE.ORIG, e);
        },
        "view.sizeFit": function (e) {
            setResizeMode(RESIZE_MODE.FIT, e);
        },
        "view.sizeFitWidth": function (e) {
            setResizeMode(RESIZE_MODE.FITW, e);
        },
        "view.sizeFitHeight": function (e) {
            setResizeMode(RESIZE_MODE.FITH, e);
        },
        "view.sizeFitBoth": function (e) {
            setResizeMode(RESIZE_MODE.FITBOTH, e);
        },
        "view.sizeZoomLock": function (e) {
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
            if (viewer.CNT === viewer.IMG) imageSendTo({ url: viewer.CNT.src, active: true });
        },
        "open.sendToBackground": function () {
            if (viewer.CNT === viewer.IMG) imageSendTo({ url: viewer.CNT.src, active: false });
        },
        "open.tab": function (e) {
            openTab(e, "tab");
        },
        "open.backgroundTab": function (e) {
            openTab(e, "bg");
        },
        "open.window": function (e) {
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
            if (viewer.CNT !== viewer.VIDEOJS) return false;
            viewer.PLAYER.muted(!viewer.PLAYER.muted());
        }
    };

    return shortcutActions;
}
