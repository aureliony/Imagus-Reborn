"use strict";
import { Port, cfg, setCfg, getMainWorldVar } from "../common/app.mjs";
import { Grants } from "../common/grants.mjs";
import {
    shouldResetForStyleChange,
    checkIMG as checkIMGHelper,
    getElementsFromPoint as getElementsFromPointHelper
} from "./utils.mjs";
import {
    seekMediaBy as seekMediaByHelper,
    changeMediaVolume as changeMediaVolumeHelper,
    changeMediaSpeed as changeMediaSpeedHelper,
    stepMediaFrame as stepMediaFrameHelper,
    createVideoMethods
} from "./video.mjs";
import { imageSendTo as imageSendToHelper, createMediaActionHelpers } from "./media-actions.mjs";
import { createCaptionMethods } from "./caption.mjs";
import { createGalleryMethods } from "./gallery.mjs";
import { createFullzoomMethods, createSetResizeMode } from "./fullzoom.mjs";
import { createResolverMethods } from "./resolver.mjs";
import { createShortcutMethods, createShortcutActions } from "./shortcuts.mjs";
import { createMediaCache } from "./cache.mjs";
import { createTimerRegistry } from "./timers.mjs";
import { computePopupLayout, computeLoaderLayout } from "./positioning.mjs";
import { createCursorMethods } from "./cursor.mjs";
import { createHoverMarkMethods } from "./hover-mark.mjs";
import { createPreloadMethods } from "./preload.mjs";
import { createIframeBridge } from "./iframe-bridge.mjs";
import { createDomShell } from "./dom-shell.mjs";
import { createMediaLoader } from "./media-loader.mjs";
import { createEventController } from "./events.mjs";

// Keep helper reachable for function-compiled sieve rules.
globalThis.getMainWorldVar = getMainWorldVar;

(function (win, doc) {
    if (!doc || doc instanceof win.HTMLDocument === false) return;
    var imgDoc = doc.images && doc.images.length === 1 && doc.images[0];
    if (imgDoc && imgDoc.parentNode === doc.body && imgDoc.src === win.location.href) return;

    // handle direct video links
    if (
        doc.body?.children?.length < 5 &&
        doc.body?.children[0]?.localName === "video" &&
        doc.body.children[0].currentSrc === win.location.href
    ) {
        // get time position from hash in case the video is opened from Imagus
        const time = /imagus_time=(\d+)/.exec(win.location.hash);
        if (time) {
            const video = doc.body.children[0];
            video.currentTime = parseInt(time[1], 10);
        }
        return;
    }

    async function transformToAsync(code) {
        const m = /\bXMLHttpRequest\b[\s\S]+\.open\(.+,.+,/.exec(code);
        if (!cfg.hz.asyncRules || !m) return code;

        const result = await chrome.runtime.sendMessage({ cmd: "transform_to_async", code });
        if (result?.error) {
            throw new Error(result.error);
        }

        return result.code;
    }

    const _ = function (msg) {
        return cfg?.messages?.[msg] || msg;
    };

    const isDisabled = function () {
        return !!cfg && cfg.hz.deactivate === 1;
    };

    const enableUntilPageReload = function () {
        if (!cfg || cfg.hz.deactivate !== 2 || !viewer.TRG) return false;
        cfg.hz.deactivate = 1;
        viewer.freeze = false;
        return true;
    };

    // Mirrors the picture; a video mirrors inside its player, so the controls stay readable.
    var isUrlIgnored = function (url) {
        if (!cfg.hz.grantUrlsEnabled || !cfg.grantUrls?.length || !url) return false;

        if (Array.isArray(url)) {
            return url.some(checkUrl);
        } else if (typeof url === "string") {
            return checkUrl(url);
        }

        function checkUrl(url) {
            for (const g of cfg.grantUrls) {
                try {
                    if (g.op[1] && typeof g.url === "string") {
                        g.url = new RegExp(g.url, "i");
                    }
                    if (g.op[0] === "!" && Grants.matches(url, g)) {
                        console.log(`Imagus ignore element with url: ${url}`);
                        return true;
                    }
                } catch (error) {
                    console.error("Error processing grants:", error);
                }
            }
        }
    };

    var imageSendTo = (sf) => imageSendToHelper(sf, _);

    var checkIMG = (node) => checkIMGHelper(node, doc);

    function getElementFromPoint(x, y) {
        return viewer.ROOT?.shadowRoot?.elementFromPoint(x, y) || doc.elementFromPoint(x, y);
    }

    const getElementsFromPoint = (x, y, importantFirst = true) =>
        getElementsFromPointHelper(x, y, importantFirst, doc);

    let flip, rotate, copyImg, copyUrls, openTab, download, setResizeMode, shortcutActions;

    const mediaCache = createMediaCache();
    const timers = createTimerRegistry(win);

    var viewer = {
        TRG: null,
        DIV: null,
        IMG: null,
        CAP: null,
        LDR: null,
        CUR: null,
        PREVIEW: null,
        POSTVIEW: null,
        HLP: doc.createElement("a"),
        anim: {},
        cache: mediaCache,
        stack: mediaCache.asLegacyStack(),
        timers,
        resolving: [],
        lastTRGStyle: { cursor: null, outline: null },
        wh: {
            ldrW: 38,
            ldrH: 38,
            curW: 38,
            curH: 38
        },
        iFrame: undefined,

        /* state
            -1 - turned off
            0 - uninitialized - viewer.DIV not created
            1 - hidden - viewer.DIV and viewer.LDR are in the DOM, but not displayed
            2 - hiding - viewer.DIV or viewer.LDR is hiding
            3 - loading - viewer.LDR is visible, but viewer.IMG is hidden
            4 - visible - viewer.IMG is visible
        */
        state: null,
        setState: function (state, force) {
            if (viewer.state !== -1 || force) {
                viewer.state = state;
                if (!viewer.iFrame) {
                    chrome.runtime.sendMessage({
                        cmd: "to_frame",
                        state: viewer.state,
                        fullZm: viewer.fullZm
                    });
                }
            }
        },

        /* gallery state
            0 - not initialized
            1 - ready, hidden
            2 - visible
        */
        galleryState: 0,

        rgxHTTPs: /^https?:\/\/(?:www\.)?/,
        pageProtocol: win.location.protocol.replace(/^(?!https?:).+/, "http:"),
        palette: {
            load: "rgb(255, 255, 255)",
            R_load: "rgb(255, 204, 204)",
            res: "rgb(222, 255, 205)",
            R_res: "rgb(255, 234, 128)",
            R_js: "rgb(200, 200, 200)",
            pile_fg: "#000",
            pile_bg: "rgb(255, 255, 0)"
        },

        convertSieveRegexes: function () {
            let s = cfg.sieve,
                i;
            if (!Array.isArray(s) || !(i = s.length) || typeof (s[0].link || s[0].img) !== "string")
                return;
            while (i--) {
                if (s[i].link) s[i].link = RegExp(s[i].link, "i");
                if (s[i].img) s[i].img = RegExp(s[i].img, "i");
            }
        },

        show: function (msg) {
            if (viewer.iFrame) {
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                    msg: msg,
                    x: viewer.x,
                    y: viewer.y,
                    x0: viewer.x0,
                    y0: viewer.y0
                });
                return;
            }
            if (typeof msg === "string") {
                viewer.HD_cursor(true);
                viewer.BOX = viewer.LDR;
                viewer.LDR.style.backgroundColor = viewer.palette[msg];
                if (msg[0] !== "R" && viewer.state !== 3 && !viewer.fullZm) {
                    viewer.setState(3);
                    viewer.LDR_msg = msg;
                }
            }
            if (msg) {
                if (viewer.state === 2 && cfg.hz.waitHide) return;
                viewportDimensions();
                if (viewer.state < 3 || viewer.LDR_msg) {
                    viewer.LDR_msg = null;
                    win.addEventListener("wheel", viewer.onWheel, { capture: true, passive: false });
                }
                if (msg === true) {
                    viewer.BOX = viewer.DIV;
                    viewer.LDR.classList.remove("show");
                    viewer.CNT.style.display = "block";
                    const el = viewer.CNT === viewer.IMG ? viewer.VIDEOJS : viewer.IMG;
                    if (el) el.style.display = "none";
                    if (typeof viewer.DIV.cursor_hide === "function") viewer.DIV.cursor_hide();
                } else if (viewer.state < 4) {
                    if (viewer.anim.left || viewer.anim.top) {
                        viewer.DIV.style.left = viewer.x + "px";
                        viewer.DIV.style.top = viewer.y + "px";
                    }
                    if (viewer.anim.width || viewer.anim.height)
                        viewer.DIV.style.width = viewer.DIV.style.height = "0";
                }
                if (
                    (viewer.state < 3 || viewer.BOX === viewer.LDR) &&
                    !viewer.BOX.classList.contains("show") &&
                    (((viewer.anim.left || viewer.anim.top) && viewer.BOX === viewer.DIV) ||
                        viewer.BOX === viewer.LDR)
                )
                    viewer.show(null);
                viewer.BOX.classList.add("show");
                viewer.setState(viewer.BOX === viewer.LDR ? 3 : 4);

                if (cfg.hz.fzDefault && !viewer.fzDefaultSuspended && viewer.state === 4) {
                    win.requestAnimationFrame(viewer.fzEnable);
                }
                viewer.DIV.classList.toggle("album", !!viewer.TRG?.IMGS_album);
                if (viewer.TRG?.title) {
                    viewer.TRG.IMGS_title = viewer.TRG.title;
                    viewer.TRG.title = "";
                }
            }
            var x = viewer.x;
            var y = viewer.y;
            var left, top, w, h;

            if ((msg === undefined && viewer.state === 4) || msg === true) {
                msg = false;
                if (viewer.TRG?.IMGS_SVG) {
                    h = viewer.cache.getSvgSize(viewer.IMG.src);
                    w = h[0];
                    h = h[1];
                } else {
                    w = viewer.CNT.naturalWidth;
                    h = viewer.CNT.naturalHeight;
                    if (!w) {
                        msg = true;
                    }
                }
            }

            if (viewer.fullZm) {
                if (!viewer.BOX) viewer.BOX = viewer.LDR;
                if (msg === false) {
                    viewer.resize(viewer.resizeMode || false);
                    viewer.updateCaption();
                } else viewer.m_move();
                return;
            }

            if (msg === false) {
                const [winW, winH] = events.getWinSize();
                const layout = computePopupLayout({
                    x,
                    y,
                    pointerX: viewer.x,
                    pointerY: viewer.y,
                    winW,
                    winH,
                    width: w,
                    height: h,
                    dbox: viewer.DBOX,
                    tbox: viewer.TBOX,
                    rot: viewer.popupRotation() % 180 !== 0,
                    capHeight: viewer.getCapHeight(),
                    placement: cfg.hz.placement,
                    fullspace: cfg.hz.fullspace,
                    scaleUp: cfg.hz.scaleUp,
                    minPopupDistance: cfg.hz.minPopupDistance,
                    isHelperTarget: viewer.TRG === viewer.HLP,
                    capPos: cfg.hz.capPos
                });
                left = layout.left;
                top = layout.top;
                viewer.DIV.style.width = layout.width + "px";
                viewer.DIV.style.height = layout.height + "px";
                viewer.updateCaption();
            } else {
                const [winW, winH] = events.getWinSize();
                const loaderPos = computeLoaderLayout({
                    x,
                    y,
                    winW,
                    winH,
                    ldrW: viewer.wh.ldrW,
                    ldrH: viewer.wh.ldrH,
                    placement: cfg.hz.placement,
                    minPopupDistance: cfg.hz.minPopupDistance
                });
                left = loaderPos.left;
                top = loaderPos.top;
            }
            if (left !== undefined) {
                viewer.BOX.style.left = Math.floor(left) + "px";
                viewer.BOX.style.top = Math.floor(top) + "px";
            }
            viewer.showHVR();
            viewer.setCursorHint();
        },
        onMessage: async function (d) {
            if (!d) return;
            if (d.cmd === "resolved") {
                var trg = viewer.resolving[d.id] || viewer.TRG;
                var rule = cfg.sieve[d.params.rule.id];
                delete viewer.resolving[d.id];
                if (!d.return_url) viewer.create();
                if (!d.cache && (d.m === true || d.params.rule.skip_resolve)) {
                    try {
                        if (rule.res === 1 && typeof d.params.rule.req_res === "string") {
                            const AsyncFunction = async function () {}.constructor;
                            const debug = cfg.hz.debugRules ? "debugger;\n" : "";
                            try {
                                // TODO: this async translation and all related code can be removed when
                                // XMLHttpRequest is replaced with fetch in all rules
                                const asyncCode = await transformToAsync(d.params.rule.req_res);
                                rule.res = AsyncFunction("$", `${debug}${asyncCode}`);
                            } catch (ex) {
                                if (cfg.hz.debugRules) viewer.showMsg("❓ " + ex.message);
                                rule.res = AsyncFunction("$", `${debug}${d.params.rule.req_res}`);
                            }
                        }
                        viewer.node = trg;
                        d.m = await rule.res.call(viewer, d.params);

                        if (trg !== viewer.TRG) return;

                        if (viewer.CNT?.filename && trg) {
                            trg.IMGS_filename = viewer.CNT.filename;
                        }
                    } catch (ex) {
                        if (cfg.hz.debugRules) viewer.showMsg("❌ " + ex.message);
                        console.error(
                            cfg.app?.name + ": [rule " + d.params.rule.id + "] " + ex.message
                        );
                        if (!d.return_url && trg === viewer.TRG) viewer.show("R_js");
                        return 1;
                    }

                    if (
                        trg?.IMGS_ext_data &&
                        ((typeof d.m === "string" &&
                            d.m.trim().toLowerCase() === "imagus://extension") ||
                            (typeof d.m?.loop === "string" &&
                                d.m.loop.trim().toLowerCase() === "imagus://extension"))
                    ) {
                        // prevent Extension rule from executing on Videojs item
                        const ext = viewer.parseExtensionItem(trg.IMGS_ext_data);
                        if (ext) {
                            d.m = ext;
                            d.noloop = true;
                        }
                    }
                    if (d.params.url) d.params.url = d.params.url.join("");
                }
                if (d.m && !Array.isArray(d.m) && typeof d.m === "object")
                    if (d.m[""]) {
                        if (typeof d.m.idx === "number") d.idx = d.m.idx + 1;
                        d.m = d.m[""];
                    } else if (typeof d.m.loop === "string") {
                        d.loop = true;
                        d.m = d.m.loop;
                    }
                if (Array.isArray(d.m))
                    if (d.m.length) {
                        if (Array.isArray(d.m[0])) {
                            d.m.forEach(function (el) {
                                if (Array.isArray(el[0]) && el[0].length === 1) el[0] = el[0][0];
                            });
                            if (d.m.length > 1) {
                                trg.IMGS_album = d.params.url;
                                if (viewer.cache.hasAlbum(d.params.url)) {
                                    d.m = viewer.cache.getAlbum(d.params.url);
                                    d.m = d.m[d.m[0]];
                                } else {
                                    d.idx = Math.max(1, Math.min(d.idx, d.m.length)) || 1;
                                    d.m.unshift(d.idx);
                                    viewer.cache.setAlbum(d.params.url, d.m);
                                    d.m = d.m[d.idx];
                                    d.idx += "";
                                }
                            } else d.m = d.m[0];
                        }
                        if (cfg.hz.capText && d.m[0]) {
                            if (d.m[1]) viewer.prepareCaption(trg, d.m[1]);
                            else if (/* cfg.hz.capLinkText && */ trg.IMGS_caption)
                                d.m[1] = trg.IMGS_caption;
                        } else if (d.m[0] && d.m[1]) {
                            viewer.prepareCaption(trg, d.m[1]);
                        }
                        if (d.m[3]) {
                            trg.IMGS_filename = d.m[3];
                        }
                        d.m = d.m[0];
                    } else d.m = null;
                else if (typeof d.m !== "object" && typeof d.m !== "string") d.m = false;
                if (d.m) {
                    if (
                        !d.noloop &&
                        !trg.IMGS_album &&
                        typeof d.m === "string" &&
                        (d.loop ||
                            (rule.loop && rule.loop & (d.params.rule.loop_param === "img" ? 2 : 1)))
                    ) {
                        d.m = viewer.find({ href: d.m, IMGS_TRG: trg });
                        if (d.m === null || d.m === 1) return d.m;
                        else if (d.m === false) {
                            if (!d.return_url) viewer.show("R_res");
                            return d.m;
                        }
                    }
                    if (d.return_url) return d.m;
                    if (trg === viewer.TRG)
                        if (trg.IMGS_album) viewer.album(d.idx || "1");
                        else viewer.set(d.m);
                    else {
                        if (cfg.hz.preload > 1 || viewer.preloading) viewer._preload(d.m);
                        trg.IMGS_c_resolved = d.m;
                    }
                } else if (d.return_url) {
                    if (viewer.TRG) delete viewer.TRG.IMGS_c_resolved;
                    return d.m;
                } else if (trg === viewer.TRG) {
                    if (trg.IMGS_fallback_zoom) {
                        viewer.set(trg.IMGS_fallback_zoom);
                        delete trg.IMGS_fallback_zoom;
                        return;
                    }
                    if (d.m === false) {
                        viewer.m_over({ relatedTarget: trg });
                        trg.IMGS_c = true;
                        delete trg.IMGS_c_resolved;
                    } else viewer.show("R_res");
                }
            } else if (d.cmd === "ignore_element") {
                let url = viewer.find(
                    viewer.TRG || viewer.contextEvent?.target,
                    viewer.contextEvent?.clientX,
                    viewer.contextEvent?.clientY,
                    true
                );
                if (!url) {
                    window.alert(_("CANNOT_FIND_URL"));
                    return;
                }
                url = window.prompt(_("ADD_TO_IGNORE_LIST"), `!:${url}`);
                const grant = /(!{1,2}):(.+)/.exec(url);
                if (!grant) return;

                Port.send({
                    cmd: "ignore_url",
                    grantString: url
                });

                cfg.grantUrls ||= [];
                cfg.grantUrls.push({ op: grant[1], url: grant[2] });
                const targetToReset = viewer.contextEvent?.target || viewer.TRG;
                if (targetToReset) viewer.resetNode(targetToReset);
            } else if (d.cmd === "reinit") {
                viewer.reset();
                viewer.resetAllNodes();
                viewer.resetExtension();
                viewer.cache.clear();
                viewer.init(null, true);
                window.addEventListener("mousemove", viewer.onInitMouseMove, true);
            } else if (d.cmd === "hello") {
                viewer.init(null, true);
                viewer.init(d);
            } else if (d.cmd === "disable") {
                if (viewer.state !== -1) {
                    viewer.reset();
                    viewer.setState(-1, true);
                }
            } else if (d.cmd === "enable") {
                if (viewer.state === -1) {
                    viewer.setState(0, true);
                }
            } else if (d.cmd === "download") {
                download(d);
            } else if (d.cmd === "download_done") {
                viewer.showMsg(_("DOWNLOAD_DONE"));
            } else if (d.cmd === "download_failed") {
                viewer.showMsg(_("DOWNLOAD_FAILED"));
            } else if (d.cmd === "new_frame") {
                chrome.runtime.sendMessage({
                    cmd: "to_frame",
                    frameId: d.frameId,
                    state: viewer.state,
                    fullZm: viewer.fullZm
                });
            } else if (d.cmd === "from_frame") {
                viewer.onIframeMessage?.(d);
            } else if (d.cmd === "to_frame") {
                if (!viewer.iFrame) return;
                if (d.reset) {
                    viewer.reset(undefined, undefined, false);
                    return;
                }
                if (d.state !== undefined) viewer.setState(d.state, true);
                if (d.fullZm) viewer.fzEnable();
                else if (d.fullZm === false) viewer.fzDisable();
            }
        },

        resetExtension: function () {
            if (!viewer.EXTENSION) return;
            viewer.EXTENSION = undefined;
            for (const k of Object.keys(viewer)) {
                if (k.endsWith("_original") && typeof viewer[k] === "function") {
                    const originalKey = k.slice(0, -9);
                    if (typeof viewer[originalKey] === "function") {
                        viewer[originalKey] = viewer[k];
                        delete viewer[k];
                    }
                }
            }
        },

        init: function (e, deinit) {
            if (deinit) {
                viewer.reset();
                timers.clearAll();
                viewer.setState(0, true);
                if (viewer.ROOT) {
                    doc.documentElement.removeChild(viewer.ROOT);
                    viewer.ROOT =
                        viewer.BOX =
                        viewer.DIV =
                        viewer.LDR =
                        viewer.HVR =
                        viewer.CNT =
                        viewer.VID =
                        viewer.VIDEOJS =
                        viewer.IMG =
                        viewer.CAP =
                        viewer.TRG =
                        viewer.CUR =
                        viewer.PREVIEW =
                        viewer.POSTVIEW =
                            null;
                }
                viewer.lastScrollTRG = null;
            } else {
                if (viewer.iFrame === undefined) {
                    viewer.iFrame = !!e.isIframe;
                    win.addEventListener("keydown", viewer.key_action, { capture: !viewer.iFrame });
                    win.addEventListener("keyup", viewer.key_action, { capture: !viewer.iFrame });
                }

                if (e !== undefined) {
                    if (!e) {
                        viewer.initOnMouseMoveEnd();
                        return;
                    }
                    setCfg(e.prefs);
                    if (cfg && !isDisabled() && cfg.hz.actTrigger === "0") setCfg(null);
                    if (e.disabled) {
                        viewer.setState(-1, true);
                    }
                    viewer.freeze = !isDisabled();
                    if (!cfg) {
                        viewer.initOnMouseMoveEnd();
                        return;
                    }
                    cfg._freezeTriggerEventKey = cfg.hz.actTrigger.toLowerCase() + "Key";
                    viewer.convertSieveRegexes();
                    viewer.loadKeymap();
                    var pageLoaded = function () {
                        doc.removeEventListener("DOMContentLoaded", pageLoaded);
                        if (doc.body) doc.body.IMGS_c = true;
                        if (cfg.hz.preload === 3) viewer.preload();
                        viewer.create();
                    };
                    if (doc.readyState === "loading")
                        doc.addEventListener("DOMContentLoaded", pageLoaded);
                    else pageLoaded();
                } else if (!cfg?.sieve) {
                    viewer.initOnMouseMoveEnd();
                    return;
                }
                viewportDimensions();
                Port.listen(viewer.onMessage);
            }
            e = (deinit ? "remove" : "add") + "EventListener";
            doc[e]("wheel", viewer.onPageScroll, { capture: true, passive: true });
            if (!viewer.iFrame) {
                doc.documentElement[e]("mouseleave", viewer.m_leave, false);
                doc[e]("mouseleave", viewer.m_leave, false);
            }
            doc[e]("visibilitychange", viewer.onVisibilityChange, true);
            win[e]("blur", viewer.onBlur, true);
            win[e]("contextmenu", onContextMenu, true);
            win[e]("mouseover", viewer.m_over, true);
            win[e]("mousedown", onMouseDown, true);
            win[e]("mouseup", releaseFreeze, true);
            win[e]("dragend", releaseFreeze, true);
            if (!viewer.iFrame) win[e]("resize", viewer.onWinResize);
            viewer.initOnMouseMoveEnd(!!viewer.capturedMoveEvent);
            if (!win.MutationObserver) {
                viewer.attrObserver = null;
                return;
            }
            viewer.onAttrChange = null;
            if (viewer.mutObserver) {
                viewer.mutObserver.disconnect();
                viewer.mutObserver = null;
            }
            if (deinit) return;

            viewer.mutObserver = new win.MutationObserver(function (muts) {
                var i = muts.length;
                while (i--) {
                    var m = muts[i];
                    var trg = m.target;
                    var attr = m.attributeName;
                    notTRG: if (trg !== viewer.TRG) {
                        if (viewer.TRG)
                            if (trg.contains(viewer.TRG) || viewer.TRG.contains(trg)) break notTRG;
                        viewer.attrObserver(trg, attr === "style", m.oldValue);
                        continue;
                    }
                    if (attr === "title" || attr === "alt") {
                        if (trg[attr] === "") continue;
                    } else if (attr === "style") {
                        var bgImg = trg.style.backgroundImage;
                        if (!bgImg) continue;
                        if (!shouldResetForStyleChange(m.oldValue, bgImg)) continue;
                    }
                    viewer.nodeToReset = trg;
                }
            });
            viewer.mutObserverConf = {
                attributes: true,
                attributeOldValue: true,
                attributeFilter: ["href", "src", "style", "alt", "title"]
            };
        },

        capturedMoveEvent: null,
        onInitMouseMove: function (e) {
            if (viewer.state < 0) return;
            if (viewer.capturedMoveEvent) {
                viewer.capturedMoveEvent = e;
                return;
            }
            viewer.capturedMoveEvent = e;
            Port.listen(viewer.onMessage);
            Port.send({ cmd: "hello" }, viewer.onMessage);
        },

        initOnMouseMoveEnd: function (triggerMouseover) {
            window.removeEventListener("mousemove", viewer.onInitMouseMove, true);
            if (cfg && triggerMouseover && (!viewer.x || viewer.state !== null))
                viewer.m_over(viewer.capturedMoveEvent);
            delete viewer.capturedMoveEvent;
        }
    };

    const seekMediaBy = (seconds, e) => seekMediaByHelper(viewer.PLAYER, seconds, e);
    const changeMediaVolume = (delta) => changeMediaVolumeHelper(viewer.PLAYER, delta);
    const changeMediaSpeed = (delta) => changeMediaSpeedHelper(viewer.PLAYER, delta);
    const stepMediaFrame = (direction) =>
        stepMediaFrameHelper(viewer.PLAYER, viewer.PLAYER?._isAudio, direction);

    ({ flip, rotate, copyImg, copyUrls, openTab, download } = createMediaActionHelpers(
        viewer,
        win,
        doc,
        { _, cache: mediaCache, timers }
    ));
    const domShell = createDomShell(viewer, win, doc, {
        _,
        timers,
        rotate,
        copyImg,
        copyUrls,
        openTab,
        download
    });
    const { injectCss, injectJs, transitionOnce } = domShell;
    const events = createEventController(viewer, win, doc, {
        cache: mediaCache,
        timers,
        isDisabled,
        enableUntilPageReload,
        rotate,
        getElementsFromPoint,
        checkIMG
    });
    const { releaseFreeze, onMouseDown, onContextMenu, viewportDimensions, resetWheelState } =
        events;

    setResizeMode = createSetResizeMode(viewer, { transitionOnce });
    shortcutActions = createShortcutActions(viewer, win, {
        cache: mediaCache,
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
    });

    Object.assign(
        viewer,
        domShell,
        events.methods,
        createCaptionMethods(viewer, win, doc, { cache: mediaCache, timers }),
        createMediaLoader(viewer, win, doc, {
            cache: mediaCache,
            timers,
            rotate,
            resetWheelState,
            getTopWinSize: events.getTopWinSize
        }),
        createCursorMethods(viewer, win, doc, {
            isDisabled,
            getElementFromPoint,
            getWinSize: events.getWinSize
        }),
        createHoverMarkMethods(viewer, win, { timers }),
        createPreloadMethods(viewer, doc, { timers }),
        createIframeBridge(viewer, { cache: mediaCache, onMouseDown, onContextMenu }),
        createGalleryMethods(viewer, { cache: mediaCache, timers }),
        createVideoMethods(viewer, { injectCss, injectJs }),
        createFullzoomMethods(viewer, win, doc, {
            cache: mediaCache,
            transitionOnce,
            getMdownstart: events.getMdownstart,
            setMdownstart: events.setMdownstart,
            viewportDimensions,
            getWinSize: events.getWinSize
        }),
        createResolverMethods(viewer, win, doc, {
            cache: mediaCache,
            timers,
            isDisabled,
            isUrlIgnored,
            getElementsFromPoint,
            getTopWinSize: events.getTopWinSize
        }),
        createShortcutMethods(viewer, win, {
            isDisabled,
            enableUntilPageReload,
            shortcutActions
        })
    );

    window.addEventListener("mousemove", viewer.onInitMouseMove, true);
})(window, document);
