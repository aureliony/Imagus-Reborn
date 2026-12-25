"use strict";

import { Port, shortcut, cfg } from "../common/app.mjs";
import { Keybindings } from "../common/keybindings.mjs";
import { LegacyKeys } from "../common/keybindings-legacy.mjs";
import { RESIZE_MODE, pdsp, isTextInput, serializeEvent } from "./utils.mjs";

export function createShortcutMethods(
    PVI,
    win,
    { isDisabled, enableUntilPageReload, shortcutActions }
) {
    return {
        trackModifierTap: function (e) {
            if (e.repeat) return;
            // a new modifier press ends any earlier tap, so a second modifier makes it a chord
            PVI.cancelModifierTap();

            const [modifier, combination] = shortcut.key(e);
            if (combination !== modifier || e.metaKey) return;
            if (modifier === cfg.hz.actTrigger || !PVI.keymap?.entriesFor(modifier).length) return;

            PVI.tappedModifier = modifier;
            win.addEventListener("keyup", PVI.keyup_modifierTap, true);
            win.addEventListener("mousedown", PVI.cancelModifierTap, true);
            win.addEventListener("wheel", PVI.cancelModifierTap, { capture: true, passive: true });
        },
        cancelModifierTap: function () {
            if (!PVI.tappedModifier) return;
            PVI.tappedModifier = null;
            win.removeEventListener("keyup", PVI.keyup_modifierTap, true);
            win.removeEventListener("mousedown", PVI.cancelModifierTap, true);
            win.removeEventListener("wheel", PVI.cancelModifierTap, true);
        },
        keyup_modifierTap: function (e) {
            const chord = PVI.tappedModifier;
            if (!chord || shortcut.key(e)[0] !== chord) return;
            PVI.cancelModifierTap();
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "from_frame", event: serializeEvent(e) });
                return;
            }
            const match = PVI.resolveShortcut(chord, e);
            if (match) shortcutActions[match.action.id](e);
        },
        keyup_freeze: function (e) {
            if (!e || shortcut.key(e)[0] === cfg.hz.actTrigger) {
                PVI.freeze = !isDisabled();
                PVI.keyup_freeze_on = false;
                win.removeEventListener("keyup", PVI.keyup_freeze, true);
            }
        },

        keyup_pause: function (e) {
            if (!PVI.pauseIsDown) return;
            if (shortcut.key(e)[0] !== PVI.pauseKey) return;

            if (!PVI.PLAYER) {
                PVI.pauseIsDown = 0;
                win.removeEventListener("keyup", PVI.keyup_pause, true);
                return;
            }
            PVI.PLAYER.options({
                inactivityTimeout: PVI.PLAYER._isAudio ? 0 : cfg.hz.hideControlsDelay
            });
            PVI.PLAYER.controls(cfg.hz.hideControlsDelay >= 0 || PVI.PLAYER._isAudio);
            PVI.PLAYER.userActive(PVI.PLAYER._isAudio || cfg.hz.hideControlsDelay === 0);
            if (PVI.pauseIsDown === 1) {
                PVI.playerIsPaused = !PVI.PLAYER.paused();
            } else if (PVI.pauseIsDown === 2) {
                PVI.PLAYER.playbackRate(1);
            }
            if (PVI.playerIsPaused) {
                PVI.PLAYER.pause();
            } else {
                PVI.PLAYER.play();
            }
            PVI.pauseIsDown = 0;
            win.removeEventListener("keyup", PVI.keyup_pause, true);
        },

        key_action: function (e) {
            if (!cfg) return;
            if (e?.type) PVI.lastEvent = e;

            if (PVI.iFrame) {
                if (PVI.state >= 0 && !e.defaultPrevented) {
                    chrome.runtime.sendMessage({
                        cmd: "from_frame",
                        action: "key_action",
                        event: serializeEvent(e)
                    });
                    // a release ends a tap in its own listener (keyup_modifierTap)
                    if (e.type !== "keyup") {
                        if (shortcut.isModifier(e)) PVI.trackModifierTap(e);
                        else PVI.cancelModifierTap();
                    }
                }
                return;
            }

            if (e.type === "keyup") {
                PVI.setCursorHint(e);
                return;
            }

            if (shortcut.isModifier(e)) {
                PVI.trackModifierTap(e);
                if (PVI.keyup_freeze_on || typeof PVI.freeze === "number") return;
                if (!e.repeat && PVI.fullZm && (e.shiftKey || e.altKey || e.ctrlKey)) PVI.m_move(e);
                if (e.repeat || shortcut.key(e)[0] !== cfg.hz.actTrigger) return;
                if (PVI.fireHide && PVI.state < 3)
                    if (isDisabled()) PVI.m_over({ relatedTarget: PVI.TRG });
                    else PVI.load(PVI.SRC === null ? PVI.TRG.IMGS_c_resolved : PVI.SRC);
                enableUntilPageReload();
                PVI.keyup_freeze_on = true;
                win.addEventListener("keyup", PVI.keyup_freeze, true);
                return;
            }

            PVI.cancelModifierTap();

            if (!e.repeat) {
                if (PVI.keyup_freeze_on) PVI.keyup_freeze();
            } else if (PVI.freeze === false && !PVI.fullZm && PVI.lastScrollTRG) {
                PVI.mover({ target: PVI.lastScrollTRG });
            }

            const chord = shortcut.chord(e);
            if (!chord || !PVI.keymap) return;
            const match = PVI.resolveShortcut(chord, e);
            if (!match) return;
            if (shortcutActions[match.action.id](e) !== false) pdsp(e);
        },

        shortcutContext: function () {
            return {
                pending: PVI.state < 3 && !!PVI.fireHide,
                popup: PVI.state > 2 || !!PVI.LDR_msg,
                visible: PVI.state === 4,
                fullZm: !!PVI.fullZm,
                album: !!PVI.TRG?.IMGS_album,
                video: PVI.isVideo(),
                image: PVI.CNT === PVI.IMG,
                singleArrowSeek: !!cfg.hz.singleArrowTimeJumpInAlbum
            };
        },

        // Finds the binding a chord runs right now, if any, for the key event `e`.
        resolveShortcut: function (chord, e) {
            const inTextInput = !!cfg.hz.scOffInInput && isTextInput(e.target);
            return PVI.keymap.resolve(chord, PVI.shortcutContext(), { inTextInput });
        },

        // Runs an action directly, for the toolbar, the mouse wheel, and right-click full-zoom,
        // so they keep working however the action's keys are bound.  Like a key press, it's
        // forwarded from an iframe to the top frame, and it does nothing outside the action's
        // context.
        runShortcutAction: function (actionId, e = {}) {
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                    shortcutAction: actionId,
                    event: serializeEvent(e)
                });
                return;
            }
            if (!e.repeat && PVI.keyup_freeze_on) PVI.keyup_freeze();
            const isActive = Keybindings.compileWhen(Keybindings.getAction(actionId).when);
            if (!isActive(PVI.shortcutContext())) return;
            return shortcutActions[actionId](e);
        },

        loadKeymap: function () {
            PVI.keymap = Keybindings.createKeymap(cfg.keybindings);
            // LEGACY-KEYS: sieve rules may read the old single-key settings
            cfg.keys = LegacyKeys.view(PVI.keymap);
        }

        // for backward compatibility with Extension rule
    };
}

export function createShortcutActions(
    PVI,
    win,
    {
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
            if (PVI.state < 3 && PVI.fireHide) {
                PVI.m_over({ relatedTarget: PVI.TRG });
                return;
            }
            // leave the key to the browser, so it can exit fullscreen
            if (PVI.isFullscreenVideo()) return false;
            PVI.reset(true);
        },
        "media.playPause": function (e) {
            if (e.repeat) {
                // held down: play at double speed until it's released (see keyup_pause)
                if (PVI.pauseIsDown === 1) {
                    PVI.pauseIsDown = 2;
                    PVI.playerIsPaused = PVI.PLAYER.paused();
                    PVI.PLAYER.play();
                    PVI.PLAYER.playbackRate(2);
                    PVI.PLAYER.options({ inactivityTimeout: 0 });
                    PVI.PLAYER.controls(true);
                    PVI.PLAYER.userActive(true);
                }
            } else {
                PVI.pauseIsDown = 1;
                PVI.pauseKey = shortcut.key(e)[0];
                win.addEventListener("keyup", PVI.keyup_pause, true);
            }
        },
        "general.preload": function () {
            PVI.preload();
        },
        "general.toggleSite": function () {
            chrome.runtime.sendMessage({ cmd: "toggle" });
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
            PVI.resize("+");
        },
        "view.zoomOut": function () {
            PVI.resize("-");
        },
        "album.grid": function () {
            PVI.gallery();
        },
        "view.hiRes": function () {
            PVI.hiResToggle({ shiftKey: false });
        },
        "view.hiResDefault": function () {
            PVI.hiResToggle({ shiftKey: true });
        },
        "view.fullZoom": function () {
            if (PVI.fullZm) PVI.fzDisable();
            else PVI.fzEnable({ shiftKey: false });
        },
        "view.fullZoomOtherMode": function () {
            PVI.fzEnable({ shiftKey: true });
        },
        "media.controls": function () {
            PVI.PLAYER.controls(!PVI.PLAYER.controls());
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
            PVI.album(1, true);
        },
        "album.previous": function () {
            PVI.album(-1, true);
        },
        "album.forward5": function () {
            PVI.album(5, true);
        },
        "album.back5": function () {
            PVI.album(-5, true);
        },
        "album.first": function () {
            PVI.album(true, true);
        },
        "album.last": function () {
            PVI.album(false, true);
        },
        "album.jump": function () {
            const album = PVI.cache.getAlbum(PVI.TRG.IMGS_album);
            if (!album) return;
            const search = prompt("#", album.search || "") || null;
            if (search) {
                album.search = search;
                PVI.album(search, true);
            } else {
                // cancelling the prompt goes to the last item
                PVI.album(false, true);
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
                    PVI.PLAYER.currentTime(PVI.PLAYER.duration() * (tenths / 10));
                    PVI.PLAYER.userActive(true);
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
            if (!PVI.fullZm && PVI.state > 2) {
                cfg.hz.scaleUp = !cfg.hz.scaleUp;
                Port.send({ cmd: "savePrefs", prefs: { hz: { scaleUp: cfg.hz.scaleUp } } });
                PVI.show();
            }
        },
        "view.fullSpace": function () {
            cfg.hz.fullspace = !cfg.hz.fullspace;
            Port.send({ cmd: "savePrefs", prefs: { hz: { fullspace: cfg.hz.fullspace } } });
            PVI.show();
        },
        "view.fullscreen": function () {
            PVI.toggleFullscreen();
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
            if (PVI.CAP)
                PVI.CAP.style.whiteSpace =
                    PVI.CAP.style.whiteSpace === "nowrap" ? "normal" : "nowrap";
            cfg.hz.capWrapByDef = !cfg.hz.capWrapByDef;
            Port.send({ cmd: "savePrefs", prefs: { hz: { capWrapByDef: cfg.hz.capWrapByDef } } });
        },
        "caption.cycle": function () {
            if (!PVI.CAP) return;
            let captionState;
            switch (PVI.CAP.state) {
                case 0:
                    captionState = cfg.hz.capWH || cfg.hz.capText ? 1 : 2;
                    break;
                case 2:
                    captionState = 0;
                    break;
                default:
                    captionState = cfg.hz.capWH && cfg.hz.capText ? 0 : 2;
            }
            PVI.CAP.state = captionState;
            PVI.CAP.style.display = "none";
            PVI.updateCaption();
            PVI.show();
        },
        "general.history": function () {
            PVI.history(false);
        },
        "general.autoHistory": function () {
            PVI.history(true);
        },
        "open.sendTo": function () {
            if (PVI.CNT === PVI.IMG) imageSendTo({ url: PVI.CNT.src, active: true });
        },
        "open.sendToBackground": function () {
            if (PVI.CNT === PVI.IMG) imageSendTo({ url: PVI.CNT.src, active: false });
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
            if (!PVI.fullZm) PVI.reset();
        },
        "general.editSiteRule": function () {
            Port.send({ cmd: "edit_site_rule" });
            if (!PVI.fullZm) PVI.reset();
        },
        "media.mute": function () {
            if (PVI.CNT !== PVI.VIDEOJS) return false;
            PVI.PLAYER.muted(!PVI.PLAYER.muted());
        }
    };

    return shortcutActions;
}
