"use strict";
import { Port, cfg, setCfg, getMainWorldVar } from "../common/app.mjs";
import { Grants } from "../common/grants.mjs";
import {
    rgxIsSVG,
    shouldResetForStyleChange,
    serializeEvent,
    pdsp,
    checkBG,
    checkIMG as checkIMGHelper,
    getElementsFromPoint as getElementsFromPointHelper
} from "./utils.mjs";
import {
    isVideoUrl,
    normalizeVideoSourceEntry,
    buildVideoSources,
    seekMediaBy as seekMediaByHelper,
    changeMediaVolume as changeMediaVolumeHelper,
    changeMediaSpeed as changeMediaSpeedHelper,
    stepMediaFrame as stepMediaFrameHelper,
    createVideoMethods
} from "./video.mjs";
import { imageSendTo as imageSendToHelper, createMediaActionHelpers } from "./media-actions.mjs";
import { createCaptionMethods } from "./caption.mjs";
import { createGalleryMethods } from "./gallery.mjs";
import { createFullzoomMethods, createSetResizeMode, computeFullZoomBox } from "./fullzoom.mjs";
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

    function savePointerPos(e) {
        viewer.x = e.clientX;
        viewer.y = e.clientY;

        if (e.screenX !== undefined && e.screenY !== undefined) {
            viewer.x0 = e.screenX - e.clientX;
            viewer.y0 = e.screenY - e.clientY;
        }
    }

    // Smooth scroll support (trackpad / smooth-scroll mouse)
    let wheelRAF = null;
    let wheelDeltaAccum = 0;
    let albumDeltaAccum = 0;
    let wheelLastXY;
    let albumDeltaTimer;
    let lastZoomScrollTime = 0;
    function applyAccumulatedZoom() {
        wheelRAF = null;
        const delta = wheelDeltaAccum;
        wheelDeltaAccum = 0;
        if (delta === 0 || !viewer.fullZm) return;
        viewer.resize(delta, wheelLastXY);
    }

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

    var mdownstart, winW, winH, topWinW, topWinH;
    // var rgxIsSVG = /\.svgz?$|^data:image\/svg/i;
    var viewportDimensions = function (targetDoc) {
        var d = targetDoc || doc;
        d = (d.compatMode === "BackCompat" && d.body) || d.documentElement;
        var w = d.clientWidth;
        var h = d.clientHeight;
        if (targetDoc) return { width: w, height: h };
        if (w === winW && h === winH) return;
        winW = w;
        winH = h;
        topWinW = w;
        topWinH = h;
    };

    var releaseFreeze = function (e) {
        if (typeof viewer.freeze === "number") {
            viewer.freeze = !isDisabled();
            return;
        }
        if (e.type === "mouseup") {
            const target = e.composedPath?.()[0];
            if ([1, 3, 4].includes(e.button)) {
                if (e.button === 1 && viewer.TBAR?.contains(target)) {
                    // middle click on the toolbar
                    viewer.tbarClick(e);
                } else {
                    viewer.key_action(e);
                }
                return;
            }
            if (target !== viewer.ROOT || viewer.fullZm || e.button !== 0) return;
            if (e.ctrlKey || e.shiftKey || e.altKey) return;
            if (viewer.md_x !== e.clientX || viewer.md_y !== e.clientY) return;
            viewer.reset(true);
            return;
        }
        if (viewer.keyup_freeze_on) viewer.keyup_freeze();
    };

    var onMouseDown = function (e) {
        if (!cfg || !e.isTrusted || viewer.state < 0) return;
        const root = doc.compatMode && doc.compatMode[0] === "B" ? doc.body : doc.documentElement;
        if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return;
        const target = e.composedPath?.()[0];

        const isRightButton = e.button === 2;
        let shouldFreeze = isRightButton && viewer.freeze && viewer.SRC !== undefined && !isDisabled();

        if (viewer.fireHide && viewer.state < 3 && !shouldFreeze) {
            viewer.m_over({ relatedTarget: viewer.TRG });
            if (!viewer.freeze || viewer.lastScrollTRG) viewer.freeze = 1;
            return;
        }
        if (e.button === 0) {
            if (viewer.isVideo() && target?.closest?.(".vjs-control-bar")) return;

            if (viewer.fullZm) {
                if (e.fromIframe) return;
                if (e.ctrlKey || viewer.CAP?.contains(target) || viewer.fullZm === 2) {
                    mdownstart = true;
                    pdsp(e);
                    viewer.fullZm = 3;
                    viewer.setCursor("grabbing");
                    viewer.DIV.classList.add("dragging");
                    if (viewer.CUR) viewer.CUR.classList.remove("show");
                    win.addEventListener("mouseup", viewer.fzDragEnd, true);
                }
                return;
            }
            if (target === viewer.CNT) {
                viewer.md_x = e.clientX;
                viewer.md_y = e.clientY;
                return;
            }
            if (viewer.fireHide)
                viewer.m_over({ relatedTarget: viewer.TRG, clientX: e.clientX, clientY: e.clientY });
            if (!viewer.freeze || viewer.lastScrollTRG) viewer.freeze = 1;

            if (viewer.iFrame) {
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                    event: serializeEvent(e)
                });
            }

            return;
        }

        // middle button pressed
        if (
            e.button === 1 &&
            (viewer.TBAR?.contains(target) || // on the toolbar
                (viewer.state === 4 && viewer.keymap?.usesKey("M1"))) // visible and the middle button is bound
        ) {
            e.preventDefault();
            return;
        }

        if (!isRightButton) return;
        if (cfg.hz.actTrigger === "m2") {
            if (enableUntilPageReload()) shouldFreeze = isDisabled();
            if (viewer.fireHide && shouldFreeze) {
                viewer.SRC = {
                    m2: viewer.SRC === null ? viewer.TRG.IMGS_c_resolved : viewer.SRC.m2 || viewer.SRC
                };
            }
        } else if (viewer.keyup_freeze_on) {
            viewer.keyup_freeze();
            viewer.freeze = viewer.freeze ? 1 : 0;
        }
        mdownstart = e.timeStamp;
        viewer.md_x = e.clientX;
        viewer.md_y = e.clientY;

        if (target?.href || target?.parentNode?.href) {
            e.preventDefault();
        }

        if (viewer.iFrame) {
            chrome.runtime.sendMessage({
                cmd: "from_frame",
                event: serializeEvent(e)
            });
            return;
        }

        if (viewer.state > 2 && (cfg.hz.fzOnPress === 1 || cfg.hz.fzOnPress === 2) && !viewer.fullZm) {
            viewer.timers.clear("cursor_hide");
            viewer.timers.clear("cursor_wait");
            if (target) {
                const oldCursor = target.style.cursor;
                const oldTarget = target;
                oldTarget.style.cursor = "progress";
                viewer.timers.setTimeout(
                    "cursor_wait",
                    () => {
                        oldTarget.style.cursor = oldCursor;
                    },
                    300
                );
            }
        }
    };

    var onContextMenu = function (e) {
        if (viewer.state < 0) return;

        if (e.button === 2) {
            viewer.contextEvent = e;
        }

        const isCursorMoved =
            Math.abs(viewer.md_x - e.clientX) > 5 || Math.abs(viewer.md_y - e.clientY) > 5;
        if (!mdownstart || e.button !== 2 || isCursorMoved) {
            if (mdownstart) mdownstart = null;

            if (
                e.button === 2 &&
                (!viewer.fireHide || viewer.state > 2) &&
                isCursorMoved &&
                cfg.hz.actTrigger === "m2" &&
                !isDisabled()
            ) {
                pdsp(e);
            }
            return;
        }

        const elapsed = e.timeStamp - mdownstart >= 300;
        mdownstart = null;

        const shouldFullZoom =
            viewer.state > 2 &&
            ((elapsed && cfg.hz.fzOnPress === 2) ||
                (!elapsed && !viewer.fullZm && cfg.hz.fzOnPress === 1));

        if (shouldFullZoom) {
            viewer.runShortcutAction(
                viewer.fullZm || e.shiftKey ? "view.fullZoomOtherMode" : "view.fullZoom"
            );
            pdsp(e);
            return;
        }

        var hasAltSrc = viewer.state < 3 && viewer.SRC && viewer.SRC.m2 !== undefined;

        if (hasAltSrc) {
            if (elapsed) return;
            viewer.load(viewer.SRC.m2);
            viewer.SRC = undefined;
            pdsp(e);
            return;
        }

        if (elapsed && viewer.state > 2 && !viewer.fullZm && cfg.hz.fzOnPress === 1) {
            return;
        }

        if (viewer.DIV.contains(e.target) || e.target === viewer.ROOT) {
            pdsp(e, false);
        } else if (
            e.ctrlKey &&
            !elapsed &&
            !e.shiftKey &&
            !e.altKey &&
            cfg.tls.opzoom &&
            viewer.state < 2
        ) {
            const tags = ["IMG", "VIDEO", "SVG", "CANVAS", "EMBED", "OBJECT", "AREA"];
            const elements = getElementsFromPoint(e.clientX, e.clientY) || [];
            const target =
                elements.find((e) => tags.includes(e?.nodeName?.toUpperCase())) || elements[0];
            if (!target) return;
            const imgSrc =
                checkIMG(target) || checkBG(win.getComputedStyle(target).backgroundImage);

            if (imgSrc) {
                viewer.TRG = viewer.nodeToReset = target;
                viewer.fireHide = true;
                savePointerPos(e);
                viewer.set(Array.isArray(imgSrc) ? imgSrc[0] : imgSrc);
                pdsp(e);
            }
        }
    };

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
        parseExtensionItem(item) {
            if (typeof item?.[1] !== "string") return;
            const m =
                /<imagus-extension type="videojs" url="(.+)">.*<\/imagus-extension>(.*)/i.exec(
                    item[1]
                );
            if (m) return [m[1], m[2], item[2]];
        },

        set: function (src) {
            var i, src_left, src_HD;
            if (!src) return;
            if (viewer.iFrame) {
                i = viewer.TRG;
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                    src: src,
                    thumb: i.IMGS_thumb ? [i.IMGS_thumb, i.IMGS_thumb_ok] : null,
                    album: i.IMGS_album
                        ? { id: i.IMGS_album, list: viewer.cache.getAlbum(i.IMGS_album) }
                        : null,
                    caption: i.IMGS_caption,
                    x: viewer.x,
                    y: viewer.y,
                    x0: viewer.x0,
                    y0: viewer.y0,
                    tbox: viewer.TBOX
                });
                return;
            }
            viewer.timers.clear("onReady");
            viewer.create();
            viewer.DIV.classList.remove("video1", "video2");
            let videoSources = [];
            if (Array.isArray(src)) {
                if (!src.length) {
                    viewer.show("R_load");
                    return;
                }
                src_left = [];
                src_HD = [];
                const leftEntries = [];
                const hdEntries = [];
                for (i = 0; i < src.length; ++i) {
                    const entry = normalizeVideoSourceEntry(src[i]);
                    if (!entry) continue;
                    if (entry.raw[0] === "#") {
                        src_HD.push(viewer.httpPrepend(entry.raw.slice(1)));
                        hdEntries.push(entry);
                    } else {
                        src_left.push(viewer.httpPrepend(entry.raw));
                        leftEntries.push(entry);
                    }
                }
                const orderedEntries = cfg.hz.hiRes
                    ? hdEntries.concat(leftEntries)
                    : leftEntries.concat(hdEntries);
                videoSources = buildVideoSources(orderedEntries, viewer.httpPrepend);
                if (!src_left.length) src_left = src_HD;
                else if (src_HD.length) {
                    viewer.TRG.IMGS_HD = cfg.hz.hiRes;
                    i = cfg.hz.hiRes ? src_left : src_HD;
                    viewer.TRG.IMGS_HD_stack = i.length > 1 ? i : i[0];
                    src_left = cfg.hz.hiRes ? src_HD : src_left;
                }
                viewer.TRG.IMGS_c_resolved = src_left;
                src = src_left[0];
                if (!src) {
                    viewer.show("R_load");
                    return;
                }
            } else {
                const entry = normalizeVideoSourceEntry(src);
                if (entry) {
                    src = entry.raw[0] === "#" ? entry.raw.slice(1) : entry.raw;
                    videoSources = buildVideoSources([entry], viewer.httpPrepend);
                } else if (src[0] === "#") {
                    src = src.slice(1);
                }
            }
            if (src[1] === "/") src = viewer.httpPrepend(src);
            if (typeof src === "string" && src.includes("&amp;")) src = src.replace(/&amp;/g, "&");
            if (rgxIsSVG.test(src)) viewer.TRG.IMGS_SVG = true;
            else delete viewer.TRG.IMGS_SVG;
            if (src === viewer.CNT.src) {
                viewer.checkContentRediness(src);
                return;
            }
            if (isVideoUrl(src)) {
                if (!viewer.VIDEOJS) viewer.show("load");
                viewer.openVideojs(src, videoSources);
                return;
            }
            viewer.PLAYER?.pause();
            viewer.onVideojsReady = null;
            if (viewer.CNT !== viewer.IMG) {
                viewer.CNT = viewer.IMG;
            }
            viewer.PREVIEW.classList.remove("show");
            viewer.CNT.loaded = viewer.TRG.IMGS_SVG || viewer.cache.isFullyLoaded(src);
            if (!viewer.TRG.IMGS_SVG && !viewer.cache.hasLoaded(src) && cfg.hz.preload === 1)
                new Image().src = src;
            if (viewer.CNT.src) {
                viewer.POSTVIEW.style.backgroundImage = `url("${encodeURI(viewer.CNT.src)}")`;
                viewer.POSTVIEW.classList.add("show");
            }
            viewer.CNT.removeAttribute("src");
            if (viewer.TRG.IMGS_SVG && !viewer.cache.getSvgSize(src)) {
                var svg = doc.createElement("img");
                svg.style.cssText = [
                    "position: fixed",
                    "visibility: hidden",
                    "max-width: 500px",
                    ""
                ].join(" !important;");
                svg.onerror = function (e) {
                    viewer.timers.clear("onReady");
                    if (svg?.parentNode) svg.parentNode.removeChild(svg);
                    svg = null;
                    if (viewer.IMG) viewer.content_onerror.call(viewer.IMG, e);
                };
                svg.src = src;
                svg.counter = 0;
                viewer.timers.setInterval(
                    "onReady",
                    function () {
                        if (svg.width || svg.counter++ > 300) {
                            var hasDims = svg.naturalWidth > 0 && svg.naturalHeight > 0;
                            viewer.timers.clear("onReady");
                            if (svg.parentNode) svg.parentNode.removeChild(svg);
                            if (hasDims) {
                                // viewer.cache.setSvgSize(src, [win.screen.width, Math.round(win.screen.width / ratio)]);
                                viewer.cache.setSvgSize(src, [svg.naturalWidth, svg.naturalHeight]);
                                viewer.IMG.src = src;
                                viewer.assign_src();
                            } else viewer.show("R_load");
                            svg = null;
                        }
                    },
                    100
                );
                doc.body.appendChild(svg);
                viewer.show("load");
                return;
            }
            viewer.CNT.src = src;
            viewer.checkContentRediness(src, !src.startsWith("data:image/"));
        },
        checkContentRediness: function (src, showLoader) {
            if (viewer.CNT.naturalWidth || (viewer.TRG.IMGS_SVG && viewer.cache.getSvgSize(src))) {
                viewer.assign_src();
                return;
            }
            if (showLoader) viewer.show("load");
            viewer.timers.setInterval(
                "onReady",
                viewer.content_onready,
                viewer.CNT === viewer.IMG ? 100 : 300
            );
        },

        content_onready: function () {
            if (!viewer.CNT || !viewer.fireHide) {
                viewer.timers.clear("onReady");
                if (!viewer.fireHide) viewer.reset();
                return;
            }
            if (viewer.CNT === viewer.VIDEOJS) {
                viewer.setPlayerNaturalSize(
                    viewer.PLAYER.videoWidth() || 640,
                    viewer.PLAYER.videoHeight() || 480
                );
                viewer.DIV.classList.add(
                    viewer.PLAYER.tech_?.src().startsWith("blob:") ? "video2" : "video1"
                );
            } else if (!viewer.IMG.naturalWidth) return;
            viewer.timers.clear("onReady");
            viewer.POSTVIEW.classList.remove("show");
            // an album step can switch between an image and a video, which turn differently
            rotate(0);
            viewer.assign_src();
        },

        content_onerror: function (e) {
            viewer.timers.clear("onReady");
            if (!viewer.TRG || (this !== viewer.CNT && this !== viewer.PLAYER)) return;
            viewer.POSTVIEW.classList.remove("show");
            var src_left;
            var t = viewer.TRG;
            var src_res_arr = t.IMGS_c_resolved;
            var src = typeof this.src === "function" ? this.src() : this.src;
            if (!src) return;
            if (typeof this.removeAttribute === "function") this.removeAttribute("src");
            do src_left = Array.isArray(src_res_arr) ? src_res_arr.shift() : null;
            while (src_left === src);
            if (!src_res_arr || !src_res_arr.length)
                if (src_left) t.IMGS_c_resolved = src_left;
                else delete t.IMGS_c_resolved;
            if (src_left && !src_left.URL) viewer.set(src_left);
            else if (t.IMGS_HD_stack) {
                src_left = t.IMGS_HD_stack;
                delete t.IMGS_HD_stack;
                delete t.IMGS_HD;
                viewer.set(src_left);
            } else if (t.IMGS_fallback_zoom) {
                viewer.set(t.IMGS_fallback_zoom);
                delete t.IMGS_fallback_zoom;
            } else {
                viewer.hideCaption();
                delete t.IMGS_c_resolved;
                if (this !== viewer.PLAYER) {
                    viewer.show("R_load");
                }
            }
            console.info(`${cfg.app?.name}: Load error > ${src}`, e);
        },

        content_onload: function (e) {
            this.loaded = true;
            if (viewer.TRG) delete viewer.TRG.IMGS_c_resolved;
            if (viewer.cache.hasLoaded(this.src) && !(viewer.TRG || e).IMGS_SVG)
                viewer.cache.markLoaded(this.src);
            viewer.PREVIEW.classList.remove("show");
            viewer.POSTVIEW.classList.remove("show");
        },

        history: function (manual) {
            var url, i, n;
            if (!viewer.CNT || !viewer.TRG || chrome?.extension?.inIncognitoContext) return;
            if (manual) {
                cfg.hz.history = !cfg.hz.history;
                return;
            }
            manual = manual !== undefined;
            if (!manual && viewer.TRG.IMGS_nohistory) return;
            if (viewer.TRG.IMGS_album) {
                url = viewer.cache.getAlbum(viewer.TRG.IMGS_album);
                if (url) {
                    if (!manual && (url.in_history || (url.length > 4 && url[0] === 1))) return;
                    url.in_history = !url.in_history;
                }
            }
            n = viewer.TRG;
            i = 0;
            do {
                if (n.localName !== "a") continue;
                url = n.href;
                if (url && url.baseVal) url = url.baseVal;
                break;
            } while (++i < 5 && (n = n.parentNode) && n.nodeType === 1);
            if (url) Port.send({ cmd: "history", url: url, manual: manual });
        },

        isEnlargeable: function (img, oImg, isOverflow) {
            if (!img) return true;
            if (viewer.CNT && viewer.CNT !== viewer.IMG) return true;
            if (!oImg) oImg = img;
            var w = img.clientWidth;
            var h = img.clientHeight;
            var ow = oImg.naturalWidth;
            var oh = oImg.naturalHeight;
            if ((ow <= 64 && oh <= 64 && !isOverflow) || ow <= 1 || oh <= 1) return false;
            if (isOverflow) {
                w = img.getBoundingClientRect();
                ow = oImg.getBoundingClientRect();
                if (
                    ow.right - 10 > w.right ||
                    ow.bottom - 10 > w.bottom ||
                    ow.left + 10 < w.left ||
                    ow.top + 10 < w.top
                )
                    return true;
                return false;
            }
            if (img === oImg) {
                if (
                    ow < 600 &&
                    oh < 600 &&
                    Math.abs(ow / 2 - (img.width || w)) < 8 &&
                    Math.abs(oh / 2 - (img.height || h)) < 8
                )
                    return false;
            } else if (/^[^?#]+\.(?:gif|apng)(?:$|[?#])/.test(oImg.src)) return true;
            if ((w >= ow || h >= oh) && Math.abs(ow / oh - w / h) <= 0.2) return false;
            return (
                (w < topWinW * 0.9 && 100 - (w * 100) / ow >= cfg.hz.zoomresized) ||
                (h < topWinH * 0.9 && 100 - (h * 100) / oh >= cfg.hz.zoomresized)
            );
        },

        not_enlargeable: function () {
            viewer.resetNode(viewer.TRG);
            viewer.TRG.IMGS_c = true;
            viewer.reset();
            if (!cfg.hz.markOnHovered) return;
            if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                viewer.lastTRGStyle.cursor = viewer.TRG.style.cursor;
                viewer.TRG.style.cursor = "not-allowed";
                return;
            }
            if (viewer.lastTRGStyle.outline === null) viewer.lastTRGStyle.outline = viewer.TRG.style.outline;
            viewer.lastScrollTRG = viewer.TRG;
            viewer.TRG.style.outline = "1px solid purple";
        },

        assign_src: function () {
            if (!viewer.TRG || viewer.switchToHiResInFZ()) return;
            if (!viewer.TRG.IMGS_SVG) {
                if (
                    viewer.TRG !== viewer.HLP &&
                    viewer.TRG.IMGS_thumb &&
                    !viewer.isEnlargeable(viewer.TRG, viewer.IMG)
                ) {
                    if (viewer.TRG.IMGS_HD_stack && !viewer.TRG.IMGS_HD) {
                        viewer.show("load");
                        viewer.hiResToggle();
                        return;
                    }
                    if (!viewer.TRG.IMGS_fallback_zoom) {
                        viewer.not_enlargeable();
                        return;
                    }
                    viewer.TRG.IMGS_thumb = false;
                }
                if (viewer.CNT === viewer.IMG && !viewer.IMG.loaded && viewer.TRG.IMGS_thumb !== false) {
                    var inner_thumb, w, h;
                    if (viewer.TRG.IMGS_album) {
                        const album = viewer.cache.getAlbum(viewer.TRG.IMGS_album) || [];
                        const thumb = album[album[0]]?.[2];
                        if (thumb && thumb !== viewer.IMG.src) {
                            viewer.TRG.IMGS_thumb = thumb;
                            viewer.TRG.IMGS_thumb_ok = true;
                        } else {
                            delete viewer.TRG.IMGS_thumb;
                            delete viewer.TRG.IMGS_thumb_ok;
                            viewer.PREVIEW.classList.remove("show");
                        }
                    } else if (typeof viewer.TRG.IMGS_thumb !== "string") {
                        viewer.TRG.IMGS_thumb = viewer.TRG?.src || viewer.TRG?.IMGS_MEDIA?.src || null;
                        if (!viewer.TRG.IMGS_thumb && viewer.TRG.childElementCount) {
                            inner_thumb = viewer.TRG.querySelector("img[src]");
                            if (inner_thumb) viewer.TRG.IMGS_thumb = inner_thumb.src;
                        }
                    }
                    if (viewer.TRG.IMGS_thumb === viewer.IMG.src) {
                        delete viewer.TRG.IMGS_thumb;
                        delete viewer.TRG.IMGS_thumb_ok;
                    } else if (viewer.TRG.IMGS_thumb) {
                        w = true;
                        if (!viewer.TRG.IMGS_thumb_ok) {
                            const thumb = inner_thumb || viewer.TRG;
                            w = thumb.naturalWidth || thumb.clientWidth;
                            h = thumb.naturalHeight || thumb.clientHeight;
                            viewer.TRG.IMGS_thumb_ok =
                                Math.abs(viewer.IMG.naturalWidth / viewer.IMG.naturalHeight - w / h) <=
                                0.2;
                            w =
                                (w < 1024 || h < 1024) &&
                                w < viewer.IMG.naturalWidth &&
                                h < viewer.IMG.naturalHeight;
                        }
                        if (w && viewer.TRG.IMGS_thumb_ok) {
                            viewer.PREVIEW.style.backgroundImage = `url("${encodeURI(viewer.TRG.IMGS_thumb)}")`;
                            viewer.PREVIEW.classList.add("show");
                        }
                        delete viewer.TRG.IMGS_thumb;
                        delete viewer.TRG.IMGS_thumb_ok;
                    }
                }
            }
            delete viewer.TRG.IMGS_c_resolved;
            viewer.TRG.IMGS_c = viewer.CNT === viewer.VIDEOJS ? viewer.VIDEOJS.IMGS_src : viewer.CNT.src;
            if (!viewer.TRG.IMGS_SVG) viewer.cache.markSeen(viewer.IMG.src);
            viewer.show(true);
            viewer.HD_cursor(viewer.TRG.IMGS_HD !== false);
            if (cfg.hz.history) viewer.history();
            if (!viewer.fullZm && viewer.anim.maxDelay && viewer.TRG.IMGS_album)
                viewer.timers.setTimeout(
                    "no_anim_in_album",
                    function () {
                        viewer.DIV.style.transition = viewer.anim.css;
                    },
                    100
                );
        },

        hide: function (e) {
            viewer.HD_cursor(true);
            viewer.fireHide = false;
            if (viewer.iFrame) {
                chrome.runtime.sendMessage({ cmd: "from_frame", hide: true });
                return;
            } else win.removeEventListener("mousemove", viewer.m_move, true);
            if (viewer.state < 3 || viewer.LDR_msg || viewer.state === null) {
                if (viewer.state >= 2) viewer.reset();
                return;
            }
            if (viewer.fullZm) {
                if (!cfg.hz.waitHide) viewer.hideTime = Date.now();
                viewer.reset();
                return;
            }
            viewer.setState(2);
            viewer.LDR.classList.remove("show");
            viewer.CUR.classList.remove("show");
            viewer.DIV.classList.remove("show");
            viewer.timers.setTimeout("anim_end", viewer.reset, viewer.anim.maxDelay, null, e.relatedTarget);
        },

        reset: function (preventImmediateHover, target, buble = true) {
            if (!viewer.DIV) return;
            if (viewer.iFrame && buble) chrome.runtime.sendMessage({ cmd: "from_frame", reset: true });
            if (viewer.state > 0) win.removeEventListener("mousemove", viewer.m_move, true);
            viewer.node = null;
            viewer.LDR_msg = null;
            win.removeEventListener("wheel", viewer.onWheel, true);
            if (doc.fullscreenElement) doc.exitFullscreen();

            if (wheelRAF) {
                cancelAnimationFrame(wheelRAF);
                wheelRAF = null;
            }
            wheelDeltaAccum = 0;
            albumDeltaAccum = 0;
            clearTimeout(albumDeltaTimer);

            viewer.LDR.classList.remove("show");
            viewer.CUR.classList.remove("show");
            viewer.DIV.classList.remove("show");
            viewer.DIV.classList.remove("video1", "video2", "album");
            if (viewer.CNT === viewer.IMG) viewer.CNT.removeAttribute("src");
            viewer.TBAR.style.display = "";
            viewer.PLAYER?.pause();
            viewer.PLAYER?.poster("");
            if (viewer.PLAYER) {
                viewer.PLAYER._qualitySwitch = null;
                viewer.PLAYER._manualSources = [];
            }
            viewer.manualQualityBtn?.setSources([], null);
            if (viewer.VIDEOJS) viewer.VIDEOJS.IMGS_src = undefined;
            if (viewer.anim.left || viewer.anim.top) viewer.DIV.style.left = viewer.DIV.style.top = "auto";
            viewer.hideCaption({ resetBadge: true, resetTime: true });
            for (const picture of [viewer.IMG, viewer.VID]) {
                if (!picture.scale) continue;
                delete picture.scale;
                picture.style.transform = "";
            }
            if (viewer.VIDEOJS) viewer.VIDEOJS.dataset.rotate = "";
            viewer.CNT.filename = viewer.VID.filename = viewer.IMG.filename = undefined;

            viewer.DIV.curdeg = 0;
            viewer.DIV.style.transform = "";
            viewer.DIV.dataset.rotate = "";
            viewer.DIV.classList.remove("fz", "fz1", "fz2", "dragging");
            doc.documentElement.classList.remove("imagus-fz");
            viewer.fzDefaultSuspended = false;
            viewer.pauseIsDown = 0;
            win.removeEventListener("keyup", viewer.keyup_pause, true);
            viewer.HD_cursor(true);
            if (viewer.fullZm) {
                viewer.fullZm = false;
                viewer.hideTime = null;
                win.removeEventListener("click", viewer.fzClickAct, true);
                win.removeEventListener("mouseup", viewer.fzDragEnd, true);
                doc.addEventListener("wheel", viewer.onPageScroll, { capture: true, passive: true });
                doc.documentElement.addEventListener("mouseleave", viewer.m_leave);
            }
            if (preventImmediateHover) {
                viewer.lastScrollTRG = viewer.TRG;
                viewer.onPageScroll();
            }
            viewer.showHVR(false, target);
            viewer.setCursor();
            viewer.gallery(0);
            viewer.setState(1);

            if (!viewer.iFrame) {
                chrome.runtime.sendMessage({ cmd: "to_frame", reset: true });
            }
        },

        onVisibilityChange: function (e) {
            if (doc.hidden) {
                viewer.setCursorHint(false);
                if (!viewer.fullZm && viewer.fireHide) viewer.m_over({ relatedTarget: viewer.TRG });
            } else if (!viewer.fullZm) {
                releaseFreeze(e);
            }
        },
        // A lone modifier bound as a shortcut (the chord "shift", say) runs when it's tapped:
        // pressed and released with no other key, click, or wheel input in between.  That keeps it
        // working as a modifier for every other shortcut, click, and wheel action.  The activation
        // trigger can't be tapped this way, since holding it already means something.  In an
        // iframe, the tap is tracked in the frame (where its clicks and wheel input happen), and
        // only a completed tap's release is forwarded to the top frame, which runs the action.
        onPageScroll: function (e) {
            if (e) {
                if (viewer.fullZm) return;
                if (!e.target.IMGS_ && e.target !== viewer.ROOT) {
                    if (viewer.lastScrollTRG && viewer.lastScrollTRG !== e.target) {
                        viewer.lastScrollTRG = false;
                    } else if (viewer.lastScrollTRG !== false) {
                        viewer.lastScrollTRG = e.target;
                    }
                }
            }
            if (viewer.freeze || viewer.keyup_freeze_on) return;
            if (e) {
                if (viewer.fireHide) viewer.m_over({ relatedTarget: viewer.TRG });
                savePointerPos(e);
            }
            viewer.freeze = true;
            win.addEventListener("mousemove", viewer.mover, true);
        },

        mover: function (e) {
            if (viewer.x === e.clientX && viewer.y === e.clientY) return;
            win.removeEventListener("mousemove", viewer.mover, true);
            if (viewer.keyup_freeze_on) {
                viewer.lastScrollTRG = null;
                return;
            }
            if (viewer.freeze === true) viewer.freeze = !isDisabled();
            if (viewer.lastScrollTRG !== e.target) {
                viewer.hideTime -= 1e3;
                viewer.m_over(e);
            }
            viewer.lastScrollTRG = null;
        },

        /**
         * returns:
         *   0 - should not scroll
         *   1 - should scroll album
         *   2 - should scroll video
         */
        shouldScroll: function (e, target) {
            const gap = 100;
            let x = e?.clientX ?? viewer.x;
            let y = e?.clientY ?? viewer.y;
            target ||= e?.target;
            const isScroll =
                viewer.TRG &&
                cfg.hz.pileWheel &&
                !e?.altKey &&
                (!viewer.fullZm ||
                    e?.shiftKey ||
                    x < gap ||
                    y < gap ||
                    win.innerWidth - x < gap ||
                    win.innerHeight - y < gap ||
                    (target && !viewer.DIV.contains(target)));
            if (
                viewer.isVideo() &&
                (e?.ctrlKey ||
                    (!viewer.TRG?.IMGS_album && !cfg.hz.scrollVideoWithCtrl && isScroll) ||
                    (target?.closest?.(".vjs-progress-control, .vjs-volume-panel") &&
                        !e?.shiftKey &&
                        !e?.altKey))
            ) {
                return 2;
            }

            if (viewer.TRG?.IMGS_album && isScroll) return 1;

            return 0;
        },

        isVideo: function () {
            return viewer.CNT === viewer.VID || viewer.CNT === viewer.VIDEOJS;
        },

        isFullscreenVideo: function () {
            return (
                viewer.isVideo() &&
                !!(
                    win.fullScreen ||
                    doc.fullscreenElement ||
                    (topWinW === win.screen.width && topWinH === win.screen.height)
                )
            );
        },

        // The flags that `when` expressions in common/keybindings.js test.
        onWheel: function (e) {
            viewer.lastEvent = e;
            if (e.clientX >= winW || e.clientY >= winH || viewer.state < 0) return;
            const target =
                viewer.ROOT.shadowRoot.elementsFromPoint?.(e.clientX, e.clientY)?.[0] ||
                doc.elementsFromPoint(e.clientX, e.clientY)?.[0];
            // const target = getElementsFromPoint(e.clientX, e.clientY)?.[0];
            if (!target) return;

            if (
                viewer.DIV.contains(target) &&
                target.closest(".imagus-sidebar, .vjs-control-bar") &&
                !target.closest(".vjs-progress-control, .vjs-volume-panel")
            ) {
                return;
            }

            var d = cfg.hz.scrollDelay;
            if (viewer.state > 2 && d >= 20)
                if (e.timeStamp - (viewer.lastScrollTime || 0) < d) d = null;
                else viewer.lastScrollTime = e.timeStamp;

            const scroll = viewer.shouldScroll(e, target);
            if (scroll === 2) {
                pdsp(e);
                if (e.timeStamp - lastZoomScrollTime < 500) {
                    return;
                }
                let wheelDown = cfg.hz.invertWheel ? e.deltaY < 0 : e.deltaY > 0;
                if (target.closest(".vjs-volume-panel")) {
                    if (cfg.hz.mediaVolOrient === "vertical" && !cfg.hz.invertWheel)
                        wheelDown = !wheelDown;
                    viewer.runShortcutAction(wheelDown ? "media.volumeUp" : "media.volumeDown");
                } else if (viewer.state === 4) {
                    viewer.runShortcutAction(wheelDown ? "media.forward" : "media.back");
                }
                return;
            } else if (viewer.galleryState === 2 && viewer.GLR.contains(target) && e.ctrlKey) {
                pdsp(e);
                cfg.hz.galleryGridSize = Math.round(
                    cfg.hz.galleryGridSize * (e.deltaY < 0 ? 1.25 : 1 / 1.25)
                );
                Port.send({
                    cmd: "savePrefs",
                    prefs: { hz: { galleryGridSize: cfg.hz.galleryGridSize } }
                });
                viewer.gallery(2);
                return;
            } else if (viewer.galleryState === 2 && viewer.GLR.contains(target) && !e.altKey) {
                // scroll over gallery
                return;
            } else if (scroll === 1) {
                if (d !== null) {
                    if (e.timeStamp - lastZoomScrollTime < 500) {
                        pdsp(e);
                        return;
                    }
                    if (cfg.hz.smoothScroll) {
                        let rawDelta;
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            rawDelta = e.deltaX || -e.wheelDeltaX || 0;
                        } else {
                            rawDelta = e.deltaY || -e.wheelDelta || 0;
                        }
                        albumDeltaAccum += rawDelta;
                        clearTimeout(albumDeltaTimer);
                        albumDeltaTimer = setTimeout(() => {
                            albumDeltaAccum = 0;
                        }, 200);
                        if (Math.abs(albumDeltaAccum) >= 80) {
                            viewer.album(albumDeltaAccum > 0 ? 1 : -1, true);
                            albumDeltaAccum = 0;
                        }
                    } else {
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            d = (e.deltaX || -e.wheelDeltaX) > 0;
                        } else d = (e.deltaY || -e.wheelDelta) > 0;
                        viewer.album(d ? 1 : -1, true);
                    }
                }
                pdsp(e);
                return;
            } else if (viewer.fullZm) {
                if (d !== null) {
                    lastZoomScrollTime = e.timeStamp;
                    const xy_img = viewer.DIV.contains(target) ? [e.clientX, e.clientY] : [];
                    wheelLastXY = viewer.fullZm > 1 ? xy_img : null;

                    if (cfg.hz.smoothScroll) {
                        wheelDeltaAccum += e.deltaY || -e.wheelDelta || 0;
                        if (!wheelRAF) {
                            wheelRAF = requestAnimationFrame(applyAccumulatedZoom);
                        }
                    } else {
                        viewer.resize((e.deltaY || -e.wheelDelta) > 0 ? "-" : "+", xy_img);
                    }
                }
                pdsp(e);
                return;
            }
            viewer.lastScrollTRG = viewer.TRG;
            viewer.reset();
        },

        m_leave: function (e) {
            viewer.setCursorHint(false);
            if (viewer.fullZm || !viewer.fireHide || e?.relatedTarget || viewer.iFrame) return;
            if (viewer.x === e.clientX && viewer.y === e.clientY) return;
            viewer.m_over({ relatedTarget: viewer.TRG, clientX: e.clientX, clientY: e.clientY });
        },

        m_over: function (e) {
            if (
                (isDisabled() && (viewer.freeze || e[cfg._freezeTriggerEventKey])) ||
                viewer.state < 0 ||
                viewer.fullZm ||
                (doc.fullscreenElement && doc.fullscreenElement !== viewer.ROOT)
            ) {
                return;
            }

            var src, trg, cache;
            var isFrozen = viewer.freeze && !isDisabled() && !e[cfg._freezeTriggerEventKey];

            if (e.target === viewer.ROOT) return;

            if (viewer.fireHide) {
                // Coming off the pop-up back onto its element changes nothing, but coming off it onto
                // another element is a move like any other.
                const isFromPopup = e.relatedTarget === viewer.ROOT || (e.relatedTarget || e).IMGS_;
                if (e.target && (e.target.IMGS_ || (isFromPopup && e.target === viewer.TRG))) return;
                // A change under a still pointer (the page replacing the element there or sliding another one
                // under it, or the pop-up resizing off it) leaves a pop-up alone, so it stays on what the user
                // pointed at until the pointer moves.  Without a pop-up, the same change (e.g., the page
                // scrolling) moves the hover mark to the element now under the pointer.
                if (
                    viewer.state > 2 &&
                    e.type === "mouseover" &&
                    e.clientX === viewer.x &&
                    e.clientY === viewer.y
                )
                    return;
                viewer.hideCaption({ resetBadge: true, resetTime: true });
                viewer.timers.clear("preview");
                viewer.timers.clear("onReady");
                viewer.timers.clear("resolver");
                if (e.relatedTarget) {
                    viewer.showHVR(false, e.relatedTarget);
                    viewer.setCursorHint(false);
                    // the hover marks are on the pop-up's element, which the pointer may have left by
                    // way of the pop-up
                    const markedElement = viewer.TRG ?? e.relatedTarget;
                    const ls = viewer.lastTRGStyle;
                    if (ls.outline !== null) {
                        markedElement.style.outline = ls.outline;
                        ls.outline = null;
                    }
                    if (ls.cursor !== null) {
                        markedElement.style.cursor = ls.cursor;
                        ls.cursor = null;
                    }
                }
                if (viewer.nodeToReset) {
                    viewer.resetNode(viewer.nodeToReset);
                    viewer.nodeToReset = null;
                }
                if (viewer.TRG) {
                    if (viewer.DIV)
                        if (viewer.timers.has("no_anim_in_album")) {
                            viewer.timers.clear("no_anim_in_album");
                            viewer.DIV.style.transition = viewer.anim.css;
                        }
                    if (viewer.TRG?.IMGS_title) {
                        viewer.TRG.title = viewer.TRG.IMGS_title;
                        viewer.TRG.IMGS_title = null;
                    }
                    viewer.TRG = null;
                }
                if (viewer.hideTime === 0 && viewer.state < 3) viewer.hideTime = Date.now();
                if (!e.target) {
                    viewer.hide(e);
                    return;
                }
            }

            trg = e.target;
            if (trg.IMGS_c === true || trg.IMGS_m_over) {
                if (viewer.fireHide) viewer.hide(e);
                viewer.showHVR(false);
                return;
            }

            if (
                e.target?.clientWidth > topWinW * 0.8 &&
                e.target?.clientHeight > topWinH * 0.8 &&
                !e.target.shadowRoot
            ) {
                if (viewer.fireHide) viewer.hide(e);
                return;
            }
            if (trg.IMGS_c && trg.IMGS_c !== true) {
                cache = trg.IMGS_c;
            }
            if (!cache)
                if (trg.IMGS_c_resolved) src = trg.IMGS_c_resolved;
                else viewer.TRG = trg;
            if (cache || src || (src = viewer.find(trg, e.clientX, e.clientY)) || src === null) {
                if (src === 1) src = false;
                viewer.timers.clear("preview");
                if (!cfg.hz.waitHide) viewer.timers.clear("anim_end");
                if (!viewer.iFrame) win.addEventListener("mousemove", viewer.m_move, true);
                if (!cache && src && !trg.IMGS_c_resolved) {
                    if (cfg.hz.preload === 2 && !viewer.cache.hasLoaded(src)) viewer._preload(src);
                    trg.IMGS_c_resolved = src;
                }
                viewer.TRG = trg;
                viewer.SRC = cache || src;
                savePointerPos(e);
                if (
                    !isFrozen &&
                    (!cfg.hz.waitHide || cfg.hz.delay < 15) &&
                    ((viewer.fireHide && viewer.state > 2) ||
                        viewer.state === 2 ||
                        (viewer.hideTime && Date.now() - viewer.hideTime < 200))
                ) {
                    if (viewer.hideTime) viewer.hideTime = 0;
                    viewer.fireHide = 1;
                    viewer.load(viewer.SRC);
                    return;
                }
                if (viewer.fireHide && viewer.state > 2 && (cfg.hz.waitHide || !isDisabled())) {
                    viewer.hide(e);
                    if (!viewer.anim.maxDelay && !viewer.iFrame)
                        win.addEventListener("mousemove", viewer.m_move, true);
                    if (viewer.hideTime) viewer.hideTime = 0;
                }
                viewer.fireHide = true;
                if (cfg.hz.markOnHovered && (isFrozen || cfg.hz.delay >= 25)) {
                    if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                        viewer.lastTRGStyle.cursor = trg.style.cursor;
                        if (cfg.hz.cursorHintsOnHovered) {
                            viewer.setCursorHint(e, null, "zoom");
                        } else {
                            trg.style.cursor = "zoom-in";
                        }
                    }
                    if (cfg.hz.markOnHovered === "styled" || cfg.hz.markOnHovered === "both") {
                        viewer.showHVR(true);
                    }
                }
                if (isFrozen) {
                    viewer.timers.clear("resolver");
                    return;
                }
                enableUntilPageReload();
                var delay =
                    (viewer.state === 2 || viewer.hideTime) && cfg.hz.waitHide
                        ? Math.max(viewer.anim.maxDelay, cfg.hz.delay)
                        : cfg.hz.delay;
                if (delay) viewer.timers.setTimeout("preview", viewer.load, delay);
                else viewer.load(viewer.SRC);
            } else if (trg.shadowRoot) {
                if (!trg.IMGS_m_over) {
                    trg.shadowRoot.addEventListener("mouseover", viewer.m_over, true);
                    trg.IMGS_m_over = true;
                }
            } else {
                trg.IMGS_c = true;
                viewer.TRG = null;
                if (viewer.fireHide) viewer.hide(e);
                viewer.showHVR(false);
            }
        },

        load: function (src) {
            if ((cfg.hz.waitHide || !isDisabled()) && viewer.anim.maxDelay && !viewer.iFrame)
                win.addEventListener("mousemove", viewer.m_move, true);
            if (!viewer.TRG) return;
            if (src === undefined) src = (cfg.hz.delayOnIdle && viewer.TRG.IMGS_c_resolved) || viewer.SRC;
            if (viewer.SRC !== undefined) viewer.SRC = undefined;
            viewer.TBOX = (viewer.TRG.IMGS_overflowParent || viewer.TRG).getBoundingClientRect();
            viewer.TBOX.Left = viewer.TBOX.left + win.pageXOffset;
            viewer.TBOX.Right = viewer.TBOX.Left + viewer.TBOX.width;
            viewer.TBOX.Top = viewer.TBOX.top + win.pageYOffset;
            viewer.TBOX.Bottom = viewer.TBOX.Top + viewer.TBOX.height;

            if (
                (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") &&
                viewer.lastTRGStyle.cursor !== null
            ) {
                if (viewer.DIV) viewer.DIV.style.cursor = "";
                viewer.TRG.style.cursor = viewer.lastTRGStyle.cursor;
                viewer.lastTRGStyle.cursor = null;
                viewer.setCursorHint();
            }
            if (src === null || (src && src.params) || src === false) {
                if (
                    src === false ||
                    (src && (src = viewer.resolve(src.URL, src.params, viewer.TRG)) === 1)
                ) {
                    viewer.create();
                    viewer.show("R_js");
                    return;
                }
                if (src === false) {
                    viewer.reset();
                    return;
                }
                if (src === null) {
                    if (viewer.state < 4 || !viewer.TRG.IMGS_c) {
                        if (viewer.state > 3) viewer.IMG.removeAttribute("src");
                        viewer.create();
                        viewer.show("res");
                    }
                    return;
                }
            }
            if (viewer.TRG.IMGS_album) {
                const idx = viewer.TRG.IMGS_album_idx ?? viewer.cache.getAlbum(viewer.TRG.IMGS_album)[0];
                viewer.album(String(idx));
                return;
            }
            viewer.set(src);
        },

        m_move: function (e, incrementalZoom) {
            if (
                (e && viewer.x === e.clientX && viewer.y === e.clientY) ||
                viewer.state < 0 ||
                (doc.fullscreenElement && doc.fullscreenElement !== viewer.ROOT)
            ) {
                return;
            }
            if (e?.type) viewer.lastEvent = e;
            rotate(0);
            let trg = e?.target;
            while (trg?.shadowRoot && trg !== viewer.TRG && e.clientX && e.clientY) {
                const newTrg = trg.shadowRoot.elementsFromPoint(e.clientX, e.clientY)?.[0];
                if (!newTrg || newTrg === trg) break;
                trg = newTrg;
            }

            if (viewer.fullZm) {
                const target =
                    viewer.ROOT.shadowRoot.elementsFromPoint(
                        e?.clientX ?? viewer.x,
                        e?.clientY ?? viewer.y
                    )?.[0] || trg;
                if (cfg.hz.cursorHints) {
                    viewer.setCursorHint(e, target);
                } else {
                    if (viewer.shouldScroll(e, target)) {
                        viewer.setCursor();
                    } else if (trg) {
                        if (viewer.fullZm !== 3) {
                            viewer.setCursor("zoom-in");
                        }
                    }
                }
                // that's keydown event
                if (trg && !e.clientX) {
                    e.preventDefault();
                    return;
                }

                var x = viewer.x,
                    y = viewer.y,
                    w,
                    h;
                if (!e) e = {};
                const rot = viewer.state === 4 && viewer.popupRotation() % 180;
                if (mdownstart === true) mdownstart = false;
                if (trg) {
                    savePointerPos(e);
                }
                if (viewer.fullZm > 1 && e[0] !== true) {
                    w = viewer.BOX.style;
                    if (viewer.fullZm === 3 && trg) {
                        x = parseFloat(w.left) - x + e.clientX;
                        y = parseFloat(w.top) - y + e.clientY;
                    } else if (e[1] !== undefined) {
                        x = parseFloat(w.left) + e[0];
                        y = parseFloat(w.top) + e[1];
                    } else x = null;
                } else {
                    if (viewer.BOX === viewer.DIV) {
                        if (viewer.TRG?.IMGS_SVG) {
                            h = viewer.cache.getSvgSize(viewer.IMG.src);
                            h = h ? h[1] / h[0] : 0;
                        }
                        w = e[2] || parseInt(viewer.DIV.style.width, 10);
                        h = parseInt(w * (h || viewer.CNT.naturalHeight / viewer.CNT.naturalWidth), 10);
                        ({ w, h } = computeFullZoomBox({
                            contentW: w,
                            contentH: h,
                            dbox: viewer.DBOX,
                            rot
                        }));
                    } else {
                        w = viewer.wh.ldrW;
                        h = viewer.wh.ldrH;
                        if (rot) [w, h] = [h, w];
                    }
                    const shift = rot ? (w - h) / 2 : 0;
                    x =
                        (w - viewer.DBOX["wpb"] > winW
                            ? -((viewer.x * (w - winW + 80)) / winW) + 40
                            : (winW - w) / 2) +
                        shift -
                        viewer.DBOX["ml"];
                    y =
                        (h - viewer.DBOX["hpb"] > winH
                            ? -((viewer.y * (h - winH + 80)) / winH) + 40
                            : (winH - h) / 2) -
                        shift -
                        viewer.DBOX["mt"] +
                        viewer.getCapHeight() / 2;
                }
                if (e[2] !== undefined) {
                    w = Math.floor(e[2]);
                    h = Math.ceil(e[3]);
                    if (viewer.fullZm === 2 && !incrementalZoom && x !== null) {
                        const { wpb, hpb, ml, mt } = viewer.DBOX;
                        const boxWidth = w + wpb;
                        const boxHeight = h + hpb;
                        const shift = rot ? (boxHeight - boxWidth) / 2 : 0;
                        const fit = (position, space) =>
                            Math.max(Math.min(position, Math.max(0, space)), Math.min(0, space));
                        x = fit(x + ml - shift, winW - (rot ? boxHeight : boxWidth)) + shift - ml;
                        y = fit(y + mt + shift, winH - (rot ? boxWidth : boxHeight)) - shift - mt;
                    }
                    viewer.BOX.style.width = w + "px";
                    viewer.BOX.style.height = h + "px";
                    viewer.updateCaption(null, w, h);
                }
                if (x !== null) {
                    viewer.BOX.style.left = Math.floor(x) + "px";
                    viewer.BOX.style.top = Math.floor(y) + "px";
                }
                return;
            }
            viewer.setCursorHint(e);
            savePointerPos(e);
            if (viewer.freeze && !isDisabled() && !e[cfg._freezeTriggerEventKey]) return;
            if (viewer.state < 3) {
                if (cfg.hz.delayOnIdle && viewer.fireHide !== 1 && viewer.state < 2) {
                    viewer.timers.clear("resolver");
                    viewer.timers.setTimeout("preview", viewer.load, cfg.hz.delay);
                }
            } else if (
                ((trg?.IMGS_ || trg === viewer.ROOT || viewer.DIV.contains(trg)) &&
                    viewer.TBOX &&
                    (viewer.TBOX.Left > e.pageX ||
                        viewer.TBOX.Right < e.pageX ||
                        viewer.TBOX.Top > e.pageY ||
                        viewer.TBOX.Bottom < e.pageY)) ||
                (!trg?.IMGS_ && trg !== viewer.ROOT && viewer.TRG !== trg && !viewer.DIV.contains(trg))
            )
                viewer.m_over({ relatedTarget: viewer.TRG, clientX: e.clientX, clientY: e.clientY });
            else if (
                cfg.hz.move &&
                viewer.state > 2 &&
                !viewer.timers.has("m_move") &&
                (viewer.state === 3 || cfg.hz.placement < 2 || cfg.hz.placement > 3)
            )
                viewer.timers.requestFrame("m_move", viewer.m_move_show, win.requestAnimationFrame);
        },

        m_move_show: function () {
            if (viewer.state > 2) viewer.show();
            viewer.timers.clear("m_move");
        },

        onWinResize: function () {
            viewportDimensions();
            if (viewer.state < 3) return;
            if (!viewer.fullZm) {
                viewer.show();
            } else if (viewer.fullZm === 1) {
                if (viewer.resizeMode) {
                    viewer.resize(viewer.resizeMode);
                } else {
                    viewer.m_move();
                }
            }
        },

        onBlur: function () {
            viewer.setCursorHint(false);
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
        createCaptionMethods(viewer, win, doc, { cache: mediaCache, timers }),
        createCursorMethods(viewer, win, doc, {
            isDisabled,
            getElementFromPoint,
            getWinSize: () => [winW, winH]
        }),
        createHoverMarkMethods(viewer, win, { timers }),
        createPreloadMethods(viewer, doc, { timers }),
        createIframeBridge(viewer, { cache: mediaCache, onMouseDown, onContextMenu }),
        createGalleryMethods(viewer, { cache: mediaCache, timers }),
        createVideoMethods(viewer, { injectCss, injectJs }),
        createFullzoomMethods(viewer, win, doc, {
            cache: mediaCache,
            transitionOnce,
            getMdownstart: () => mdownstart,
            setMdownstart: (v) => {
                mdownstart = v;
            },
            viewportDimensions,
            getWinSize: () => [winW, winH]
        }),
        createResolverMethods(viewer, win, doc, {
            cache: mediaCache,
            timers,
            isDisabled,
            isUrlIgnored,
            getElementsFromPoint,
            getTopWinSize: () => [topWinW, topWinH]
        }),
        createShortcutMethods(viewer, win, {
            isDisabled,
            enableUntilPageReload,
            shortcutActions
        })
    );

    window.addEventListener("mousemove", viewer.onInitMouseMove, true);
})(window, document);
