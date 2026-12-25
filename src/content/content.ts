"use strict";
import type { AppConfig } from "../types/config.ts";
import type { ViewerState } from "../types/viewer.ts";
import { Port, cfg, setCfg, getMainWorldVar, sendRuntimeMessage } from "../common/app.ts";
import { Grants } from "../common/grants.ts";
import {
    shouldResetForStyleChange,
    checkIMG as checkIMGHelper,
    getElementsFromPoint as getElementsFromPointHelper
} from "./utils.ts";
import {
    seekMediaBy as seekMediaByHelper,
    changeMediaVolume as changeMediaVolumeHelper,
    changeMediaSpeed as changeMediaSpeedHelper,
    stepMediaFrame as stepMediaFrameHelper,
    createVideoMethods
} from "./video.ts";
import { imageSendTo as imageSendToHelper, createMediaActionHelpers } from "./media-actions.ts";
import { createCaptionMethods } from "./caption.ts";
import { createGalleryMethods } from "./gallery.ts";
import { createFullzoomMethods, createSetResizeMode } from "./fullzoom.ts";
import { createResolverMethods } from "./resolver.ts";
import { createShortcutMethods, createShortcutActions } from "./shortcuts.ts";
import { createMediaCache } from "./cache.ts";
import { createTimerRegistry } from "./timers.ts";
import { computePopupLayout, computeLoaderLayout } from "./positioning.ts";
import { createCursorMethods } from "./cursor.ts";
import { createHoverMarkMethods } from "./hover-mark.ts";
import { createPreloadMethods } from "./preload.ts";
import { createIframeBridge } from "./iframe-bridge.ts";
import { createDomShell } from "./dom-shell.ts";
import { createMediaLoader } from "./media-loader.ts";
import { createEventController } from "./events.ts";
import { createRuleHost } from "./rule-host.ts";

// Keep helper reachable for function-compiled sieve rules.
globalThis.getMainWorldVar = getMainWorldVar;

(function (win: Window & typeof globalThis, doc: Document) {
    if (!doc || doc instanceof win.HTMLDocument === false) return;
    var imgDoc = doc.images && doc.images.length === 1 && doc.images[0];
    if (imgDoc && imgDoc.parentNode === doc.body && imgDoc.src === win.location.href) return;

    // handle direct video links
    if (
        doc.body?.children?.length < 5 &&
        doc.body?.children[0]?.localName === "video" &&
        (doc.body.children[0] as HTMLVideoElement).currentSrc === win.location.href
    ) {
        // get time position from hash in case the video is opened from Imagus
        const time = /imagus_time=(\d+)/.exec(win.location.hash);
        if (time) {
            const video = doc.body.children[0] as HTMLVideoElement;
            video.currentTime = parseInt(time[1], 10);
        }
        return;
    }

    async function transformToAsync(code: string): Promise<string> {
        const m = /\bXMLHttpRequest\b[\s\S]+\.open\(.+,.+,/.exec(code);
        if (!cfg.hz.asyncRules || !m) return code;

        const result = (await sendRuntimeMessage({ cmd: "transform_to_async", code })) as
            | { error?: string; code?: string }
            | undefined;
        if (result?.error) {
            throw new Error(result.error);
        }

        return result?.code ?? code;
    }

    const _ = function (msg: string) {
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
    const isUrlIgnored = function (url: unknown): boolean {
        if (!cfg.hz.grantUrlsEnabled || !cfg.grantUrls?.length || !url) return false;
        const grants = cfg.grantUrls;

        function checkUrl(targetUrl: string): boolean {
            for (const g of grants) {
                try {
                    if (g.op[1] && typeof g.url === "string") {
                        g.url = new RegExp(g.url, "i");
                    }
                    if (g.op[0] === "!" && Grants.matches(targetUrl, g)) {
                        console.log(`Imagus ignore element with url: ${targetUrl}`);
                        return true;
                    }
                } catch (error) {
                    console.error("Error processing grants:", error);
                }
            }
            return false;
        }

        if (Array.isArray(url)) {
            return url.some((item) => typeof item === "string" && checkUrl(item));
        } else if (typeof url === "string") {
            return checkUrl(url);
        }
        return false;
    };

    const imageSendTo = (sf: { url?: string; active?: boolean }) => imageSendToHelper(sf, _);

    const checkIMG = (node: Element) => checkIMGHelper(node, doc);

    function getElementFromPoint(x: number, y: number) {
        return viewer.ROOT?.shadowRoot?.elementFromPoint(x, y) || doc.elementFromPoint(x, y);
    }

    const getElementsFromPoint = (x: number, y: number, importantFirst = true) =>
        getElementsFromPointHelper(x, y, importantFirst, doc);

    let flip: ReturnType<typeof createMediaActionHelpers>["flip"];
    let rotate: ReturnType<typeof createMediaActionHelpers>["rotate"];
    let copyImg: ReturnType<typeof createMediaActionHelpers>["copyImg"];
    let copyUrls: ReturnType<typeof createMediaActionHelpers>["copyUrls"];
    let openTab: ReturnType<typeof createMediaActionHelpers>["openTab"];
    let download: ReturnType<typeof createMediaActionHelpers>["download"];
    let setResizeMode: ReturnType<typeof createSetResizeMode>;
    let shortcutActions: ReturnType<typeof createShortcutActions>;

    const mediaCache = createMediaCache();
    const timers = createTimerRegistry(win);

    interface ViewerRuntime extends ViewerState {
        capturedMoveEvent?: MouseEvent;
        contextEvent?: MouseEvent | null;
        timers: typeof timers;
        resetExtension(): void;
        fzDisable(): void;
        onIframeMessage?(d: unknown): void;
        setState(state: number, force?: boolean): void;
        convertSieveRegexes(): void;
        show(msg?: string | boolean | null): void;
        onMessage(d: unknown): Promise<unknown>;
        resetNode(node: HTMLElement | null | undefined, keepAlbum?: boolean): void;
        resetAllNodes(): void;
        init(e?: unknown, deinit?: boolean): void;
        onInitMouseMove(e: MouseEvent): void;
        initOnMouseMoveEnd(triggerMouseover?: boolean): void;
        create(): void;
        reset(preventImmediateHover?: boolean, target?: Node | null, buble?: boolean): void;
        showMsg(msg: string): void;
        showHVR(visible?: boolean, target?: Node | null): void;
        HD_cursor(reset?: boolean): void;
        setCursorHint(e?: Event | false | null, target?: Element | null, state?: string): void;
        parseExtensionItem(item: unknown): unknown;
        prepareCaption(trg: HTMLElement, caption?: unknown): void;
        updateCaption(e?: Event | null, width?: number, height?: number): void;
        getCapHeight(): number;
        popupRotation(): number;
        album(idx: string | number | boolean, manual?: boolean): void;
        set(src: unknown): void;
        _preload(src: unknown): void;
        preload(e?: Event | false | null): void;
        find(trg: unknown, x?: number, y?: number, srcOnly?: boolean): unknown;
        resize(mode?: string | number | false, xyImg?: Array<number | boolean | null>): void;
        m_move(e?: Event | Array<number | boolean | null>, incrementalZoom?: boolean): void;
        m_over(e?: unknown): void;
        m_leave(e?: Event): void;
        onWheel(e: WheelEvent): void;
        onPageScroll(e?: Event): void;
        onVisibilityChange(e: Event): void;
        onBlur(): void;
        onWinResize(): void;
        key_action(e: Event): void;
        fzEnable(e?: Event | null, mode?: string | null, noAnimation?: boolean): void;
        loadKeymap(): void;
        attrObserver:
            | ((target: HTMLElement, isStyle: boolean, oldValue: string | null) => void)
            | null;
        onAttrChange: ((e: Event) => void) | null;
    }

    const viewer: ViewerRuntime = {
        TRG: null,
        DIV: null,
        IMG: null,
        CAP: null,
        LDR: null,
        CUR: null,
        PREVIEW: null,
        POSTVIEW: null,
        HLP: doc.createElement("a"),
        anim: { maxDelay: 0 },
        cache: mediaCache,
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
        state: null as unknown as number,
        setState: function (state: number, force?: boolean) {
            if (viewer.state !== -1 || force) {
                viewer.state = state;
                if (!viewer.iFrame) {
                    sendRuntimeMessage({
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
            const s = cfg.sieve;
            if (!Array.isArray(s) || !s.length || typeof (s[0].link || s[0].img) !== "string")
                return;
            let i = s.length;
            while (i--) {
                if (typeof s[i].link === "string") s[i].link = RegExp(s[i].link as string, "i");
                if (typeof s[i].img === "string") s[i].img = RegExp(s[i].img as string, "i");
            }
        },

        show: function (msg?: string | boolean) {
            if (viewer.iFrame) {
                sendRuntimeMessage({
                    cmd: "from_frame",
                    msg: msg,
                    x: viewer.x,
                    y: viewer.y,
                    x0: viewer.x0,
                    y0: viewer.y0
                });
                return;
            }
            if (typeof msg === "string" && viewer.LDR) {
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
                    win.addEventListener("wheel", viewer.onWheel, {
                        capture: true,
                        passive: false
                    });
                }
                if (msg === true && viewer.DIV && viewer.LDR && viewer.CNT) {
                    viewer.BOX = viewer.DIV;
                    viewer.LDR.classList.remove("show");
                    viewer.CNT.style.display = "block";
                    const el = viewer.CNT === viewer.IMG ? viewer.VIDEOJS : viewer.IMG;
                    if (el) el.style.display = "none";
                    if (typeof viewer.DIV.cursor_hide === "function") viewer.DIV.cursor_hide();
                } else if (viewer.state < 4 && viewer.DIV) {
                    if (viewer.anim.left || viewer.anim.top) {
                        viewer.DIV.style.left = viewer.x + "px";
                        viewer.DIV.style.top = viewer.y + "px";
                    }
                    if (viewer.anim.width || viewer.anim.height)
                        viewer.DIV.style.width = viewer.DIV.style.height = "0";
                }
                if (
                    viewer.BOX &&
                    (viewer.state < 3 || viewer.BOX === viewer.LDR) &&
                    !viewer.BOX.classList.contains("show") &&
                    (((viewer.anim.left || viewer.anim.top) && viewer.BOX === viewer.DIV) ||
                        viewer.BOX === viewer.LDR)
                )
                    viewer.show(null);
                viewer.BOX?.classList.add("show");
                viewer.setState(viewer.BOX === viewer.LDR ? 3 : 4);

                if (cfg.hz.fzDefault && !viewer.fzDefaultSuspended && viewer.state === 4) {
                    win.requestAnimationFrame(() => viewer.fzEnable());
                }
                viewer.DIV?.classList.toggle("album", !!viewer.TRG?.IMGS_album);
                if (viewer.TRG?.title) {
                    viewer.TRG.IMGS_title = viewer.TRG.title;
                    viewer.TRG.title = "";
                }
            }
            const x = viewer.x;
            const y = viewer.y;
            let left: number | undefined;
            let top = 0;
            let w = 0;
            let h = 0;

            if ((msg === undefined && viewer.state === 4) || msg === true) {
                msg = false;
                if (viewer.TRG?.IMGS_SVG && viewer.IMG) {
                    const sz = viewer.cache.getSvgSize(viewer.IMG.src);
                    if (sz) {
                        w = sz[0];
                        h = sz[1];
                    }
                } else if (viewer.CNT) {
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

            if (msg === false && viewer.DBOX && viewer.DIV) {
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
            if (left !== undefined && viewer.BOX) {
                viewer.BOX.style.left = Math.floor(left) + "px";
                viewer.BOX.style.top = Math.floor(top) + "px";
            }
            viewer.showHVR();
            viewer.setCursorHint();
        },
        onMessage: async function (d: any) {
            if (!d) return;
            if (d.cmd === "resolved") {
                const trg = viewer.resolving[d.id] || viewer.TRG;
                const sieveArr = cfg.sieve as Record<string | number, any>;
                const rule = sieveArr[d.params.rule.id];
                delete viewer.resolving[d.id];
                if (!d.return_url) viewer.create();
                if (!d.cache && (d.m === true || d.params.rule.skip_resolve)) {
                    if (!trg || trg !== viewer.TRG) return;
                    try {
                        if (rule.res === 1 && typeof d.params.rule.req_res === "string") {
                            const AsyncFunction = async function () {}.constructor;
                            const debug = cfg.hz.debugRules ? "debugger;\n" : "";
                            try {
                                // TODO: this async translation and all related code can be removed when
                                // XMLHttpRequest is replaced with fetch in all rules
                                const asyncCode = await transformToAsync(d.params.rule.req_res);
                                rule.res = AsyncFunction("$", `${debug}${asyncCode}`);
                            } catch (ex: unknown) {
                                const msg = ex instanceof Error ? ex.message : String(ex);
                                if (cfg.hz.debugRules) viewer.showMsg("❓ " + msg);
                                rule.res = AsyncFunction("$", `${debug}${d.params.rule.req_res}`);
                            }
                            if (trg !== viewer.TRG) return;
                        }
                        viewer.node = trg;
                        d.m = await rule.res.call(ruleHost.host, d.params);

                        if (trg !== viewer.TRG) return;

                        if (viewer.CNT?.filename && trg) {
                            trg.IMGS_filename = viewer.CNT.filename;
                        }
                    } catch (ex: unknown) {
                        const msg = ex instanceof Error ? ex.message : String(ex);
                        if (trg !== viewer.TRG) return;
                        if (cfg.hz.debugRules) viewer.showMsg("❌ " + msg);
                        console.error(cfg.app?.name + ": [rule " + d.params.rule.id + "] " + msg);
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
                if (!trg) return;
                if (Array.isArray(d.m))
                    if (d.m.length) {
                        if (Array.isArray(d.m[0])) {
                            d.m.forEach(function (el: unknown[]) {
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
                        if ((cfg.hz.preload ?? 0) > 1 || viewer.preloading) viewer._preload(d.m);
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
                const prompted = window.prompt(_("ADD_TO_IGNORE_LIST"), `!:${url}`);
                if (!prompted) return;
                url = prompted;
                const grant = /(!{1,2}):(.+)/.exec(prompted);
                if (!grant) return;

                Port.send({
                    cmd: "ignore_url",
                    grantString: prompted
                });

                cfg.grantUrls ||= [];
                cfg.grantUrls.push({ op: grant[1], url: grant[2] });
                const targetToReset =
                    (viewer.contextEvent?.target as HTMLElement | null) || viewer.TRG;
                if (targetToReset) viewer.resetNode(targetToReset);
            } else if (d.cmd === "reinit") {
                viewer.reset();
                viewer.resetAllNodes();
                viewer.resetExtension();
                ruleHost.clearScratch();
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
                sendRuntimeMessage({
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
            ruleHost.resetExtension();
        },

        init: function (e?: any, deinit?: boolean) {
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
                    if (cfg && !isDisabled() && cfg.hz.actTrigger === "0")
                        setCfg(null as unknown as AppConfig);
                    if (e.disabled) {
                        viewer.setState(-1, true);
                    }
                    viewer.freeze = !isDisabled();
                    if (!cfg) {
                        viewer.initOnMouseMoveEnd();
                        return;
                    }
                    cfg._freezeTriggerEventKey = (cfg.hz.actTrigger ?? "").toLowerCase() + "Key";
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
            const listenerMethod: "removeEventListener" | "addEventListener" = deinit
                ? "removeEventListener"
                : "addEventListener";
            doc[listenerMethod]("wheel", viewer.onPageScroll, { capture: true, passive: true });
            if (!viewer.iFrame) {
                doc.documentElement[listenerMethod]("mouseleave", viewer.m_leave, false);
                doc[listenerMethod]("mouseleave", viewer.m_leave, false);
            }
            doc[listenerMethod]("visibilitychange", viewer.onVisibilityChange, true);
            win[listenerMethod]("blur", viewer.onBlur, true);
            win[listenerMethod]("contextmenu", onContextMenu as EventListener, true);
            win[listenerMethod]("mouseover", viewer.m_over, true);
            win[listenerMethod]("mousedown", onMouseDown as EventListener, true);
            win[listenerMethod]("mouseup", releaseFreeze, true);
            win[listenerMethod]("dragend", releaseFreeze, true);
            if (!viewer.iFrame) win[listenerMethod]("resize", viewer.onWinResize);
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

            viewer.mutObserver = new win.MutationObserver(function (muts: MutationRecord[]) {
                var i = muts.length;
                while (i--) {
                    var m = muts[i];
                    const trg = m.target as HTMLElement & { alt?: string };
                    const attr = m.attributeName;
                    notTRG: if (trg !== viewer.TRG) {
                        if (viewer.TRG)
                            if (trg.contains(viewer.TRG) || viewer.TRG.contains(trg)) break notTRG;
                        viewer.attrObserver?.(trg, attr === "style", m.oldValue);
                        continue;
                    }
                    if (attr === "title" || attr === "alt") {
                        if (trg[attr] === "") continue;
                    } else if (attr === "style") {
                        const bgImg = trg.style.backgroundImage;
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
        onInitMouseMove: function (e: MouseEvent) {
            if (viewer.state < 0) return;
            if (viewer.capturedMoveEvent) {
                viewer.capturedMoveEvent = e;
                return;
            }
            viewer.capturedMoveEvent = e;
            Port.listen(viewer.onMessage);
            Port.send({ cmd: "hello" }, viewer.onMessage);
        },

        initOnMouseMoveEnd: function (triggerMouseover?: boolean) {
            window.removeEventListener("mousemove", viewer.onInitMouseMove, true);
            if (cfg && triggerMouseover && (!viewer.x || viewer.state !== null))
                viewer.m_over(viewer.capturedMoveEvent);
            delete viewer.capturedMoveEvent;
        }
    } as unknown as ViewerRuntime;

    const seekMediaBy = (seconds: number, e?: Event) =>
        viewer.PLAYER && seekMediaByHelper(viewer.PLAYER, seconds, e);
    const changeMediaVolume = (delta: number) =>
        viewer.PLAYER && changeMediaVolumeHelper(viewer.PLAYER, delta);
    const changeMediaSpeed = (delta: number) =>
        viewer.PLAYER && changeMediaSpeedHelper(viewer.PLAYER, delta);
    const stepMediaFrame = (direction: number) =>
        viewer.PLAYER &&
        stepMediaFrameHelper(viewer.PLAYER, Boolean(viewer.PLAYER._isAudio), direction);

    ({ flip, rotate, copyImg, copyUrls, openTab, download } = createMediaActionHelpers(
        viewer as unknown as Parameters<typeof createMediaActionHelpers>[0],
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

    setResizeMode = createSetResizeMode(
        viewer as unknown as Parameters<typeof createSetResizeMode>[0],
        { transitionOnce }
    );
    shortcutActions = createShortcutActions(
        viewer as unknown as Parameters<typeof createShortcutActions>[0],
        win,
        {
            cache: mediaCache,
            seekMediaBy: (seconds, e) => seekMediaBy(seconds, e as Event | undefined),
            changeMediaVolume,
            changeMediaSpeed,
            stepMediaFrame,
            flip: (ori) => flip(Boolean(ori)),
            rotate,
            copyImg,
            copyUrls: (e) => copyUrls(e as Event | null | undefined),
            openTab: (e, how) => {
                void openTab(e as MouseEvent | KeyboardEvent | null | undefined, how);
            },
            download: (msg) => {
                void download(msg ?? undefined);
            },
            imageSendTo,
            setResizeMode: (mode, e) => setResizeMode(mode, e as Event | null | undefined)
        }
    );

    const ruleHost = createRuleHost(viewer as unknown as Parameters<typeof createRuleHost>[0]);

    Object.assign(
        viewer,
        domShell,
        events.methods,
        createCaptionMethods(
            viewer as unknown as Parameters<typeof createCaptionMethods>[0],
            win,
            doc,
            { cache: mediaCache, timers }
        ),
        createMediaLoader(viewer, win, doc, {
            cache: mediaCache,
            timers,
            rotate,
            resetWheelState,
            getTopWinSize: events.getTopWinSize
        }),
        createCursorMethods(
            viewer as unknown as Parameters<typeof createCursorMethods>[0],
            win,
            doc,
            {
                isDisabled,
                getElementFromPoint,
                getWinSize: events.getWinSize
            }
        ),
        createHoverMarkMethods(
            viewer as unknown as Parameters<typeof createHoverMarkMethods>[0],
            win,
            { timers }
        ),
        createPreloadMethods(viewer as unknown as Parameters<typeof createPreloadMethods>[0], doc, {
            timers
        }),
        createIframeBridge(viewer as unknown as Parameters<typeof createIframeBridge>[0], {
            cache: mediaCache,
            onMouseDown,
            onContextMenu
        }),
        createGalleryMethods(viewer as unknown as Parameters<typeof createGalleryMethods>[0], {
            cache: mediaCache,
            timers
        }),
        createVideoMethods(viewer, { injectCss, injectJs }),
        createFullzoomMethods(
            viewer as unknown as Parameters<typeof createFullzoomMethods>[0],
            win,
            doc,
            {
                cache: mediaCache,
                transitionOnce,
                getMdownstart: events.getMdownstart,
                setMdownstart: events.setMdownstart,
                viewportDimensions,
                getWinSize: events.getWinSize
            }
        ),
        createResolverMethods(viewer, win, doc, {
            cache: mediaCache,
            timers,
            ruleHost: ruleHost.host,
            isDisabled,
            isUrlIgnored,
            getElementsFromPoint,
            getTopWinSize: events.getTopWinSize
        }),
        createShortcutMethods(
            viewer as unknown as Parameters<typeof createShortcutMethods>[0],
            win,
            {
                isDisabled,
                enableUntilPageReload,
                shortcutActions
            }
        )
    );

    window.addEventListener("mousemove", viewer.onInitMouseMove, true);
})(window, document);
