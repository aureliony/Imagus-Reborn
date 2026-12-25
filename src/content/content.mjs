"use strict";
import { buildNodes, Port, cfg, setCfg, getMainWorldVar } from "../common/app.mjs";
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
        if (!cfg || cfg.hz.deactivate !== 2 || !PVI.TRG) return false;
        cfg.hz.deactivate = 1;
        PVI.freeze = false;
        return true;
    };

    function savePointerPos(e) {
        PVI.x = e.clientX;
        PVI.y = e.clientY;

        if (e.screenX !== undefined && e.screenY !== undefined) {
            PVI.x0 = e.screenX - e.clientX;
            PVI.y0 = e.screenY - e.clientY;
        }
    }

    // the pending frame that moves the hover mark along with a scroll, and where the pointer was
    // when the page began moving under it
    let hoverMarkFrame = null;
    let hoverMarkScrollPointer = null;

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
        if (delta === 0 || !PVI.fullZm) return;
        PVI.resize(delta, wheelLastXY);
    }

    async function injectCss(file, text, inHead) {
        let css = "";
        if (file) {
            css = await chrome.runtime.sendMessage({ cmd: "get_file", file });
        }
        if (text) {
            css += text;
        }

        let style = doc.createElement("style");
        style.textContent = css;
        if (inHead) {
            doc.head.appendChild(style);
        } else {
            PVI.ROOT?.shadowRoot?.appendChild(style);
        }
    }

    async function injectJs(file) {
        const code = await chrome.runtime.sendMessage({ cmd: "get_file", file });
        Function(code)();
    }

    function transitionOnce() {
        if (!PVI.DIV) return;
        PVI.DIV.classList.add("transition-all");
        PVI.timers.setTimeout(
            "transitionOnce",
            () => PVI.DIV.classList.remove("transition-all"),
            100
        );
    }

    function computeStyles() {
        PVI.DBOX = {};
        PVI.DIV.style.border = "";
        PVI.DIV.style.boxShadow = "";

        const x = win.getComputedStyle(PVI.DIV);

        // temporarely until EXT rule is updated
        PVI.DIV.style.border = x.border;
        PVI.DIV.style.boxShadow = x.boxShadow;

        let y = {
            mt: "marginTop",
            mr: "marginRight",
            mb: "marginBottom",
            ml: "marginLeft",
            bt: "borderTopWidth",
            br: "borderRightWidth",
            bb: "borderBottomWidth",
            bl: "borderLeftWidth",
            pt: "paddingTop",
            pr: "paddingRight",
            pb: "paddingBottom",
            pl: "paddingLeft"
        };
        let p;
        for (const z in y) {
            if (z[0] === "m") PVI.DBOX[z] = parseInt(x[y[z]], 10);
            if (z[1] === "t" || z[1] === "b") {
                p = z[1] + (z[0] === "p" ? "p" : "bm");
                PVI.DBOX[p] = (PVI.DBOX[p] || 0) + parseInt(x[y[z]], 10);
            }
            p = (z[1] === "l" || z[1] === "r" ? "w" : "h") + (z[0] === "m" ? "m" : "pb");
            PVI.DBOX[p] = (PVI.DBOX[p] || 0) + parseInt(x[y[z]], 10);
        }
        PVI.anim = {
            maxDelay: 0
        };
        y = "transition";
        if (x[y + "Property"]) {
            p = /,\s*/;
            p = [x[y + "Property"].split(p), x[y + "Duration"].replace(/initial/g, "0s").split(p)];
            PVI.anim.css = x[y] || PVI.DIV.style[y];
            ["opacity", "left", "top", "width", "height"].forEach(function (el) {
                var idx = p[0].indexOf(el),
                    val = parseFloat(p[1][idx]) * 1e3;
                if (val > 0 && idx > -1) {
                    PVI.anim[el] = val;
                    if (val > PVI.anim.maxDelay) PVI.anim.maxDelay = val;
                    if (el === "opacity" && x.opacity)
                        PVI.DIV.opacity = "" + Math.max(0.01, x.opacity);
                }
            });
        }

        let s = win.getComputedStyle(PVI.CUR);
        PVI.wh.curW = parseInt(s.width, 10) || PVI.wh.curW;
        PVI.wh.curH = parseInt(s.height, 10) || PVI.wh.curH;
        s = win.getComputedStyle(PVI.LDR);
        PVI.wh.ldrW = parseInt(s.width, 10) || PVI.wh.ldrW;
        PVI.wh.ldrH = parseInt(s.height, 10) || PVI.wh.ldrH;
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
        if (typeof PVI.freeze === "number") {
            PVI.freeze = !isDisabled();
            return;
        }
        if (e.type === "mouseup") {
            const target = e.composedPath?.()[0];
            if ([1, 3, 4].includes(e.button)) {
                if (e.button === 1 && PVI.TBAR?.contains(target)) {
                    // middle click on the toolbar
                    PVI.tbarClick(e);
                } else {
                    PVI.key_action(e);
                }
                return;
            }
            if (target !== PVI.ROOT || PVI.fullZm || e.button !== 0) return;
            if (e.ctrlKey || e.shiftKey || e.altKey) return;
            if (PVI.md_x !== e.clientX || PVI.md_y !== e.clientY) return;
            PVI.reset(true);
            return;
        }
        if (PVI.keyup_freeze_on) PVI.keyup_freeze();
    };

    var onMouseDown = function (e) {
        if (!cfg || !e.isTrusted || PVI.state < 0) return;
        const root = doc.compatMode && doc.compatMode[0] === "B" ? doc.body : doc.documentElement;
        if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return;
        const target = e.composedPath?.()[0];

        const isRightButton = e.button === 2;
        let shouldFreeze = isRightButton && PVI.freeze && PVI.SRC !== undefined && !isDisabled();

        if (PVI.fireHide && PVI.state < 3 && !shouldFreeze) {
            PVI.m_over({ relatedTarget: PVI.TRG });
            if (!PVI.freeze || PVI.lastScrollTRG) PVI.freeze = 1;
            return;
        }
        if (e.button === 0) {
            if (PVI.isVideo() && target?.closest?.(".vjs-control-bar")) return;

            if (PVI.fullZm) {
                if (e.fromIframe) return;
                if (e.ctrlKey || PVI.CAP?.contains(target) || PVI.fullZm === 2) {
                    mdownstart = true;
                    pdsp(e);
                    PVI.fullZm = 3;
                    PVI.setCursor("grabbing");
                    PVI.DIV.classList.add("dragging");
                    if (PVI.CUR) PVI.CUR.classList.remove("show");
                    win.addEventListener("mouseup", PVI.fzDragEnd, true);
                }
                return;
            }
            if (target === PVI.CNT) {
                PVI.md_x = e.clientX;
                PVI.md_y = e.clientY;
                return;
            }
            if (PVI.fireHide)
                PVI.m_over({ relatedTarget: PVI.TRG, clientX: e.clientX, clientY: e.clientY });
            if (!PVI.freeze || PVI.lastScrollTRG) PVI.freeze = 1;

            if (PVI.iFrame) {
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
            (PVI.TBAR?.contains(target) || // on the toolbar
                (PVI.state === 4 && PVI.keymap?.usesKey("M1"))) // visible and the middle button is bound
        ) {
            e.preventDefault();
            return;
        }

        if (!isRightButton) return;
        if (cfg.hz.actTrigger === "m2") {
            if (enableUntilPageReload()) shouldFreeze = isDisabled();
            if (PVI.fireHide && shouldFreeze) {
                PVI.SRC = {
                    m2: PVI.SRC === null ? PVI.TRG.IMGS_c_resolved : PVI.SRC.m2 || PVI.SRC
                };
            }
        } else if (PVI.keyup_freeze_on) {
            PVI.keyup_freeze();
            PVI.freeze = PVI.freeze ? 1 : 0;
        }
        mdownstart = e.timeStamp;
        PVI.md_x = e.clientX;
        PVI.md_y = e.clientY;

        if (target?.href || target?.parentNode?.href) {
            e.preventDefault();
        }

        if (PVI.iFrame) {
            chrome.runtime.sendMessage({
                cmd: "from_frame",
                event: serializeEvent(e)
            });
            return;
        }

        if (PVI.state > 2 && (cfg.hz.fzOnPress === 1 || cfg.hz.fzOnPress === 2) && !PVI.fullZm) {
            PVI.timers.clear("cursor_hide");
            PVI.timers.clear("cursor_wait");
            if (target) {
                const oldCursor = target.style.cursor;
                const oldTarget = target;
                oldTarget.style.cursor = "progress";
                PVI.timers.setTimeout(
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
        if (PVI.state < 0) return;

        if (e.button === 2) {
            PVI.contextEvent = e;
        }

        const isCursorMoved =
            Math.abs(PVI.md_x - e.clientX) > 5 || Math.abs(PVI.md_y - e.clientY) > 5;
        if (!mdownstart || e.button !== 2 || isCursorMoved) {
            if (mdownstart) mdownstart = null;

            if (
                e.button === 2 &&
                (!PVI.fireHide || PVI.state > 2) &&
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
            PVI.state > 2 &&
            ((elapsed && cfg.hz.fzOnPress === 2) ||
                (!elapsed && !PVI.fullZm && cfg.hz.fzOnPress === 1));

        if (shouldFullZoom) {
            PVI.runShortcutAction(
                PVI.fullZm || e.shiftKey ? "view.fullZoomOtherMode" : "view.fullZoom"
            );
            pdsp(e);
            return;
        }

        var hasAltSrc = PVI.state < 3 && PVI.SRC && PVI.SRC.m2 !== undefined;

        if (hasAltSrc) {
            if (elapsed) return;
            PVI.load(PVI.SRC.m2);
            PVI.SRC = undefined;
            pdsp(e);
            return;
        }

        if (elapsed && PVI.state > 2 && !PVI.fullZm && cfg.hz.fzOnPress === 1) {
            return;
        }

        if (PVI.DIV.contains(e.target) || e.target === PVI.ROOT) {
            pdsp(e, false);
        } else if (
            e.ctrlKey &&
            !elapsed &&
            !e.shiftKey &&
            !e.altKey &&
            cfg.tls.opzoom &&
            PVI.state < 2
        ) {
            const tags = ["IMG", "VIDEO", "SVG", "CANVAS", "EMBED", "OBJECT", "AREA"];
            const elements = getElementsFromPoint(e.clientX, e.clientY) || [];
            const target =
                elements.find((e) => tags.includes(e?.nodeName?.toUpperCase())) || elements[0];
            if (!target) return;
            const imgSrc =
                checkIMG(target) || checkBG(win.getComputedStyle(target).backgroundImage);

            if (imgSrc) {
                PVI.TRG = PVI.nodeToReset = target;
                PVI.fireHide = true;
                savePointerPos(e);
                PVI.set(Array.isArray(imgSrc) ? imgSrc[0] : imgSrc);
                pdsp(e);
            }
        }
    };

    function getElementFromPoint(x, y) {
        return PVI.ROOT?.shadowRoot?.elementFromPoint(x, y) || doc.elementFromPoint(x, y);
    }

    const getElementsFromPoint = (x, y, importantFirst = true) =>
        getElementsFromPointHelper(x, y, importantFirst, doc);

    let flip, rotate, copyImg, copyUrls, openTab, download, setResizeMode, shortcutActions;

    const mediaCache = createMediaCache();
    const timers = createTimerRegistry(win);

    var PVI = {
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
            0 - uninitialized - PVI.DIV not created
            1 - hidden - PVI.DIV and PVI.LDR are in the DOM, but not displayed
            2 - hiding - PVI.DIV or PVI.LDR is hiding
            3 - loading - PVI.LDR is visible, but PVI.IMG is hidden
            4 - visible - PVI.IMG is visible
        */
        state: null,
        setState: function (state, force) {
            if (PVI.state !== -1 || force) {
                PVI.state = state;
                if (!PVI.iFrame) {
                    chrome.runtime.sendMessage({
                        cmd: "to_frame",
                        state: PVI.state,
                        fullZm: PVI.fullZm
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

        create: function () {
            if (PVI.DIV || PVI.state < 0) return;

            PVI.ROOT = doc.createElement("div");
            PVI.ROOT.classList.add("imagus");
            PVI.ROOT.attachShadow({ mode: "open" });
            PVI.ROOT.style.display = "none";
            doc.documentElement.appendChild(PVI.ROOT);

            PVI.HLP = doc.createElement("a");
            PVI.DIV = doc.createElement("div");
            PVI.VID = doc.createElement("video");
            PVI.IMG = doc.createElement("img");
            PVI.CNT = PVI.IMG;
            PVI.LDR = PVI.IMG.cloneNode(false);
            PVI.CUR = doc.createElement("div");
            PVI.HVR = doc.createElement("div");
            PVI.GLR = doc.createElement("div");
            PVI.MSG = doc.createElement("div");
            PVI.PREVIEW = doc.createElement("div");
            PVI.POSTVIEW = doc.createElement("div");
            PVI.DIV.IMGS_ =
                PVI.DIV.IMGS_c =
                PVI.VID.IMGS_ =
                PVI.VID.IMGS_c =
                PVI.IMG.IMGS_ =
                PVI.IMG.IMGS_c =
                    true;

            PVI.DIV.id = "imagus-popup";
            if (!cfg.hz.displayMessages) PVI.DIV.classList.add("no-messages");
            if (!cfg.hz.useAnimations) PVI.DIV.classList.add("no-animations");
            PVI.DIV.curdeg = 0;

            PVI.LDR.alt = "";
            PVI.LDR.id = "imagus-loader";
            PVI.LDR.draggable = false;
            PVI.LDR.src =
                "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOng9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHZpZXdCb3g9IjAgMCAxMDAgMTAwIiBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJ4TWluWU1pbiBub25lIj48Zz48cGF0aCBpZD0icCIgZD0iTTMzIDQyYTEgMSAwIDAgMSA1NS0yMCAzNiAzNiAwIDAgMC01NSAyMCIvPjx1c2UgeDpocmVmPSIjcCIgdHJhbnNmb3JtPSJyb3RhdGUoNzIgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgxNDQgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgyMTYgNTAgNTApIi8+PHVzZSB4OmhyZWY9IiNwIiB0cmFuc2Zvcm09InJvdGF0ZSgyODggNTAgNTApIi8+PGFuaW1hdGVUcmFuc2Zvcm0gYXR0cmlidXRlTmFtZT0idHJhbnNmb3JtIiB0eXBlPSJyb3RhdGUiIHZhbHVlcz0iMzYwIDUwIDUwOzAgNTAgNTAiIGR1cj0iMS44cyIgcmVwZWF0Q291bnQ9ImluZGVmaW5pdGUiLz48L2c+PC9zdmc+";

            PVI.CUR.id = "imagus-cursor";

            PVI.IMG.alt = "";
            PVI.IMG.id = "imagus-img";
            PVI.IMG.addEventListener("error", PVI.content_onerror);
            PVI.IMG.addEventListener("load", PVI.content_onload);
            PVI.PREVIEW.id = "imagus-preview";
            PVI.POSTVIEW.id = "imagus-postview";
            PVI.DIV.appendChild(PVI.POSTVIEW);
            PVI.DIV.appendChild(PVI.PREVIEW);
            PVI.DIV.appendChild(PVI.IMG);

            PVI.VID.style.display = "none";
            PVI.VID.id = "imagus-videojs";
            PVI.VID.classList.add("video-js");
            PVI.DIV.appendChild(PVI.VID);

            if (cfg.hz.hideIdleCursor >= 50) {
                PVI.DIV.cursor_hide = function () {
                    PVI.CNT.style.cursor = "none";
                    PVI.setCursorHint(false);
                    PVI.timers.clear("cursor_hide");
                };
                PVI.DIV.addEventListener("mousemove", function (e) {
                    if (
                        !PVI.CNT.contains(e.target) ||
                        (PVI.isVideo() &&
                            PVI.VIDEOJS.clientHeight - 35 < (e.offsetY || e.layerY || 0))
                    ) {
                        PVI.timers.clear("cursor_hide");
                        return;
                    }
                    PVI.CNT.style.cursor = "";
                    PVI.timers.setTimeout("cursor_hide", PVI.DIV.cursor_hide, cfg.hz.hideIdleCursor);
                });
                PVI.DIV.addEventListener(
                    "mouseout",
                    function (e) {
                        if (e.target !== PVI.CNT) return;
                        PVI.timers.clear("cursor_hide");
                        PVI.CNT.style.cursor = "";
                    },
                    false
                );
            } else if (cfg.hz.hideIdleCursor >= 0) PVI.IMG.style.cursor = "none";

            PVI.DIV.addEventListener("dragstart", (e) => pdsp(e, false), true);
            PVI.ROOT.addEventListener("fullscreenchange", () => {
                PVI.DIV.classList.toggle("fs", doc.fullscreenElement === PVI.ROOT);
                computeStyles();
                PVI.resize(PVI.resizeMode || false);
            });

            let docEl = PVI.ROOT.shadowRoot;
            docEl.appendChild(PVI.LDR);
            docEl.appendChild(PVI.DIV);
            docEl.appendChild(PVI.CUR);

            injectCss("content/styles.css")
                .then(() => {
                    injectCss("", cfg.hz.customCss);
                    computeStyles();
                    PVI.createCAP();
                    PVI.ROOT.style.display = "";
                })
                .catch((e) => console.error(e));

            if (doc.querySelector("embed, object")) {
                PVI.DIV.insertBefore(doc.createElement("iframe"), PVI.DIV.firstElementChild);
                PVI.DIV.firstChild.style.cssText =
                    "z-index: -1; width: 100%; height: 100%; position: absolute; left: 0; top: 0; border: 0";
            }

            // mark over the hovered object
            PVI.HVR.id = "imagus-hover";
            PVI.HVR.style.cssText = `display: none;`;
            docEl.appendChild(PVI.HVR);

            // gallery container
            PVI.GLR.id = "imagus-gallery";
            PVI.GLR.style.display = "none";
            PVI.DIV.appendChild(PVI.GLR);
            PVI.GLR.addEventListener("mousedown", pdsp, true);
            PVI.GLR.addEventListener("click", PVI.galleryClick, true);

            // create popup toolbar
            const BUTTONS = {
                X: {
                    tag: "button",
                    attrs: { "data-action": "hide", title: _("HIDE_TOOLBAR") },
                    nodes: [
                        { tag: "span", attrs: { class: "icon-menu" } },
                        { tag: "span", attrs: { class: "icon-close" } }
                    ]
                },
                S: {
                    tag: "button",
                    attrs: { class: "icon-download", "data-action": "download", title: _("SAVE") }
                },
                O: {
                    tag: "button",
                    attrs: {
                        class: "icon-open",
                        "data-action": "open",
                        title: _("OPEN_IN_NEW_TAB")
                    }
                },
                C: {
                    tag: "button",
                    attrs: { class: "icon-copy", "data-action": "copy", title: _("COPY_URL") }
                },
                T: {
                    tag: "button",
                    attrs: {
                        class: "icon-copy-caption",
                        "data-action": "copy_caption",
                        title: _("COPY_CAPTION")
                    }
                },
                I: {
                    tag: "button",
                    attrs: {
                        class: "icon-copy-image",
                        "data-action": "copy_image",
                        title: _("COPY_IMG")
                    }
                },
                G: {
                    tag: "button",
                    attrs: { class: "icon-gallery", "data-action": "gallery", title: _("GALLERY") }
                },
                "#": {
                    tag: "button",
                    attrs: { class: "icon-goto", "data-action": "goto", title: _("GOTO_SEARCH") }
                },
                R: {
                    tag: "button",
                    attrs: {
                        class: "icon-rotate",
                        "data-action": "rotate",
                        title: _("ROTATE_RIGHT")
                    }
                },
                F: {
                    tag: "button",
                    attrs: {
                        class: "icon-fullscreen",
                        "data-action": "fullscreen",
                        title: _("FULLSCREEN")
                    }
                },
                P: {
                    tag: "button",
                    attrs: {
                        class: "icon-preferences",
                        "data-action": "preferences",
                        title: _("PREFERENCES")
                    }
                }
            };
            const btns = cfg.hz.toolbarButtons
                .toUpperCase()
                .split("")
                .map((b) => BUTTONS[b] || null)
                .filter(Boolean);
            buildNodes(PVI.DIV, [
                {
                    tag: "div",
                    attrs: { id: "imagus-toolbar", "data-mode": cfg.hz.toolbar },
                    nodes: btns
                }
            ]);
            PVI.TBAR = PVI.DIV.querySelector("#imagus-toolbar");
            PVI.TBAR.addEventListener("click", PVI.tbarClick);
            PVI.TBAR.addEventListener("mousedown", PVI.tbarClick);

            // append message container
            PVI.MSG.id = "imagus-message-area";
            docEl.appendChild(PVI.MSG);

            if (!PVI.iFrame) PVI.reset();
        },

        showMsg: function (text) {
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "from_frame", message: text });
                return;
            }
            if (!PVI.MSG) return;
            const msg = doc.createElement("p");
            msg.classList.add("imagus-message");
            msg.textContent = text;
            PVI.MSG.appendChild(msg);
            setTimeout(() => msg.remove(), 10_000);
        },

        show: function (msg) {
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                    msg: msg,
                    x: PVI.x,
                    y: PVI.y,
                    x0: PVI.x0,
                    y0: PVI.y0
                });
                return;
            }
            if (typeof msg === "string") {
                PVI.HD_cursor(true);
                PVI.BOX = PVI.LDR;
                PVI.LDR.style.backgroundColor = PVI.palette[msg];
                if (msg[0] !== "R" && PVI.state !== 3 && !PVI.fullZm) {
                    PVI.setState(3);
                    PVI.LDR_msg = msg;
                }
            }
            var box;
            if (msg) {
                if (PVI.state === 2 && cfg.hz.waitHide) return;
                viewportDimensions();
                if (PVI.state < 3 || PVI.LDR_msg) {
                    PVI.LDR_msg = null;
                    win.addEventListener("wheel", PVI.onWheel, { capture: true, passive: false });
                }
                if (msg === true) {
                    PVI.BOX = PVI.DIV;
                    PVI.LDR.classList.remove("show");
                    PVI.CNT.style.display = "block";
                    const el = PVI.CNT === PVI.IMG ? PVI.VIDEOJS : PVI.IMG;
                    if (el) el.style.display = "none";
                    if (typeof PVI.DIV.cursor_hide === "function") PVI.DIV.cursor_hide();
                } else if (PVI.state < 4) {
                    if (PVI.anim.left || PVI.anim.top) {
                        PVI.DIV.style.left = PVI.x + "px";
                        PVI.DIV.style.top = PVI.y + "px";
                    }
                    if (PVI.anim.width || PVI.anim.height)
                        PVI.DIV.style.width = PVI.DIV.style.height = "0";
                }
                if (
                    (PVI.state < 3 || PVI.BOX === PVI.LDR) &&
                    !PVI.BOX.classList.contains("show") &&
                    (((PVI.anim.left || PVI.anim.top) && PVI.BOX === PVI.DIV) ||
                        PVI.BOX === PVI.LDR)
                )
                    PVI.show(null);
                PVI.BOX.classList.add("show");
                PVI.setState(PVI.BOX === PVI.LDR ? 3 : 4);

                if (cfg.hz.fzDefault && !PVI.fzDefaultSuspended && PVI.state === 4) {
                    win.requestAnimationFrame(PVI.fzEnable);
                }
                PVI.DIV.classList.toggle("album", !!PVI.TRG?.IMGS_album);
                if (PVI.TRG?.title) {
                    PVI.TRG.IMGS_title = PVI.TRG.title;
                    PVI.TRG.title = "";
                }
            }
            var x = PVI.x;
            var y = PVI.y;
            var rSide = winW - x;
            var bSide = winH - y;
            var left, top, rot, w, h, ratio;

            if ((msg === undefined && PVI.state === 4) || msg === true) {
                msg = false;
                if (PVI.TRG?.IMGS_SVG) {
                    h = PVI.cache.getSvgSize(PVI.IMG.src);
                    w = h[0];
                    h = h[1];
                } else {
                    w = PVI.CNT.naturalWidth;
                    h = PVI.CNT.naturalHeight;
                    if (!w) {
                        msg = true;
                    }
                }
            }

            if (PVI.fullZm) {
                if (!PVI.BOX) PVI.BOX = PVI.LDR;
                if (msg === false) {
                    PVI.resize(PVI.resizeMode || false);
                    PVI.updateCaption();
                } else PVI.m_move();
                return;
            }

            if (msg === false) {
                rot = PVI.popupRotation() % 180 !== 0;
                if (rot) {
                    ratio = w;
                    w = h;
                    h = ratio;
                }
                if (cfg.hz.placement === 3) {
                    box = PVI.TBOX;
                    x = box.left;
                    y = box.top;
                    rSide = winW - box.right;
                    bSide = winH - box.bottom;
                }
                box = PVI.DBOX;
                ratio = w / h;
                let lrMax = Math.max(rSide, x);
                let tbMax = Math.max(bSide, y);
                let fs = cfg.hz.fullspace || cfg.hz.placement === 2,
                    cap_size = PVI.getCapHeight(),
                    wBor = box["wm"] + (rot ? box["hpb"] : box["wpb"]),
                    hBor = box["hm"] + (rot ? box["wpb"] : box["hpb"]) + cap_size,
                    wImageAreaMin = Math.min(w, (fs ? winW : lrMax) - wBor),
                    wImageWinMin = Math.min(w, winW - wBor),
                    hImageWinMin = Math.min(h, winH - hBor),
                    hImageAreaMin = Math.min(h, (fs ? winH : tbMax) - hBor);

                if (cfg.hz.scaleUp) {
                    wImageAreaMin = wImageWinMin = winW - wBor;
                    hImageAreaMin = hImageWinMin = winH - hBor;
                }

                if ((fs = wImageAreaMin / ratio) > hImageWinMin)
                    wImageAreaMin = hImageWinMin * ratio;
                else hImageWinMin = fs;
                if ((fs = hImageAreaMin * ratio) > wImageWinMin)
                    hImageAreaMin = wImageWinMin / ratio;
                else wImageWinMin = fs;
                if (wImageWinMin > wImageAreaMin) {
                    w = Math.floor(wImageWinMin);
                    h = Math.ceil(hImageAreaMin);
                } else {
                    w = Math.floor(wImageAreaMin);
                    h = Math.ceil(hImageWinMin);
                }

                wImageAreaMin = w + wBor;
                hImageWinMin = h + hBor;
                wImageWinMin = PVI.TRG !== PVI.HLP && cfg.hz.minPopupDistance;
                switch (cfg.hz.placement) {
                    case 1: // cursor at pop-up side
                        hImageAreaMin = lrMax < wImageAreaMin;
                        if (
                            hImageAreaMin &&
                            cfg.hz.fullspace &&
                            (winH - hImageWinMin <= winW - wImageAreaMin || wImageAreaMin <= lrMax)
                        )
                            hImageAreaMin = false;
                        left =
                            x - (hImageAreaMin ? wImageAreaMin / 2 : x < rSide ? 0 : wImageAreaMin);
                        top =
                            y - (hImageAreaMin ? (y < bSide ? 0 : hImageWinMin) : hImageWinMin / 2);
                        break;
                    case 2: // pop-up at the center of the screen
                        left = (winW - wImageAreaMin) / 2;
                        top = (winH - hImageWinMin) / 2;
                        wImageWinMin = false;
                        break;
                    case 3: // no cover
                        left =
                            x < rSide || (wImageAreaMin >= PVI.x && winW - PVI.x >= wImageAreaMin)
                                ? PVI.TBOX.right
                                : x - wImageAreaMin;
                        top =
                            y < bSide || (hImageWinMin >= PVI.y && winH - PVI.y >= hImageWinMin)
                                ? PVI.TBOX.bottom
                                : y - hImageWinMin;
                        hImageAreaMin =
                            lrMax < wImageAreaMin ||
                            (tbMax >= hImageWinMin &&
                                winW >= wImageAreaMin &&
                                (PVI.TBOX.width >= winW / 2 ||
                                    Math.abs(PVI.x - left) >= winW / 3.5));
                        if (
                            !cfg.hz.fullspace ||
                            (hImageAreaMin ? hImageWinMin <= tbMax : wImageAreaMin <= lrMax)
                        ) {
                            fs = PVI.TBOX.width / PVI.TBOX.height;
                            if (hImageAreaMin) {
                                left = (PVI.TBOX.left + PVI.TBOX.right - wImageAreaMin) / 2;
                                if (fs > 10)
                                    left =
                                        x < rSide
                                            ? Math.max(left, PVI.TBOX.left)
                                            : Math.min(left, PVI.TBOX.right - wImageAreaMin);
                            } else {
                                top = (PVI.TBOX.top + PVI.TBOX.bottom - hImageWinMin) / 2;
                                if (fs < 0.1)
                                    top =
                                        y < bSide
                                            ? Math.max(top, PVI.TBOX.top)
                                            : Math.min(top, PVI.TBOX.bottom - hImageWinMin);
                            }
                        }
                        break;
                    case 4: // cursor at pop-up center
                        left = x - wImageAreaMin / 2;
                        top = y - hImageWinMin / 2;
                        wImageWinMin = false;
                        break;
                    default: // cursor at pop-up corner
                        hImageAreaMin = null;
                        left = x - (x < rSide ? Math.max(0, wImageAreaMin - rSide) : wImageAreaMin);
                        top = y - (y < bSide ? Math.max(0, hImageWinMin - bSide) : hImageWinMin);
                }
                if (wImageWinMin)
                    if (hImageAreaMin || lrMax < wImageAreaMin || winH < hImageWinMin) {
                        hImageAreaMin = 0;
                        if (wImageWinMin > hImageAreaMin) {
                            wImageWinMin -= hImageAreaMin;
                            top += y < bSide ? wImageWinMin : -wImageWinMin;
                        }
                    } else {
                        hImageAreaMin = 0;
                        if (wImageWinMin > hImageAreaMin) {
                            wImageWinMin -= hImageAreaMin;
                            left += x < rSide ? wImageWinMin : -wImageWinMin;
                        }
                    }
                left = left < 0 ? 0 : left > winW - wImageAreaMin ? winW - wImageAreaMin : left;
                top = top < 0 ? 0 : top > winH - hImageWinMin ? winH - hImageWinMin : top;
                if (cap_size && !cfg.hz.capPos) top += cap_size;
                if (rot) {
                    rot = w;
                    w = h;
                    h = rot;
                    rot = (wImageAreaMin - hImageWinMin) / 2;
                    left += rot;
                    top -= rot;
                }
                PVI.DIV.style.width = Math.floor(w) + "px";
                PVI.DIV.style.height = Math.ceil(h) + "px";
                PVI.updateCaption();
            } else {
                if (cfg.hz.placement === 1) {
                    left = cfg.hz.minPopupDistance;
                    top = PVI.wh.ldrH / 2;
                } else {
                    left = 13;
                    top = y < bSide ? -13 : PVI.wh.ldrH + 13;
                }
                left = x - (x < rSide ? -left : PVI.wh.ldrW + left);
                top = y - top;
            }
            if (left !== undefined) {
                PVI.BOX.style.left = Math.floor(left) + "px";
                PVI.BOX.style.top = Math.floor(top) + "px";
            }
            PVI.showHVR();
            PVI.setCursorHint();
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
            if (PVI.iFrame) {
                i = PVI.TRG;
                chrome.runtime.sendMessage({
                    cmd: "from_frame",
                    src: src,
                    thumb: i.IMGS_thumb ? [i.IMGS_thumb, i.IMGS_thumb_ok] : null,
                    album: i.IMGS_album
                        ? { id: i.IMGS_album, list: PVI.cache.getAlbum(i.IMGS_album) }
                        : null,
                    caption: i.IMGS_caption,
                    x: PVI.x,
                    y: PVI.y,
                    x0: PVI.x0,
                    y0: PVI.y0,
                    tbox: PVI.TBOX
                });
                return;
            }
            PVI.timers.clear("onReady");
            PVI.create();
            PVI.DIV.classList.remove("video1", "video2");
            let videoSources = [];
            if (Array.isArray(src)) {
                if (!src.length) {
                    PVI.show("R_load");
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
                        src_HD.push(PVI.httpPrepend(entry.raw.slice(1)));
                        hdEntries.push(entry);
                    } else {
                        src_left.push(PVI.httpPrepend(entry.raw));
                        leftEntries.push(entry);
                    }
                }
                const orderedEntries = cfg.hz.hiRes
                    ? hdEntries.concat(leftEntries)
                    : leftEntries.concat(hdEntries);
                videoSources = buildVideoSources(orderedEntries, PVI.httpPrepend);
                if (!src_left.length) src_left = src_HD;
                else if (src_HD.length) {
                    PVI.TRG.IMGS_HD = cfg.hz.hiRes;
                    i = cfg.hz.hiRes ? src_left : src_HD;
                    PVI.TRG.IMGS_HD_stack = i.length > 1 ? i : i[0];
                    src_left = cfg.hz.hiRes ? src_HD : src_left;
                }
                PVI.TRG.IMGS_c_resolved = src_left;
                src = src_left[0];
                if (!src) {
                    PVI.show("R_load");
                    return;
                }
            } else {
                const entry = normalizeVideoSourceEntry(src);
                if (entry) {
                    src = entry.raw[0] === "#" ? entry.raw.slice(1) : entry.raw;
                    videoSources = buildVideoSources([entry], PVI.httpPrepend);
                } else if (src[0] === "#") {
                    src = src.slice(1);
                }
            }
            if (src[1] === "/") src = PVI.httpPrepend(src);
            if (typeof src === "string" && src.includes("&amp;")) src = src.replace(/&amp;/g, "&");
            if (rgxIsSVG.test(src)) PVI.TRG.IMGS_SVG = true;
            else delete PVI.TRG.IMGS_SVG;
            if (src === PVI.CNT.src) {
                PVI.checkContentRediness(src);
                return;
            }
            if (isVideoUrl(src)) {
                if (!PVI.VIDEOJS) PVI.show("load");
                PVI.openVideojs(src, videoSources);
                return;
            }
            PVI.PLAYER?.pause();
            PVI.onVideojsReady = null;
            if (PVI.CNT !== PVI.IMG) {
                PVI.CNT = PVI.IMG;
            }
            PVI.PREVIEW.classList.remove("show");
            PVI.CNT.loaded = PVI.TRG.IMGS_SVG || PVI.cache.isFullyLoaded(src);
            if (!PVI.TRG.IMGS_SVG && !PVI.cache.hasLoaded(src) && cfg.hz.preload === 1)
                new Image().src = src;
            if (PVI.CNT.src) {
                PVI.POSTVIEW.style.backgroundImage = `url("${encodeURI(PVI.CNT.src)}")`;
                PVI.POSTVIEW.classList.add("show");
            }
            PVI.CNT.removeAttribute("src");
            if (PVI.TRG.IMGS_SVG && !PVI.cache.getSvgSize(src)) {
                var svg = doc.createElement("img");
                svg.style.cssText = [
                    "position: fixed",
                    "visibility: hidden",
                    "max-width: 500px",
                    ""
                ].join(" !important;");
                svg.onerror = function (e) {
                    PVI.timers.clear("onReady");
                    if (svg?.parentNode) svg.parentNode.removeChild(svg);
                    svg = null;
                    if (PVI.IMG) PVI.content_onerror.call(PVI.IMG, e);
                };
                svg.src = src;
                svg.counter = 0;
                PVI.timers.setInterval(
                    "onReady",
                    function () {
                        if (svg.width || svg.counter++ > 300) {
                            var hasDims = svg.naturalWidth > 0 && svg.naturalHeight > 0;
                            PVI.timers.clear("onReady");
                            if (svg.parentNode) svg.parentNode.removeChild(svg);
                            if (hasDims) {
                                // PVI.cache.setSvgSize(src, [win.screen.width, Math.round(win.screen.width / ratio)]);
                                PVI.cache.setSvgSize(src, [svg.naturalWidth, svg.naturalHeight]);
                                PVI.IMG.src = src;
                                PVI.assign_src();
                            } else PVI.show("R_load");
                            svg = null;
                        }
                    },
                    100
                );
                doc.body.appendChild(svg);
                PVI.show("load");
                return;
            }
            PVI.CNT.src = src;
            PVI.checkContentRediness(src, !src.startsWith("data:image/"));
        },
        checkContentRediness: function (src, showLoader) {
            if (PVI.CNT.naturalWidth || (PVI.TRG.IMGS_SVG && PVI.cache.getSvgSize(src))) {
                PVI.assign_src();
                return;
            }
            if (showLoader) PVI.show("load");
            PVI.timers.setInterval(
                "onReady",
                PVI.content_onready,
                PVI.CNT === PVI.IMG ? 100 : 300
            );
        },

        content_onready: function () {
            if (!PVI.CNT || !PVI.fireHide) {
                PVI.timers.clear("onReady");
                if (!PVI.fireHide) PVI.reset();
                return;
            }
            if (PVI.CNT === PVI.VIDEOJS) {
                PVI.setPlayerNaturalSize(
                    PVI.PLAYER.videoWidth() || 640,
                    PVI.PLAYER.videoHeight() || 480
                );
                PVI.DIV.classList.add(
                    PVI.PLAYER.tech_?.src().startsWith("blob:") ? "video2" : "video1"
                );
            } else if (!PVI.IMG.naturalWidth) return;
            PVI.timers.clear("onReady");
            PVI.POSTVIEW.classList.remove("show");
            // an album step can switch between an image and a video, which turn differently
            rotate(0);
            PVI.assign_src();
        },

        content_onerror: function (e) {
            PVI.timers.clear("onReady");
            if (!PVI.TRG || (this !== PVI.CNT && this !== PVI.PLAYER)) return;
            PVI.POSTVIEW.classList.remove("show");
            var src_left;
            var t = PVI.TRG;
            var src_res_arr = t.IMGS_c_resolved;
            var src = typeof this.src === "function" ? this.src() : this.src;
            if (!src) return;
            if (typeof this.removeAttribute === "function") this.removeAttribute("src");
            do src_left = Array.isArray(src_res_arr) ? src_res_arr.shift() : null;
            while (src_left === src);
            if (!src_res_arr || !src_res_arr.length)
                if (src_left) t.IMGS_c_resolved = src_left;
                else delete t.IMGS_c_resolved;
            if (src_left && !src_left.URL) PVI.set(src_left);
            else if (t.IMGS_HD_stack) {
                src_left = t.IMGS_HD_stack;
                delete t.IMGS_HD_stack;
                delete t.IMGS_HD;
                PVI.set(src_left);
            } else if (t.IMGS_fallback_zoom) {
                PVI.set(t.IMGS_fallback_zoom);
                delete t.IMGS_fallback_zoom;
            } else {
                if (PVI.CAP) PVI.CAP.style.display = "none";
                delete t.IMGS_c_resolved;
                if (this !== PVI.PLAYER) {
                    PVI.show("R_load");
                }
            }
            console.info(`${cfg.app?.name}: Load error > ${src}`, e);
        },

        content_onload: function (e) {
            this.loaded = true;
            if (PVI.TRG) delete PVI.TRG.IMGS_c_resolved;
            if (PVI.cache.hasLoaded(this.src) && !(PVI.TRG || e).IMGS_SVG)
                PVI.cache.markLoaded(this.src);
            PVI.PREVIEW.classList.remove("show");
            PVI.POSTVIEW.classList.remove("show");
        },

        history: function (manual) {
            var url, i, n;
            if (!PVI.CNT || !PVI.TRG || chrome?.extension?.inIncognitoContext) return;
            if (manual) {
                cfg.hz.history = !cfg.hz.history;
                return;
            }
            manual = manual !== undefined;
            if (!manual && PVI.TRG.IMGS_nohistory) return;
            if (PVI.TRG.IMGS_album) {
                url = PVI.cache.getAlbum(PVI.TRG.IMGS_album);
                if (url) {
                    if (!manual && (url.in_history || (url.length > 4 && url[0] === 1))) return;
                    url.in_history = !url.in_history;
                }
            }
            n = PVI.TRG;
            i = 0;
            do {
                if (n.localName !== "a") continue;
                url = n.href;
                if (url && url.baseVal) url = url.baseVal;
                break;
            } while (++i < 5 && (n = n.parentNode) && n.nodeType === 1);
            if (url) Port.send({ cmd: "history", url: url, manual: manual });
        },

        HD_cursor: function (reset) {
            if (!PVI.TRG || (!reset && (cfg.hz.capWH || PVI.TRG.IMGS_HD === undefined))) return;
            if (reset) {
                if (PVI.DIV) PVI.DIV.style.cursor = "";
                if (PVI.lastTRGStyle.cursor !== null) {
                    PVI.TRG.style.cursor = PVI.lastTRGStyle.cursor;
                    PVI.lastTRGStyle.cursor = null;
                }
            } else {
                if (PVI.lastTRGStyle.cursor === null)
                    PVI.lastTRGStyle.cursor = PVI.TRG.style.cursor;
                PVI.DIV.style.cursor = PVI.TRG.style.cursor = "crosshair";
            }
        },

        isEnlargeable: function (img, oImg, isOverflow) {
            if (!img) return true;
            if (PVI.CNT && PVI.CNT !== PVI.IMG) return true;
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
            PVI.resetNode(PVI.TRG);
            PVI.TRG.IMGS_c = true;
            PVI.reset();
            if (!cfg.hz.markOnHovered) return;
            if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                PVI.lastTRGStyle.cursor = PVI.TRG.style.cursor;
                PVI.TRG.style.cursor = "not-allowed";
                return;
            }
            if (PVI.lastTRGStyle.outline === null) PVI.lastTRGStyle.outline = PVI.TRG.style.outline;
            PVI.lastScrollTRG = PVI.TRG;
            PVI.TRG.style.outline = "1px solid purple";
        },

        assign_src: function () {
            if (!PVI.TRG || PVI.switchToHiResInFZ()) return;
            if (!PVI.TRG.IMGS_SVG) {
                if (
                    PVI.TRG !== PVI.HLP &&
                    PVI.TRG.IMGS_thumb &&
                    !PVI.isEnlargeable(PVI.TRG, PVI.IMG)
                ) {
                    if (PVI.TRG.IMGS_HD_stack && !PVI.TRG.IMGS_HD) {
                        PVI.show("load");
                        PVI.hiResToggle();
                        return;
                    }
                    if (!PVI.TRG.IMGS_fallback_zoom) {
                        PVI.not_enlargeable();
                        return;
                    }
                    PVI.TRG.IMGS_thumb = false;
                }
                if (PVI.CNT === PVI.IMG && !PVI.IMG.loaded && PVI.TRG.IMGS_thumb !== false) {
                    var inner_thumb, w, h;
                    if (PVI.TRG.IMGS_album) {
                        const album = PVI.cache.getAlbum(PVI.TRG.IMGS_album) || [];
                        const thumb = album[album[0]]?.[2];
                        if (thumb && thumb !== PVI.IMG.src) {
                            PVI.TRG.IMGS_thumb = thumb;
                            PVI.TRG.IMGS_thumb_ok = true;
                        } else {
                            delete PVI.TRG.IMGS_thumb;
                            delete PVI.TRG.IMGS_thumb_ok;
                            PVI.PREVIEW.classList.remove("show");
                        }
                    } else if (typeof PVI.TRG.IMGS_thumb !== "string") {
                        PVI.TRG.IMGS_thumb = PVI.TRG?.src || PVI.TRG?.IMGS_MEDIA?.src || null;
                        if (!PVI.TRG.IMGS_thumb && PVI.TRG.childElementCount) {
                            inner_thumb = PVI.TRG.querySelector("img[src]");
                            if (inner_thumb) PVI.TRG.IMGS_thumb = inner_thumb.src;
                        }
                    }
                    if (PVI.TRG.IMGS_thumb === PVI.IMG.src) {
                        delete PVI.TRG.IMGS_thumb;
                        delete PVI.TRG.IMGS_thumb_ok;
                    } else if (PVI.TRG.IMGS_thumb) {
                        w = true;
                        if (!PVI.TRG.IMGS_thumb_ok) {
                            const thumb = inner_thumb || PVI.TRG;
                            w = thumb.naturalWidth || thumb.clientWidth;
                            h = thumb.naturalHeight || thumb.clientHeight;
                            PVI.TRG.IMGS_thumb_ok =
                                Math.abs(PVI.IMG.naturalWidth / PVI.IMG.naturalHeight - w / h) <=
                                0.2;
                            w =
                                (w < 1024 || h < 1024) &&
                                w < PVI.IMG.naturalWidth &&
                                h < PVI.IMG.naturalHeight;
                        }
                        if (w && PVI.TRG.IMGS_thumb_ok) {
                            PVI.PREVIEW.style.backgroundImage = `url("${encodeURI(PVI.TRG.IMGS_thumb)}")`;
                            PVI.PREVIEW.classList.add("show");
                        }
                        delete PVI.TRG.IMGS_thumb;
                        delete PVI.TRG.IMGS_thumb_ok;
                    }
                }
            }
            delete PVI.TRG.IMGS_c_resolved;
            PVI.TRG.IMGS_c = PVI.CNT === PVI.VIDEOJS ? PVI.VIDEOJS.IMGS_src : PVI.CNT.src;
            if (!PVI.TRG.IMGS_SVG) PVI.cache.markSeen(PVI.IMG.src);
            PVI.show(true);
            PVI.HD_cursor(PVI.TRG.IMGS_HD !== false);
            if (cfg.hz.history) PVI.history();
            if (!PVI.fullZm && PVI.anim.maxDelay && PVI.TRG.IMGS_album)
                PVI.timers.setTimeout(
                    "no_anim_in_album",
                    function () {
                        PVI.DIV.style.transition = PVI.anim.css;
                    },
                    100
                );
        },

        hide: function (e) {
            PVI.HD_cursor(true);
            PVI.fireHide = false;
            if (PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "from_frame", hide: true });
                return;
            } else win.removeEventListener("mousemove", PVI.m_move, true);
            if (PVI.state < 3 || PVI.LDR_msg || PVI.state === null) {
                if (PVI.state >= 2) PVI.reset();
                return;
            }
            if (PVI.fullZm) {
                if (!cfg.hz.waitHide) PVI.hideTime = Date.now();
                PVI.reset();
                return;
            }
            PVI.setState(2);
            PVI.LDR.classList.remove("show");
            PVI.CUR.classList.remove("show");
            PVI.DIV.classList.remove("show");
            PVI.timers.setTimeout("anim_end", PVI.reset, PVI.anim.maxDelay, null, e.relatedTarget);
        },

        reset: function (preventImmediateHover, target, buble = true) {
            if (!PVI.DIV) return;
            if (PVI.iFrame && buble) chrome.runtime.sendMessage({ cmd: "from_frame", reset: true });
            if (PVI.state > 0) win.removeEventListener("mousemove", PVI.m_move, true);
            PVI.node = null;
            PVI.LDR_msg = null;
            win.removeEventListener("wheel", PVI.onWheel, true);
            if (doc.fullscreenElement) doc.exitFullscreen();

            if (wheelRAF) {
                cancelAnimationFrame(wheelRAF);
                wheelRAF = null;
            }
            wheelDeltaAccum = 0;
            albumDeltaAccum = 0;
            clearTimeout(albumDeltaTimer);

            PVI.LDR.classList.remove("show");
            PVI.CUR.classList.remove("show");
            PVI.DIV.classList.remove("show");
            PVI.DIV.classList.remove("video1", "video2", "album");
            if (PVI.CNT === PVI.IMG) PVI.CNT.removeAttribute("src");
            PVI.TBAR.style.display = "";
            PVI.PLAYER?.pause();
            PVI.PLAYER?.poster("");
            if (PVI.PLAYER) {
                PVI.PLAYER._qualitySwitch = null;
                PVI.PLAYER._manualSources = [];
            }
            PVI.manualQualityBtn?.setSources([], null);
            if (PVI.VIDEOJS) PVI.VIDEOJS.IMGS_src = undefined;
            if (PVI.anim.left || PVI.anim.top) PVI.DIV.style.left = PVI.DIV.style.top = "auto";
            if (PVI.CAP) {
                PVI.CAP.style.display = "none";
                PVI.CAP.children[0].style.display = "none";
                PVI.CAP_TIME.style.display = "none";
            }
            for (const picture of [PVI.IMG, PVI.VID]) {
                if (!picture.scale) continue;
                delete picture.scale;
                picture.style.transform = "";
            }
            if (PVI.VIDEOJS) PVI.VIDEOJS.dataset.rotate = "";
            PVI.CNT.filename = PVI.VID.filename = PVI.IMG.filename = undefined;

            PVI.DIV.curdeg = 0;
            PVI.DIV.style.transform = "";
            PVI.DIV.dataset.rotate = "";
            PVI.DIV.classList.remove("fz", "fz1", "fz2", "dragging");
            doc.documentElement.classList.remove("imagus-fz");
            PVI.fzDefaultSuspended = false;
            PVI.pauseIsDown = 0;
            win.removeEventListener("keyup", PVI.keyup_pause, true);
            PVI.HD_cursor(true);
            if (PVI.fullZm) {
                PVI.fullZm = false;
                PVI.hideTime = null;
                win.removeEventListener("click", PVI.fzClickAct, true);
                win.removeEventListener("mouseup", PVI.fzDragEnd, true);
                doc.addEventListener("wheel", PVI.onPageScroll, { capture: true, passive: true });
                doc.documentElement.addEventListener("mouseleave", PVI.m_leave);
            }
            if (preventImmediateHover) {
                PVI.lastScrollTRG = PVI.TRG;
                PVI.onPageScroll();
            }
            PVI.showHVR(false, target);
            PVI.setCursor();
            PVI.gallery(0);
            PVI.setState(1);

            if (!PVI.iFrame) {
                chrome.runtime.sendMessage({ cmd: "to_frame", reset: true });
            }
        },

        onVisibilityChange: function (e) {
            if (doc.hidden) {
                PVI.setCursorHint(false);
                if (!PVI.fullZm && PVI.fireHide) PVI.m_over({ relatedTarget: PVI.TRG });
            } else if (!PVI.fullZm) {
                releaseFreeze(e);
            }
        },
        // A lone modifier bound as a shortcut (the chord "shift", say) runs when it's tapped:
        // pressed and released with no other key, click, or wheel input in between.  That keeps it
        // working as a modifier for every other shortcut, click, and wheel action.  The activation
        // trigger can't be tapped this way, since holding it already means something.  In an
        // iframe, the tap is tracked in the frame (where its clicks and wheel input happen), and
        // only a completed tap's release is forwarded to the top frame, which runs the action.
        tbarClick: function (e) {
            const action = e.target.closest("[data-action]")?.dataset?.action;
            if (e.type === "mousedown") {
                if (e.button === 1 && action === "open") {
                    openTab(e);
                }
                return pdsp(e);
            }

            switch (action) {
                case "hide":
                    PVI.TBAR.style.display = "none";
                    break;
                case "gallery":
                    PVI.gallery();
                    break;
                case "download":
                    download();
                    break;
                case "goto":
                    PVI.runShortcutAction("album.jump");
                    break;
                case "preferences":
                    Port.send({ cmd: "options" });
                    break;
                case "rotate":
                    rotate(true);
                    break;
                case "fullscreen":
                    PVI.toggleFullscreen();
                    break;
                case "open":
                    openTab(e);
                    break;
                case "copy":
                    copyUrls(e);
                    break;
                case "copy_caption":
                    copyUrls(e, true);
                    break;
                case "copy_image":
                    copyImg();
                    break;
                default:
                    break;
            }
            pdsp(e);
        },

        onPageScroll: function (e) {
            if (e) {
                if (PVI.fullZm) return;
                if (!e.target.IMGS_ && e.target !== PVI.ROOT) {
                    if (PVI.lastScrollTRG && PVI.lastScrollTRG !== e.target) {
                        PVI.lastScrollTRG = false;
                    } else if (PVI.lastScrollTRG !== false) {
                        PVI.lastScrollTRG = e.target;
                    }
                }
            }
            if (PVI.freeze || PVI.keyup_freeze_on) return;
            if (e) {
                if (PVI.fireHide) PVI.m_over({ relatedTarget: PVI.TRG });
                savePointerPos(e);
            }
            PVI.freeze = true;
            win.addEventListener("mousemove", PVI.mover, true);
        },

        mover: function (e) {
            if (PVI.x === e.clientX && PVI.y === e.clientY) return;
            win.removeEventListener("mousemove", PVI.mover, true);
            if (PVI.keyup_freeze_on) {
                PVI.lastScrollTRG = null;
                return;
            }
            if (PVI.freeze === true) PVI.freeze = !isDisabled();
            if (PVI.lastScrollTRG !== e.target) {
                PVI.hideTime -= 1e3;
                PVI.m_over(e);
            }
            PVI.lastScrollTRG = null;
        },

        /**
         * returns:
         *   0 - should not scroll
         *   1 - should scroll album
         *   2 - should scroll video
         */
        shouldScroll: function (e, target) {
            const gap = 100;
            let x = e?.clientX ?? PVI.x;
            let y = e?.clientY ?? PVI.y;
            target ||= e?.target;
            const isScroll =
                PVI.TRG &&
                cfg.hz.pileWheel &&
                !e?.altKey &&
                (!PVI.fullZm ||
                    e?.shiftKey ||
                    x < gap ||
                    y < gap ||
                    win.innerWidth - x < gap ||
                    win.innerHeight - y < gap ||
                    (target && !PVI.DIV.contains(target)));
            if (
                PVI.isVideo() &&
                (e?.ctrlKey ||
                    (!PVI.TRG?.IMGS_album && !cfg.hz.scrollVideoWithCtrl && isScroll) ||
                    (target?.closest?.(".vjs-progress-control, .vjs-volume-panel") &&
                        !e?.shiftKey &&
                        !e?.altKey))
            ) {
                return 2;
            }

            if (PVI.TRG?.IMGS_album && isScroll) return 1;

            return 0;
        },

        isVideo: function () {
            return PVI.CNT === PVI.VID || PVI.CNT === PVI.VIDEOJS;
        },

        isFullscreenVideo: function () {
            return (
                PVI.isVideo() &&
                !!(
                    win.fullScreen ||
                    doc.fullscreenElement ||
                    (topWinW === win.screen.width && topWinH === win.screen.height)
                )
            );
        },

        // The flags that `when` expressions in common/keybindings.js test.
        onWheel: function (e) {
            PVI.lastEvent = e;
            if (e.clientX >= winW || e.clientY >= winH || PVI.state < 0) return;
            const target =
                PVI.ROOT.shadowRoot.elementsFromPoint?.(e.clientX, e.clientY)?.[0] ||
                doc.elementsFromPoint(e.clientX, e.clientY)?.[0];
            // const target = getElementsFromPoint(e.clientX, e.clientY)?.[0];
            if (!target) return;

            if (
                PVI.DIV.contains(target) &&
                target.closest(".imagus-sidebar, .vjs-control-bar") &&
                !target.closest(".vjs-progress-control, .vjs-volume-panel")
            ) {
                return;
            }

            var d = cfg.hz.scrollDelay;
            if (PVI.state > 2 && d >= 20)
                if (e.timeStamp - (PVI.lastScrollTime || 0) < d) d = null;
                else PVI.lastScrollTime = e.timeStamp;

            const scroll = PVI.shouldScroll(e, target);
            if (scroll === 2) {
                pdsp(e);
                if (e.timeStamp - lastZoomScrollTime < 500) {
                    return;
                }
                let wheelDown = cfg.hz.invertWheel ? e.deltaY < 0 : e.deltaY > 0;
                if (target.closest(".vjs-volume-panel")) {
                    if (cfg.hz.mediaVolOrient === "vertical" && !cfg.hz.invertWheel)
                        wheelDown = !wheelDown;
                    PVI.runShortcutAction(wheelDown ? "media.volumeUp" : "media.volumeDown");
                } else if (PVI.state === 4) {
                    PVI.runShortcutAction(wheelDown ? "media.forward" : "media.back");
                }
                return;
            } else if (PVI.galleryState === 2 && PVI.GLR.contains(target) && e.ctrlKey) {
                pdsp(e);
                cfg.hz.galleryGridSize = Math.round(
                    cfg.hz.galleryGridSize * (e.deltaY < 0 ? 1.25 : 1 / 1.25)
                );
                Port.send({
                    cmd: "savePrefs",
                    prefs: { hz: { galleryGridSize: cfg.hz.galleryGridSize } }
                });
                PVI.gallery(2);
                return;
            } else if (PVI.galleryState === 2 && PVI.GLR.contains(target) && !e.altKey) {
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
                            PVI.album(albumDeltaAccum > 0 ? 1 : -1, true);
                            albumDeltaAccum = 0;
                        }
                    } else {
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            d = (e.deltaX || -e.wheelDeltaX) > 0;
                        } else d = (e.deltaY || -e.wheelDelta) > 0;
                        PVI.album(d ? 1 : -1, true);
                    }
                }
                pdsp(e);
                return;
            } else if (PVI.fullZm) {
                if (d !== null) {
                    lastZoomScrollTime = e.timeStamp;
                    const xy_img = PVI.DIV.contains(target) ? [e.clientX, e.clientY] : [];
                    wheelLastXY = PVI.fullZm > 1 ? xy_img : null;

                    if (cfg.hz.smoothScroll) {
                        wheelDeltaAccum += e.deltaY || -e.wheelDelta || 0;
                        if (!wheelRAF) {
                            wheelRAF = requestAnimationFrame(applyAccumulatedZoom);
                        }
                    } else {
                        PVI.resize((e.deltaY || -e.wheelDelta) > 0 ? "-" : "+", xy_img);
                    }
                }
                pdsp(e);
                return;
            }
            PVI.lastScrollTRG = PVI.TRG;
            PVI.reset();
        },

        setCursor: function (cursor) {
            doc.documentElement.style.setProperty("cursor", cursor || "", "important");
            PVI.DIV.style.setProperty("cursor", cursor || "");
        },

        setCursorHint: function (e, target, state) {
            const cursorHintsEnabled =
                state === "zoom" ? cfg?.hz?.cursorHintsOnHovered : cfg?.hz?.cursorHints;
            if (!cursorHintsEnabled || e === false || target?.nodeName === "IFRAME") {
                PVI.CUR?.classList.remove("show");
                if (PVI.CUR) PVI.CUR.textContent = "";
                return;
            }
            PVI.create();
            if (!PVI.CUR) return;

            const x = e?.clientX !== undefined ? e.clientX : PVI.x;
            const y = e?.clientY !== undefined ? e.clientY : PVI.y;
            if (x === undefined || y === undefined || x < 0 || x >= winW || y < 0 || y >= winH) {
                PVI.CUR.classList.remove("show");
                return;
            }

            e = e?.type ? e : PVI.lastEvent;
            target ||= getElementFromPoint(x, y) || e?.target;
            const isTrgHover =
                state === "zoom" || (!PVI.fullZm && PVI.lastTRGStyle.cursor !== null);
            if (
                (!isTrgHover && PVI.state < 4) ||
                (target && win.getComputedStyle(target)?.cursor === "none")
            ) {
                PVI.CUR.classList.remove("show");
                return;
            }

            if (isTrgHover && PVI.state < 4) {
                PVI.CUR.classList.remove("scroll", "scroll-h", "zoom", "hover", "key");
                if (cfg.hz.actTrigger === "m2" && !isDisabled()) {
                    PVI.CUR.classList.add("mouse", "show");
                } else {
                    PVI.CUR.classList.remove("mouse");
                    if (["shift", "ctrl", "alt"].includes(cfg.hz.actTrigger) && !isDisabled()) {
                        PVI.CUR.dataset.content =
                            cfg.hz.actTrigger[0].toUpperCase() + cfg.hz.actTrigger.slice(1);
                        PVI.CUR.classList.add("key", "show");
                    } else if (!PVI.CUR.classList.contains("hover")) {
                        PVI.CUR.style.setProperty(
                            "--imagus-hover-duration",
                            `${Math.max(cfg.hz.delay || 300, 50)}ms`
                        );
                        PVI.CUR.classList.add("hover");
                    }
                    if (!PVI.CUR.classList.contains("key")) PVI.CUR.classList.add("show");
                }
            } else {
                const scroll = PVI.shouldScroll(e, target);
                if (scroll === 0 && !PVI.fullZm) {
                    PVI.CUR.classList.remove("show");
                    return;
                }
                const isControlBar =
                    target?.closest?.(".imagus-sidebar, .vjs-control-bar") &&
                    !target?.closest?.(".vjs-progress-control, .vjs-volume-panel");
                const isGallery = PVI.galleryState === 2 && PVI.GLR.contains(target) && !e?.altKey;
                const isDragging = PVI.DIV.classList.contains("dragging");

                if (!isGallery && !isDragging && !isControlBar) {
                    PVI.CUR.classList.remove("hover", "mouse", "key");
                    PVI.CUR.classList.toggle("scroll", scroll === 1);
                    PVI.CUR.classList.toggle("scroll-h", scroll === 2);
                    PVI.CUR.classList.toggle("zoom", scroll === 0 && !!PVI.fullZm);
                    PVI.CUR.classList.toggle("show", scroll > 0 || !!PVI.fullZm);
                } else {
                    PVI.CUR.classList.remove("show");
                }
            }

            const hoverHint =
                PVI.CUR.classList.contains("mouse") ||
                PVI.CUR.classList.contains("hover") ||
                PVI.CUR.classList.contains("key");
            const rSide = winW - x;
            const bSide = winH - y;
            if (hoverHint) {
                // we to align centers of the hint and the loader
                let left, top;
                if (cfg.hz.placement === 1) {
                    left = cfg.hz.minPopupDistance;
                    top = PVI.wh.ldrH / 2;
                } else {
                    left = 13;
                    top = y < bSide ? -13 : PVI.wh.ldrH + 13;
                }
                left = x - (x < rSide ? -left : PVI.wh.ldrW + left);
                top = y - top;
                PVI.CUR.style.left = left + (PVI.wh.ldrW - PVI.wh.curW) / 2 + "px";
                PVI.CUR.style.top = top + (PVI.wh.ldrH - PVI.wh.curH) / 2 + "px";
            } else {
                PVI.CUR.style.left =
                    (x + PVI.wh.curW + 10 <= winW ? x + 10 : x - PVI.wh.curW - 0) + "px";
                PVI.CUR.style.top = Math.max(0, Math.min(y, winH - PVI.wh.curH)) + "px";
            }
        },

        m_leave: function (e) {
            PVI.setCursorHint(false);
            if (PVI.fullZm || !PVI.fireHide || e?.relatedTarget || PVI.iFrame) return;
            if (PVI.x === e.clientX && PVI.y === e.clientY) return;
            PVI.m_over({ relatedTarget: PVI.TRG, clientX: e.clientX, clientY: e.clientY });
        },

        m_over: function (e) {
            if (
                (isDisabled() && (PVI.freeze || e[cfg._freezeTriggerEventKey])) ||
                PVI.state < 0 ||
                PVI.fullZm ||
                (doc.fullscreenElement && doc.fullscreenElement !== PVI.ROOT)
            ) {
                return;
            }

            var src, trg, cache;
            var isFrozen = PVI.freeze && !isDisabled() && !e[cfg._freezeTriggerEventKey];

            if (e.target === PVI.ROOT) return;

            if (PVI.fireHide) {
                // Coming off the pop-up back onto its element changes nothing, but coming off it onto
                // another element is a move like any other.
                const isFromPopup = e.relatedTarget === PVI.ROOT || (e.relatedTarget || e).IMGS_;
                if (e.target && (e.target.IMGS_ || (isFromPopup && e.target === PVI.TRG))) return;
                // A change under a still pointer (the page replacing the element there or sliding another one
                // under it, or the pop-up resizing off it) leaves a pop-up alone, so it stays on what the user
                // pointed at until the pointer moves.  Without a pop-up, the same change (e.g., the page
                // scrolling) moves the hover mark to the element now under the pointer.
                if (
                    PVI.state > 2 &&
                    e.type === "mouseover" &&
                    e.clientX === PVI.x &&
                    e.clientY === PVI.y
                )
                    return;
                if (PVI.CAP) {
                    PVI.CAP.style.display = "none";
                    PVI.CAP.children[0].style.display = "none";
                    PVI.CAP_TIME.style.display = "none";
                }
                PVI.timers.clear("preview");
                PVI.timers.clear("onReady");
                PVI.timers.clear("resolver");
                if (e.relatedTarget) {
                    PVI.showHVR(false, e.relatedTarget);
                    PVI.setCursorHint(false);
                    // the hover marks are on the pop-up's element, which the pointer may have left by
                    // way of the pop-up
                    const markedElement = PVI.TRG ?? e.relatedTarget;
                    const ls = PVI.lastTRGStyle;
                    if (ls.outline !== null) {
                        markedElement.style.outline = ls.outline;
                        ls.outline = null;
                    }
                    if (ls.cursor !== null) {
                        markedElement.style.cursor = ls.cursor;
                        ls.cursor = null;
                    }
                }
                if (PVI.nodeToReset) {
                    PVI.resetNode(PVI.nodeToReset);
                    PVI.nodeToReset = null;
                }
                if (PVI.TRG) {
                    if (PVI.DIV)
                        if (PVI.timers.has("no_anim_in_album")) {
                            PVI.timers.clear("no_anim_in_album");
                            PVI.DIV.style.transition = PVI.anim.css;
                        }
                    if (PVI.TRG?.IMGS_title) {
                        PVI.TRG.title = PVI.TRG.IMGS_title;
                        PVI.TRG.IMGS_title = null;
                    }
                    PVI.TRG = null;
                }
                if (PVI.hideTime === 0 && PVI.state < 3) PVI.hideTime = Date.now();
                if (!e.target) {
                    PVI.hide(e);
                    return;
                }
            }

            trg = e.target;
            if (trg.IMGS_c === true || trg.IMGS_m_over) {
                if (PVI.fireHide) PVI.hide(e);
                PVI.showHVR(false);
                return;
            }

            if (
                e.target?.clientWidth > topWinW * 0.8 &&
                e.target?.clientHeight > topWinH * 0.8 &&
                !e.target.shadowRoot
            ) {
                if (PVI.fireHide) PVI.hide(e);
                return;
            }
            if (trg.IMGS_c && trg.IMGS_c !== true) {
                cache = trg.IMGS_c;
            }
            if (!cache)
                if (trg.IMGS_c_resolved) src = trg.IMGS_c_resolved;
                else PVI.TRG = trg;
            if (cache || src || (src = PVI.find(trg, e.clientX, e.clientY)) || src === null) {
                if (src === 1) src = false;
                PVI.timers.clear("preview");
                if (!cfg.hz.waitHide) PVI.timers.clear("anim_end");
                if (!PVI.iFrame) win.addEventListener("mousemove", PVI.m_move, true);
                if (!cache && src && !trg.IMGS_c_resolved) {
                    if (cfg.hz.preload === 2 && !PVI.cache.hasLoaded(src)) PVI._preload(src);
                    trg.IMGS_c_resolved = src;
                }
                PVI.TRG = trg;
                PVI.SRC = cache || src;
                savePointerPos(e);
                if (
                    !isFrozen &&
                    (!cfg.hz.waitHide || cfg.hz.delay < 15) &&
                    ((PVI.fireHide && PVI.state > 2) ||
                        PVI.state === 2 ||
                        (PVI.hideTime && Date.now() - PVI.hideTime < 200))
                ) {
                    if (PVI.hideTime) PVI.hideTime = 0;
                    PVI.fireHide = 1;
                    PVI.load(PVI.SRC);
                    return;
                }
                if (PVI.fireHide && PVI.state > 2 && (cfg.hz.waitHide || !isDisabled())) {
                    PVI.hide(e);
                    if (!PVI.anim.maxDelay && !PVI.iFrame)
                        win.addEventListener("mousemove", PVI.m_move, true);
                    if (PVI.hideTime) PVI.hideTime = 0;
                }
                PVI.fireHide = true;
                if (cfg.hz.markOnHovered && (isFrozen || cfg.hz.delay >= 25)) {
                    if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                        PVI.lastTRGStyle.cursor = trg.style.cursor;
                        if (cfg.hz.cursorHintsOnHovered) {
                            PVI.setCursorHint(e, null, "zoom");
                        } else {
                            trg.style.cursor = "zoom-in";
                        }
                    }
                    if (cfg.hz.markOnHovered === "styled" || cfg.hz.markOnHovered === "both") {
                        PVI.showHVR(true);
                    }
                }
                if (isFrozen) {
                    PVI.timers.clear("resolver");
                    return;
                }
                enableUntilPageReload();
                var delay =
                    (PVI.state === 2 || PVI.hideTime) && cfg.hz.waitHide
                        ? Math.max(PVI.anim.maxDelay, cfg.hz.delay)
                        : cfg.hz.delay;
                if (delay) PVI.timers.setTimeout("preview", PVI.load, delay);
                else PVI.load(PVI.SRC);
            } else if (trg.shadowRoot) {
                if (!trg.IMGS_m_over) {
                    trg.shadowRoot.addEventListener("mouseover", PVI.m_over, true);
                    trg.IMGS_m_over = true;
                }
            } else {
                trg.IMGS_c = true;
                PVI.TRG = null;
                if (PVI.fireHide) PVI.hide(e);
                PVI.showHVR(false);
            }
        },

        showHVR: function (visible = true, target) {
            PVI.create();
            if (!PVI.HVR) return;
            PVI.timers.clear("hvr_hide");
            if (!visible) {
                if (
                    PVI.HVR?.style.opacity !== "0" &&
                    (!target || !PVI.TRG || target === PVI.TRG || PVI.ROOT.contains(target))
                ) {
                    PVI.timers.setTimeout(
                        "hvr_hide",
                        () => {
                            PVI.HVR.style.opacity = "0";
                        },
                        0
                    );
                }
                return;
            }
            if (
                !PVI.TRG ||
                !PVI.TRG.isConnected ||
                (cfg.hz.markOnHovered !== "styled" && cfg.hz.markOnHovered !== "both")
            )
                return;
            PVI.HVR.TRG = PVI.TRG;
            PVI.placeHVR();
            const style = win.getComputedStyle(PVI.TRG);
            PVI.HVR.style.borderTopLeftRadius =
                (parseInt(style.borderTopLeftRadius, 10) || 2) + "px";
            PVI.HVR.style.borderTopRightRadius =
                (parseInt(style.borderTopRightRadius, 10) || 2) + "px";
            PVI.HVR.style.borderBottomLeftRadius =
                (parseInt(style.borderBottomLeftRadius, 10) || 2) + "px";
            PVI.HVR.style.borderBottomRightRadius =
                (parseInt(style.borderBottomRightRadius, 10) || 2) + "px";
            PVI.HVR.style.display = "block";
            PVI.HVR.style.opacity = "1";
            // scroll events don't bubble, so capturing them catches scrolling containers, too
            win.addEventListener("scroll", PVI.followHVR, { capture: true, passive: true });
        },

        // Sizes and places the hover mark over its element, unless the page has removed it.
        placeHVR: function () {
            if (!PVI.HVR.TRG?.isConnected) return;
            const rect = PVI.HVR.TRG.getBoundingClientRect();
            PVI.HVR.style.width = rect.width + "px";
            PVI.HVR.style.height = rect.height + "px";
            PVI.HVR.style.left = rect.x + "px";
            PVI.HVR.style.top = rect.y + "px";
        },

        // Keeps the hover mark on its element while the page, or a container in it, scrolls.  Until
        // the pointer moves again, the mark jumps instead of gliding, so it neither trails its element
        // nor slides in from far away when the scroll brings another element under the pointer.
        followHVR: function () {
            // a hidden mark that has finished fading out has nothing left to follow
            if (
                !PVI.HVR ||
                (PVI.HVR.style.opacity === "0" && win.getComputedStyle(PVI.HVR).opacity === "0")
            ) {
                win.removeEventListener("scroll", PVI.followHVR, true);
                return;
            }
            if (!hoverMarkScrollPointer) {
                hoverMarkScrollPointer = { x: PVI.x, y: PVI.y };
                PVI.HVR.classList.add("scrolled");
                win.addEventListener("mousemove", PVI.releaseHVR, { capture: true, passive: true });
            }
            if (hoverMarkFrame) return;
            hoverMarkFrame = win.requestAnimationFrame(function () {
                hoverMarkFrame = null;
                PVI.placeHVR();
            });
        },

        // Lets the hover mark glide between elements again once the pointer moves.
        releaseHVR: function (e) {
            if (e.clientX === hoverMarkScrollPointer.x && e.clientY === hoverMarkScrollPointer.y)
                return;
            hoverMarkScrollPointer = null;
            PVI.HVR?.classList.remove("scrolled");
            win.removeEventListener("mousemove", PVI.releaseHVR, true);
        },

        load: function (src) {
            if ((cfg.hz.waitHide || !isDisabled()) && PVI.anim.maxDelay && !PVI.iFrame)
                win.addEventListener("mousemove", PVI.m_move, true);
            if (!PVI.TRG) return;
            if (src === undefined) src = (cfg.hz.delayOnIdle && PVI.TRG.IMGS_c_resolved) || PVI.SRC;
            if (PVI.SRC !== undefined) PVI.SRC = undefined;
            PVI.TBOX = (PVI.TRG.IMGS_overflowParent || PVI.TRG).getBoundingClientRect();
            PVI.TBOX.Left = PVI.TBOX.left + win.pageXOffset;
            PVI.TBOX.Right = PVI.TBOX.Left + PVI.TBOX.width;
            PVI.TBOX.Top = PVI.TBOX.top + win.pageYOffset;
            PVI.TBOX.Bottom = PVI.TBOX.Top + PVI.TBOX.height;

            if (
                (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") &&
                PVI.lastTRGStyle.cursor !== null
            ) {
                if (PVI.DIV) PVI.DIV.style.cursor = "";
                PVI.TRG.style.cursor = PVI.lastTRGStyle.cursor;
                PVI.lastTRGStyle.cursor = null;
                PVI.setCursorHint();
            }
            if (src === null || (src && src.params) || src === false) {
                if (
                    src === false ||
                    (src && (src = PVI.resolve(src.URL, src.params, PVI.TRG)) === 1)
                ) {
                    PVI.create();
                    PVI.show("R_js");
                    return;
                }
                if (src === false) {
                    PVI.reset();
                    return;
                }
                if (src === null) {
                    if (PVI.state < 4 || !PVI.TRG.IMGS_c) {
                        if (PVI.state > 3) PVI.IMG.removeAttribute("src");
                        PVI.create();
                        PVI.show("res");
                    }
                    return;
                }
            }
            if (PVI.TRG.IMGS_album) {
                const idx = PVI.TRG.IMGS_album_idx ?? PVI.cache.getAlbum(PVI.TRG.IMGS_album)[0];
                PVI.album(String(idx));
                return;
            }
            PVI.set(src);
        },

        m_move: function (e, incrementalZoom) {
            if (
                (e && PVI.x === e.clientX && PVI.y === e.clientY) ||
                PVI.state < 0 ||
                (doc.fullscreenElement && doc.fullscreenElement !== PVI.ROOT)
            ) {
                return;
            }
            if (e?.type) PVI.lastEvent = e;
            rotate(0);
            let trg = e?.target;
            while (trg?.shadowRoot && trg !== PVI.TRG && e.clientX && e.clientY) {
                const newTrg = trg.shadowRoot.elementsFromPoint(e.clientX, e.clientY)?.[0];
                if (!newTrg || newTrg === trg) break;
                trg = newTrg;
            }

            if (PVI.fullZm) {
                const target =
                    PVI.ROOT.shadowRoot.elementsFromPoint(
                        e?.clientX ?? PVI.x,
                        e?.clientY ?? PVI.y
                    )?.[0] || trg;
                if (cfg.hz.cursorHints) {
                    PVI.setCursorHint(e, target);
                } else {
                    if (PVI.shouldScroll(e, target)) {
                        PVI.setCursor();
                    } else if (trg) {
                        if (PVI.fullZm !== 3) {
                            PVI.setCursor("zoom-in");
                        }
                    }
                }
                // that's keydown event
                if (trg && !e.clientX) {
                    e.preventDefault();
                    return;
                }

                var x = PVI.x,
                    y = PVI.y,
                    w,
                    h;
                if (!e) e = {};
                const rot = PVI.state === 4 && PVI.popupRotation() % 180;
                if (mdownstart === true) mdownstart = false;
                if (trg) {
                    savePointerPos(e);
                }
                if (PVI.fullZm > 1 && e[0] !== true) {
                    w = PVI.BOX.style;
                    if (PVI.fullZm === 3 && trg) {
                        x = parseFloat(w.left) - x + e.clientX;
                        y = parseFloat(w.top) - y + e.clientY;
                    } else if (e[1] !== undefined) {
                        x = parseFloat(w.left) + e[0];
                        y = parseFloat(w.top) + e[1];
                    } else x = null;
                } else {
                    if (PVI.BOX === PVI.DIV) {
                        if (PVI.TRG?.IMGS_SVG) {
                            h = PVI.cache.getSvgSize(PVI.IMG.src);
                            h = h ? h[1] / h[0] : 0;
                        }
                        w = e[2] || parseInt(PVI.DIV.style.width, 10);
                        h = parseInt(w * (h || PVI.CNT.naturalHeight / PVI.CNT.naturalWidth), 10);
                        ({ w, h } = computeFullZoomBox({
                            contentW: w,
                            contentH: h,
                            dbox: PVI.DBOX,
                            rot
                        }));
                    } else {
                        w = PVI.wh.ldrW;
                        h = PVI.wh.ldrH;
                        if (rot) [w, h] = [h, w];
                    }
                    const shift = rot ? (w - h) / 2 : 0;
                    x =
                        (w - PVI.DBOX["wpb"] > winW
                            ? -((PVI.x * (w - winW + 80)) / winW) + 40
                            : (winW - w) / 2) +
                        shift -
                        PVI.DBOX["ml"];
                    y =
                        (h - PVI.DBOX["hpb"] > winH
                            ? -((PVI.y * (h - winH + 80)) / winH) + 40
                            : (winH - h) / 2) -
                        shift -
                        PVI.DBOX["mt"] +
                        PVI.getCapHeight() / 2;
                }
                if (e[2] !== undefined) {
                    w = Math.floor(e[2]);
                    h = Math.ceil(e[3]);
                    if (PVI.fullZm === 2 && !incrementalZoom && x !== null) {
                        const { wpb, hpb, ml, mt } = PVI.DBOX;
                        const boxWidth = w + wpb;
                        const boxHeight = h + hpb;
                        const shift = rot ? (boxHeight - boxWidth) / 2 : 0;
                        const fit = (position, space) =>
                            Math.max(Math.min(position, Math.max(0, space)), Math.min(0, space));
                        x = fit(x + ml - shift, winW - (rot ? boxHeight : boxWidth)) + shift - ml;
                        y = fit(y + mt + shift, winH - (rot ? boxWidth : boxHeight)) - shift - mt;
                    }
                    PVI.BOX.style.width = w + "px";
                    PVI.BOX.style.height = h + "px";
                    PVI.updateCaption(null, w, h);
                }
                if (x !== null) {
                    PVI.BOX.style.left = Math.floor(x) + "px";
                    PVI.BOX.style.top = Math.floor(y) + "px";
                }
                return;
            }
            PVI.setCursorHint(e);
            savePointerPos(e);
            if (PVI.freeze && !isDisabled() && !e[cfg._freezeTriggerEventKey]) return;
            if (PVI.state < 3) {
                if (cfg.hz.delayOnIdle && PVI.fireHide !== 1 && PVI.state < 2) {
                    PVI.timers.clear("resolver");
                    PVI.timers.setTimeout("preview", PVI.load, cfg.hz.delay);
                }
            } else if (
                ((trg?.IMGS_ || trg === PVI.ROOT || PVI.DIV.contains(trg)) &&
                    PVI.TBOX &&
                    (PVI.TBOX.Left > e.pageX ||
                        PVI.TBOX.Right < e.pageX ||
                        PVI.TBOX.Top > e.pageY ||
                        PVI.TBOX.Bottom < e.pageY)) ||
                (!trg?.IMGS_ && trg !== PVI.ROOT && PVI.TRG !== trg && !PVI.DIV.contains(trg))
            )
                PVI.m_over({ relatedTarget: PVI.TRG, clientX: e.clientX, clientY: e.clientY });
            else if (
                cfg.hz.move &&
                PVI.state > 2 &&
                !PVI.timers.has("m_move") &&
                (PVI.state === 3 || cfg.hz.placement < 2 || cfg.hz.placement > 3)
            )
                PVI.timers.requestFrame("m_move", PVI.m_move_show, win.requestAnimationFrame);
        },

        m_move_show: function () {
            if (PVI.state > 2) PVI.show();
            PVI.timers.clear("m_move");
        },

        _preload: function (srcs) {
            if (!Array.isArray(srcs)) {
                if (typeof srcs !== "string") return;
                srcs = [srcs];
            }
            for (var i = 0, lastIdx = srcs.length - 1; i <= lastIdx; ++i) {
                var url = srcs[i];
                var isHDUrl = url[0] === "#";
                if (!((cfg.hz.hiRes && isHDUrl) || (!cfg.hz.hiRes && !isHDUrl))) {
                    if (i !== lastIdx) continue;
                    if (i !== 0) {
                        url = srcs[0];
                        isHDUrl = url[0] === "#";
                    }
                }
                if (isHDUrl) url = url.slice(1);
                if (typeof url !== "string") return;
                if (url.indexOf("&amp;") !== -1) url = url.replace(/&amp;/g, "&");
                new Image().src = url[1] === "/" ? PVI.httpPrepend(url) : url;
                return;
            }
        },

        preload: function (e) {
            if (PVI.state < 0) return;

            if (PVI.preloading) {
                if (!e || e.type !== "DOMNodeInserted") {
                    if (e === false) {
                        delete PVI.preloading;
                        doc.body.removeEventListener("DOMNodeInserted", PVI.preload, true);
                    }
                    return;
                }
            } else {
                e = null;
                PVI.preloading = [];
                doc.body.addEventListener("DOMNodeInserted", PVI.preload, true);
            }
            var nodes = (e && e.target) || doc.body;
            if (
                !nodes ||
                nodes.IMGS_ ||
                nodes.nodeType !== 1 ||
                !(nodes = nodes.querySelectorAll(
                    'img[src], :not(img)[style*="background-image"], a[href]'
                )) ||
                !nodes.length
            )
                return;
            nodes = [].slice.call(nodes);
            PVI.preloading = PVI.preloading ? PVI.preloading.concat(nodes) : PVI.preloading;
            nodes = function () {
                var node, src;
                var process_amount = 50;
                var onImgError = function () {
                    this.src = this.IMGS_src_arr.shift().replace(/^#/, "");
                    if (!this.IMGS_src_arr.length) this.onerror = null;
                };
                PVI.resolve_delay = 200;
                while ((node = PVI.preloading.shift())) {
                    if (
                        (node.nodeName.toUpperCase() === "A" && node.childElementCount) ||
                        node.IMGS_c_resolved ||
                        node.IMGS_c ||
                        typeof node.IMGS_caption === "string" ||
                        node.IMGS_thumb
                    )
                        continue;
                    if ((src = PVI.find(node))) {
                        node.IMGS_c_resolved = src;
                        if (Array.isArray(src)) {
                            var i,
                                img = new Image();
                            img.IMGS_src_arr = [];
                            for (i = 0; i < src.length; ++i) {
                                if (typeof src[i] !== "string") continue;
                                if (cfg.hz.hiRes && src[i][0] === "#")
                                    img.IMGS_src_arr.push(src[i].slice(1));
                                else if (src[i][0] !== "#") img.IMGS_src_arr.push(src[i]);
                            }
                            if (!img.IMGS_src_arr.length) continue;
                            img.onerror = onImgError;
                            img.onerror();
                        } else if (typeof src === "string" && !rgxIsSVG.test(src))
                            new Image().src = src;
                        break;
                    }
                    if (src === null || process_amount-- < 1) break;
                }
                PVI.resolve_delay = 0;
                if (PVI.preloading.length) PVI.timers.setTimeout("preload", nodes, 300);
                else PVI.timers.clear("preload");
            };
            if (PVI.timers.has("preload")) {
                PVI.timers.setTimeout("preload", nodes, 300);
            } else nodes();
        },

        onWinResize: function () {
            viewportDimensions();
            if (PVI.state < 3) return;
            if (!PVI.fullZm) {
                PVI.show();
            } else if (PVI.fullZm === 1) {
                if (PVI.resizeMode) {
                    PVI.resize(PVI.resizeMode);
                } else {
                    PVI.m_move();
                }
            }
        },

        onBlur: function () {
            PVI.setCursorHint(false);
        },

        // handle messages from iframes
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
                    PVI.runShortcutAction(d.shortcutAction, event);
                } else if (event.type === "keydown" || d.action === "key_action") {
                    PVI.key_action(event);
                } else if (event.type === "mousedown") {
                    onMouseDown(event);
                } else if (event.type === "contextmenu") {
                    onContextMenu(event);
                } else if (event.type === "keyup") {
                    PVI.keyup_modifierTap(event);
                }
                return;
            }

            if (d.message) {
                PVI.showMsg(d.message);
                return;
            }

            if (PVI.fullZm) return;

            if (d.reset) {
                PVI.reset();
                return;
            }

            PVI.create();
            PVI.fireHide = true;
            PVI.TRG = PVI.HLP;
            PVI.resetNode(PVI.TRG);
            if (d.hide) {
                PVI.hide({
                    target: PVI.TRG,
                    clientX: PVI.DIV.offsetWidth / 2 + cfg.hz.margin,
                    clientY: PVI.DIV.offsetHeight / 2 + cfg.hz.margin
                });
                return;
            }

            if (d.x !== undefined) {
                const iRect = {
                    x: d.x0 - PVI.x0 || 0,
                    y: d.y0 - PVI.y0 || 0
                };
                PVI.x = d.x + iRect.x;
                PVI.y = d.y + iRect.y;
                if (d.tbox) {
                    PVI.TBOX = {
                        left: d.tbox.left + iRect.x,
                        right: d.tbox.right + iRect.x,
                        top: d.tbox.top + iRect.y,
                        bottom: d.tbox.bottom + iRect.y
                    };
                }
            }

            if (typeof d.msg === "string") {
                PVI.show(d.msg);
                return;
            }

            if (!d.src) return;
            PVI.TRG.IMGS_caption = d.caption;
            if (d.album) {
                PVI.TRG.IMGS_album = d.album.id;
                if (!PVI.cache.hasAlbum(d.album.id)) PVI.cache.setAlbum(d.album.id, d.album.list);
                d.album = "" + PVI.cache.getAlbum(d.album.id)[0];
            }
            if (d.thumb && d.thumb[0]) {
                PVI.TRG.IMGS_thumb = d.thumb[0];
                PVI.TRG.IMGS_thumb_ok = d.thumb[1];
            }
            if (d.album) PVI.album(d.album);
            else PVI.set(d.src);
        },

        onMessage: async function (d) {
            if (!d) return;
            if (d.cmd === "resolved") {
                var trg = PVI.resolving[d.id] || PVI.TRG;
                var rule = cfg.sieve[d.params.rule.id];
                delete PVI.resolving[d.id];
                if (!d.return_url) PVI.create();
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
                                if (cfg.hz.debugRules) PVI.showMsg("❓ " + ex.message);
                                rule.res = AsyncFunction("$", `${debug}${d.params.rule.req_res}`);
                            }
                        }
                        PVI.node = trg;
                        d.m = await rule.res.call(PVI, d.params);

                        if (trg !== PVI.TRG) return;

                        if (PVI.CNT?.filename && trg) {
                            trg.IMGS_filename = PVI.CNT.filename;
                        }
                    } catch (ex) {
                        if (cfg.hz.debugRules) PVI.showMsg("❌ " + ex.message);
                        console.error(
                            cfg.app?.name + ": [rule " + d.params.rule.id + "] " + ex.message
                        );
                        if (!d.return_url && trg === PVI.TRG) PVI.show("R_js");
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
                        const ext = PVI.parseExtensionItem(trg.IMGS_ext_data);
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
                                if (PVI.cache.hasAlbum(d.params.url)) {
                                    d.m = PVI.cache.getAlbum(d.params.url);
                                    d.m = d.m[d.m[0]];
                                } else {
                                    d.idx = Math.max(1, Math.min(d.idx, d.m.length)) || 1;
                                    d.m.unshift(d.idx);
                                    PVI.cache.setAlbum(d.params.url, d.m);
                                    d.m = d.m[d.idx];
                                    d.idx += "";
                                }
                            } else d.m = d.m[0];
                        }
                        if (cfg.hz.capText && d.m[0]) {
                            if (d.m[1]) PVI.prepareCaption(trg, d.m[1]);
                            else if (/* cfg.hz.capLinkText && */ trg.IMGS_caption)
                                d.m[1] = trg.IMGS_caption;
                        } else if (d.m[0] && d.m[1]) {
                            PVI.prepareCaption(trg, d.m[1]);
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
                        d.m = PVI.find({ href: d.m, IMGS_TRG: trg });
                        if (d.m === null || d.m === 1) return d.m;
                        else if (d.m === false) {
                            if (!d.return_url) PVI.show("R_res");
                            return d.m;
                        }
                    }
                    if (d.return_url) return d.m;
                    if (trg === PVI.TRG)
                        if (trg.IMGS_album) PVI.album(d.idx || "1");
                        else PVI.set(d.m);
                    else {
                        if (cfg.hz.preload > 1 || PVI.preloading) PVI._preload(d.m);
                        trg.IMGS_c_resolved = d.m;
                    }
                } else if (d.return_url) {
                    if (PVI.TRG) delete PVI.TRG.IMGS_c_resolved;
                    return d.m;
                } else if (trg === PVI.TRG) {
                    if (trg.IMGS_fallback_zoom) {
                        PVI.set(trg.IMGS_fallback_zoom);
                        delete trg.IMGS_fallback_zoom;
                        return;
                    }
                    if (d.m === false) {
                        PVI.m_over({ relatedTarget: trg });
                        trg.IMGS_c = true;
                        delete trg.IMGS_c_resolved;
                    } else PVI.show("R_res");
                }
            } else if (d.cmd === "ignore_element") {
                let url = PVI.find(
                    PVI.TRG || PVI.contextEvent?.target,
                    PVI.contextEvent?.clientX,
                    PVI.contextEvent?.clientY,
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
                const targetToReset = PVI.contextEvent?.target || PVI.TRG;
                if (targetToReset) PVI.resetNode(targetToReset);
            } else if (d.cmd === "reinit") {
                PVI.reset();
                PVI.resetAllNodes();
                PVI.resetExtension();
                PVI.cache.clear();
                PVI.init(null, true);
                window.addEventListener("mousemove", PVI.onInitMouseMove, true);
            } else if (d.cmd === "hello") {
                PVI.init(null, true);
                PVI.init(d);
            } else if (d.cmd === "disable") {
                if (PVI.state !== -1) {
                    PVI.reset();
                    PVI.setState(-1, true);
                }
            } else if (d.cmd === "enable") {
                if (PVI.state === -1) {
                    PVI.setState(0, true);
                }
            } else if (d.cmd === "download") {
                download(d);
            } else if (d.cmd === "download_done") {
                PVI.showMsg(_("DOWNLOAD_DONE"));
            } else if (d.cmd === "download_failed") {
                PVI.showMsg(_("DOWNLOAD_FAILED"));
            } else if (d.cmd === "new_frame") {
                chrome.runtime.sendMessage({
                    cmd: "to_frame",
                    frameId: d.frameId,
                    state: PVI.state,
                    fullZm: PVI.fullZm
                });
            } else if (d.cmd === "from_frame") {
                PVI.onIframeMessage?.(d);
            } else if (d.cmd === "to_frame") {
                if (!PVI.iFrame) return;
                if (d.reset) {
                    PVI.reset(undefined, undefined, false);
                    return;
                }
                if (d.state !== undefined) PVI.setState(d.state, true);
                if (d.fullZm) PVI.fzEnable();
                else if (d.fullZm === false) PVI.fzDisable();
            }
        },

        resetExtension: function () {
            if (!PVI.EXTENSION) return;
            PVI.EXTENSION = undefined;
            for (const k of Object.keys(PVI)) {
                if (k.endsWith("_original") && typeof PVI[k] === "function") {
                    const originalKey = k.slice(0, -9);
                    if (typeof PVI[originalKey] === "function") {
                        PVI[originalKey] = PVI[k];
                        delete PVI[k];
                    }
                }
            }
        },

        init: function (e, deinit) {
            if (deinit) {
                PVI.reset();
                PVI.setState(0, true);
                if (PVI.ROOT) {
                    doc.documentElement.removeChild(PVI.ROOT);
                    PVI.ROOT =
                        PVI.BOX =
                        PVI.DIV =
                        PVI.LDR =
                        PVI.HVR =
                        PVI.CNT =
                        PVI.VID =
                        PVI.VIDEOJS =
                        PVI.IMG =
                        PVI.CAP =
                        PVI.TRG =
                        PVI.CUR =
                        PVI.PREVIEW =
                        PVI.POSTVIEW =
                            null;
                }
                PVI.lastScrollTRG = null;
            } else {
                if (PVI.iFrame === undefined) {
                    PVI.iFrame = !!e.isIframe;
                    win.addEventListener("keydown", PVI.key_action, { capture: !PVI.iFrame });
                    win.addEventListener("keyup", PVI.key_action, { capture: !PVI.iFrame });
                }

                if (e !== undefined) {
                    if (!e) {
                        PVI.initOnMouseMoveEnd();
                        return;
                    }
                    setCfg(e.prefs);
                    if (cfg && !isDisabled() && cfg.hz.actTrigger === "0") setCfg(null);
                    if (e.disabled) {
                        PVI.setState(-1, true);
                    }
                    PVI.freeze = !isDisabled();
                    if (!cfg) {
                        PVI.initOnMouseMoveEnd();
                        return;
                    }
                    cfg._freezeTriggerEventKey = cfg.hz.actTrigger.toLowerCase() + "Key";
                    PVI.convertSieveRegexes();
                    PVI.loadKeymap();
                    var pageLoaded = function () {
                        doc.removeEventListener("DOMContentLoaded", pageLoaded);
                        if (doc.body) doc.body.IMGS_c = true;
                        if (cfg.hz.preload === 3) PVI.preload();
                        PVI.create();
                    };
                    if (doc.readyState === "loading")
                        doc.addEventListener("DOMContentLoaded", pageLoaded);
                    else pageLoaded();
                } else if (!cfg?.sieve) {
                    PVI.initOnMouseMoveEnd();
                    return;
                }
                viewportDimensions();
                Port.listen(PVI.onMessage);
            }
            e = (deinit ? "remove" : "add") + "EventListener";
            doc[e]("wheel", PVI.onPageScroll, { capture: true, passive: true });
            if (!PVI.iFrame) {
                doc.documentElement[e]("mouseleave", PVI.m_leave, false);
                doc[e]("mouseleave", PVI.m_leave, false);
            }
            doc[e]("visibilitychange", PVI.onVisibilityChange, true);
            win[e]("blur", PVI.onBlur, true);
            win[e]("contextmenu", onContextMenu, true);
            win[e]("mouseover", PVI.m_over, true);
            win[e]("mousedown", onMouseDown, true);
            win[e]("mouseup", releaseFreeze, true);
            win[e]("dragend", releaseFreeze, true);
            if (!PVI.iFrame) win[e]("resize", PVI.onWinResize);
            PVI.initOnMouseMoveEnd(!!PVI.capturedMoveEvent);
            if (!win.MutationObserver) {
                PVI.attrObserver = null;
                return;
            }
            PVI.onAttrChange = null;
            if (PVI.mutObserver) {
                PVI.mutObserver.disconnect();
                PVI.mutObserver = null;
            }
            if (deinit) return;

            PVI.mutObserver = new win.MutationObserver(function (muts) {
                var i = muts.length;
                while (i--) {
                    var m = muts[i];
                    var trg = m.target;
                    var attr = m.attributeName;
                    notTRG: if (trg !== PVI.TRG) {
                        if (PVI.TRG)
                            if (trg.contains(PVI.TRG) || PVI.TRG.contains(trg)) break notTRG;
                        PVI.attrObserver(trg, attr === "style", m.oldValue);
                        continue;
                    }
                    if (attr === "title" || attr === "alt") {
                        if (trg[attr] === "") continue;
                    } else if (attr === "style") {
                        var bgImg = trg.style.backgroundImage;
                        if (!bgImg) continue;
                        if (!shouldResetForStyleChange(m.oldValue, bgImg)) continue;
                    }
                    PVI.nodeToReset = trg;
                }
            });
            PVI.mutObserverConf = {
                attributes: true,
                attributeOldValue: true,
                attributeFilter: ["href", "src", "style", "alt", "title"]
            };
        },

        capturedMoveEvent: null,
        onInitMouseMove: function (e) {
            if (PVI.state < 0) return;
            if (PVI.capturedMoveEvent) {
                PVI.capturedMoveEvent = e;
                return;
            }
            PVI.capturedMoveEvent = e;
            Port.listen(PVI.onMessage);
            Port.send({ cmd: "hello" }, PVI.onMessage);
        },

        initOnMouseMoveEnd: function (triggerMouseover) {
            window.removeEventListener("mousemove", PVI.onInitMouseMove, true);
            if (cfg && triggerMouseover && (!PVI.x || PVI.state !== null))
                PVI.m_over(PVI.capturedMoveEvent);
            delete PVI.capturedMoveEvent;
        }
    };

    const seekMediaBy = (seconds, e) => seekMediaByHelper(PVI.PLAYER, seconds, e);
    const changeMediaVolume = (delta) => changeMediaVolumeHelper(PVI.PLAYER, delta);
    const changeMediaSpeed = (delta) => changeMediaSpeedHelper(PVI.PLAYER, delta);
    const stepMediaFrame = (direction) =>
        stepMediaFrameHelper(PVI.PLAYER, PVI.PLAYER?._isAudio, direction);

    ({ flip, rotate, copyImg, copyUrls, openTab, download } = createMediaActionHelpers(
        PVI,
        win,
        doc,
        { _ }
    ));
    setResizeMode = createSetResizeMode(PVI, { transitionOnce });
    shortcutActions = createShortcutActions(PVI, win, {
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
        PVI,
        createCaptionMethods(PVI, win, doc),
        createGalleryMethods(PVI),
        createVideoMethods(PVI, { injectCss, injectJs }),
        createFullzoomMethods(PVI, win, doc, {
            transitionOnce,
            getMdownstart: () => mdownstart,
            setMdownstart: (v) => {
                mdownstart = v;
            },
            viewportDimensions,
            getWinSize: () => [winW, winH]
        }),
        createResolverMethods(PVI, win, doc, {
            isDisabled,
            isUrlIgnored,
            getElementsFromPoint,
            getTopWinSize: () => [topWinW, topWinH]
        }),
        createShortcutMethods(PVI, win, {
            isDisabled,
            enableUntilPageReload,
            shortcutActions
        })
    );

    window.addEventListener("mousemove", PVI.onInitMouseMove, true);
})(window, document);
