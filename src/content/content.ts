"use strict";
import type { AppConfig, KeybindingEntryResolved, WhenContext } from "../types/config.ts";
import type { ContentMessage } from "../types/messages.ts";
import type { ViewerState } from "../types/viewer.ts";
import {
    Port,
    cfg,
    setCfg,
    getMainWorldVar,
    sendCommand,
    sendRuntimeMessage
} from "../common/app.ts";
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
    const imgDoc = doc.images && doc.images.length === 1 && doc.images[0];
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
        const match = /\bXMLHttpRequest\b[\s\S]+\.open\(.+,.+,/.exec(code);
        if (!cfg.hz.asyncRules || !match) return code;

        const result = await sendCommand({ cmd: "transform_to_async", code });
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
        HLP: HTMLAnchorElement | null;
        TBOX: (DOMRect & { Left?: number; Right?: number; Top?: number; Bottom?: number }) | null;
        capturedMoveEvent?: MouseEvent;
        contextEvent: MouseEvent | null;
        MSG: HTMLElement | null;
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
        reset(
            preventImmediateHover?: boolean | Event | null,
            target?: Node | boolean | null,
            buble?: boolean
        ): void;
        showMsg(msg: string): void;
        showHVR(visible?: boolean, target?: Node | null): void;
        HD_cursor(reset?: boolean): void;
        setCursor(cursor?: string): void;
        setCursorHint(e?: unknown, target?: unknown, state?: string): void;
        parseExtensionItem(item: unknown): import("../types/viewer.ts").AlbumEntry | undefined;
        createCAP(): void;
        prepareCaption(trg: HTMLElement, caption?: unknown): void;
        updateCaption(e?: Event | null, width?: number, height?: number): void;
        hideCaption(opts?: { resetBadge?: boolean; resetTime?: boolean }): void;
        flick_caption(): void;
        flash_caption(): void;
        getCapHeight(): number;
        toggleCaptionWrap(): void;
        cycleCaptionState(): boolean;
        popupRotation(): number;
        setPlayerSize(width?: number, height?: number): void;
        setPlayerNaturalSize(width?: number, height?: number): void;
        content_onready(e?: Event): void;
        content_onerror(e?: Event): void;
        content_onload(e?: Event): void;
        isVideo(): boolean;
        album(idx: string | number | boolean, manual?: boolean): void;
        gallery(state?: number): void;
        galleryClick(e: Event): void;
        hiResToggle(e?: KeyboardEvent): void;
        switchToHiResInFZ(): boolean;
        toggleFullscreen(): void;
        set(src: unknown): void;
        _preload(src: unknown): void;
        preload(e?: Event | false | null): void;
        find(trg: unknown, x?: number, y?: number, srcOnly?: boolean): unknown;
        resolve(
            url: string,
            rule: Record<string, unknown>,
            trg: HTMLElement,
            nowait?: boolean
        ): unknown;
        getBgUrl(str: string): string | undefined;
        getImages(
            el: HTMLElement,
            flag?: boolean
        ): {
            imgSRC_o?: string | null;
            imgSRC?: string;
            imgBG_o?: string | null;
            imgBG?: string;
        } | null;
        httpPrepend(url: string, preDomain?: string): string;
        normalizeURL(url: string): string;
        isEnlargeable(img: unknown, src?: unknown, isContainer?: boolean): boolean;
        listen_attr_changes(node: Element): void;
        _replace(
            rule: Record<string, unknown>,
            addr: string,
            http: string,
            param: string,
            to: unknown,
            trg: HTMLElement
        ): unknown;
        replace(
            rule: Record<string, unknown>,
            addr: string,
            http: string,
            param: string,
            trg: HTMLElement
        ): unknown;
        toFunction(
            rule: Record<string, unknown>,
            param: string,
            inline?: boolean
        ): boolean | undefined;
        shouldScroll(e: Event | null, target: Element | null): number;
        resize(
            mode?: string | number | boolean,
            xyImg?: Array<number | boolean | null> | null
        ): void;
        m_move(e?: Event | Array<number | boolean | null>, incrementalZoom?: boolean): void;
        m_over(e?: unknown): void;
        m_leave(e?: Event): void;
        onWheel(e: WheelEvent): void;
        onPageScroll(e?: Event): void;
        onVisibilityChange(e: Event): void;
        onBlur(): void;
        onWinResize(): void;
        key_action(e: Event | Record<string, unknown>): void;
        fzEnable(e?: unknown, mode?: string | null, noAnimation?: boolean): void;
        fzClickAct(e: MouseEvent): void;
        fzDragEnd(e?: Event): void;
        hide(e?: unknown): void;
        tbarClick(e: Event): void;
        md_x: number;
        md_y: number;
        keyup_pause(): void;
        resolveShortcut(...args: unknown[]): KeybindingEntryResolved | null;
        shortcutContext(...args: unknown[]): WhenContext;
        mover(e: MouseEvent | { target: HTMLElement }): void;
        runShortcutAction(action: string, e?: Event | Record<string, unknown>): void;
        load(src?: unknown): void;
        isFullscreenVideo(): boolean;
        loadKeymap(): void;
        history(auto?: boolean): void;
        cancelModifierTap(): void;
        trackModifierTap(e: unknown): void;
        keyup_modifierTap(e: unknown): void;
        keyup_freeze(): void;
        keyup_freeze_on?: boolean;
        pauseKey?: string;
        playerIsPaused?: boolean;
        SRC?: unknown;
        attrObserver:
            | ((target: HTMLElement, isStyle: boolean, oldValue: string | null) => void)
            | null;
    }

    const viewer: ViewerRuntime = {
        TRG: null,
        DIV: null,
        IMG: null,
        CAP: null,
        LDR: null,
        CUR: null,
        MSG: null,
        PREVIEW: null,
        POSTVIEW: null,
        contextEvent: null,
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
            const sieveList = cfg.sieve;
            if (
                !Array.isArray(sieveList) ||
                !sieveList.length ||
                typeof (sieveList[0].link || sieveList[0].img) !== "string"
            )
                return;
            let index = sieveList.length;
            while (index--) {
                if (typeof sieveList[index].link === "string")
                    sieveList[index].link = RegExp(sieveList[index].link as string, "i");
                if (typeof sieveList[index].img === "string")
                    sieveList[index].img = RegExp(sieveList[index].img as string, "i");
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
            const posX = viewer.x;
            const posY = viewer.y;
            let left: number | undefined;
            let top = 0;
            let width = 0;
            let height = 0;

            if ((msg === undefined && viewer.state === 4) || msg === true) {
                msg = false;
                if (viewer.TRG?.IMGS_SVG && viewer.IMG) {
                    const sz = viewer.cache.getSvgSize(viewer.IMG.src);
                    if (sz) {
                        width = sz[0];
                        height = sz[1];
                    }
                } else if (viewer.CNT) {
                    width = viewer.CNT.naturalWidth;
                    height = viewer.CNT.naturalHeight;
                    if (!width) {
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
                    x: posX,
                    y: posY,
                    pointerX: viewer.x,
                    pointerY: viewer.y,
                    winW,
                    winH,
                    width,
                    height,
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
                    x: posX,
                    y: posY,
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
        onMessage: async function (msg: unknown) {
            if (!msg || typeof msg !== "object" || !("cmd" in msg)) return;
            type ResolvedPayload = Record<string, unknown> & {
                ""?: unknown;
                idx?: number;
                loop?: string;
            };
            const payload = msg as ContentMessage;
            if (payload.cmd === "resolved") {
                const trg = viewer.resolving[payload.id] || viewer.TRG;
                const sieveArr = cfg.sieve as Record<
                    string | number,
                    { res?: unknown; loop?: number }
                >;
                const rule = sieveArr[payload.params.rule.id];
                delete viewer.resolving[payload.id];
                if (!payload.return_url) viewer.create();
                if (!payload.cache && (payload.m === true || payload.params.rule.skip_resolve)) {
                    if (!trg || trg !== viewer.TRG) return;
                    try {
                        if (rule.res === 1 && typeof payload.params.rule.req_res === "string") {
                            const AsyncFunction = async function () {}.constructor;
                            const debug = cfg.hz.debugRules ? "debugger;\n" : "";
                            try {
                                // TODO: this async translation and all related code can be removed when
                                // XMLHttpRequest is replaced with fetch in all rules
                                const asyncCode = await transformToAsync(
                                    payload.params.rule.req_res
                                );
                                rule.res = AsyncFunction("$", `${debug}${asyncCode}`);
                            } catch (ex: unknown) {
                                const msg = ex instanceof Error ? ex.message : String(ex);
                                if (cfg.hz.debugRules) viewer.showMsg("❓ " + msg);
                                rule.res = AsyncFunction(
                                    "$",
                                    `${debug}${payload.params.rule.req_res}`
                                );
                            }
                            if (trg !== viewer.TRG) return;
                        }
                        viewer.node = trg;
                        payload.m = await (
                            rule.res as (
                                this: unknown,
                                params: unknown
                            ) => Promise<unknown> | unknown
                        ).call(ruleHost.host, payload.params);

                        if (trg !== viewer.TRG) return;

                        if (viewer.CNT?.filename && trg) {
                            trg.IMGS_filename = viewer.CNT.filename;
                        }
                    } catch (ex: unknown) {
                        const msg = ex instanceof Error ? ex.message : String(ex);
                        if (trg !== viewer.TRG) return;
                        if (cfg.hz.debugRules) viewer.showMsg("❌ " + msg);
                        console.error(
                            cfg.app?.name + ": [rule " + payload.params.rule.id + "] " + msg
                        );
                        if (!payload.return_url && trg === viewer.TRG) viewer.show("R_js");
                        return 1;
                    }

                    const mObj =
                        payload.m && typeof payload.m === "object"
                            ? (payload.m as ResolvedPayload)
                            : null;
                    if (
                        trg?.IMGS_ext_data &&
                        ((typeof payload.m === "string" &&
                            payload.m.trim().toLowerCase() === "imagus://extension") ||
                            (typeof mObj?.loop === "string" &&
                                mObj.loop.trim().toLowerCase() === "imagus://extension"))
                    ) {
                        // prevent Extension rule from executing on Videojs item
                        const ext = viewer.parseExtensionItem(trg.IMGS_ext_data);
                        if (ext) {
                            payload.m = ext;
                            payload.noloop = true;
                        }
                    }
                    if (Array.isArray(payload.params.url))
                        payload.params.url = payload.params.url.join("");
                }
                if (payload.m && !Array.isArray(payload.m) && typeof payload.m === "object") {
                    const mObj = payload.m as ResolvedPayload;
                    if (mObj[""]) {
                        if (typeof mObj.idx === "number") payload.idx = mObj.idx + 1;
                        payload.m = mObj[""];
                    } else if (typeof mObj.loop === "string") {
                        payload.loop = true;
                        payload.m = mObj.loop;
                    }
                }
                if (!trg) return;
                if (Array.isArray(payload.m)) {
                    const mArr = payload.m as unknown[];
                    if (mArr.length) {
                        if (Array.isArray(mArr[0])) {
                            (mArr as unknown[][]).forEach(function (el) {
                                if (Array.isArray(el[0]) && el[0].length === 1) el[0] = el[0][0];
                            });
                            if (mArr.length > 1) {
                                const albumUrl = payload.params.url as string;
                                trg.IMGS_album = albumUrl;
                                if (viewer.cache.hasAlbum(albumUrl)) {
                                    const album = viewer.cache.getAlbum(albumUrl)!;
                                    payload.m = album[album[0]];
                                } else {
                                    const clamped =
                                        Math.max(1, Math.min(Number(payload.idx), mArr.length)) ||
                                        1;
                                    payload.idx = clamped;
                                    mArr.unshift(clamped);
                                    viewer.cache.setAlbum(
                                        albumUrl,
                                        mArr as Parameters<typeof viewer.cache.setAlbum>[1]
                                    );
                                    payload.m = mArr[clamped];
                                    payload.idx = `${clamped}`;
                                }
                            } else payload.m = mArr[0];
                        }
                        const entry = payload.m as unknown[];
                        if (cfg.hz.capText && entry[0]) {
                            if (entry[1]) viewer.prepareCaption(trg, entry[1]);
                            else if (/* cfg.hz.capLinkText && */ trg.IMGS_caption)
                                entry[1] = trg.IMGS_caption;
                        } else if (entry[0] && entry[1]) {
                            viewer.prepareCaption(trg, entry[1]);
                        }
                        if (entry[3]) {
                            trg.IMGS_filename = entry[3] as string;
                        }
                        payload.m = entry[0];
                    } else payload.m = null;
                } else if (typeof payload.m !== "object" && typeof payload.m !== "string")
                    payload.m = false;
                if (payload.m) {
                    if (
                        !payload.noloop &&
                        !trg.IMGS_album &&
                        typeof payload.m === "string" &&
                        (payload.loop ||
                            (rule.loop &&
                                rule.loop & (payload.params.rule.loop_param === "img" ? 2 : 1)))
                    ) {
                        payload.m = viewer.find({ href: payload.m, IMGS_TRG: trg });
                        if (payload.m === null || payload.m === 1) return payload.m;
                        else if (payload.m === false) {
                            if (!payload.return_url) viewer.show("R_res");
                            return payload.m;
                        }
                    }
                    if (payload.return_url) return payload.m;
                    if (trg === viewer.TRG)
                        if (trg.IMGS_album) viewer.album(payload.idx || "1");
                        else viewer.set(payload.m);
                    else {
                        if ((cfg.hz.preload ?? 0) > 1 || viewer.preloading)
                            viewer._preload(payload.m);
                        trg.IMGS_c_resolved = payload.m;
                    }
                } else if (payload.return_url) {
                    if (viewer.TRG) delete viewer.TRG.IMGS_c_resolved;
                    return payload.m;
                } else if (trg === viewer.TRG) {
                    if (trg.IMGS_fallback_zoom) {
                        viewer.set(trg.IMGS_fallback_zoom);
                        delete trg.IMGS_fallback_zoom;
                        return;
                    }
                    if (payload.m === false) {
                        viewer.m_over({ relatedTarget: trg });
                        trg.IMGS_c = true;
                        delete trg.IMGS_c_resolved;
                    } else viewer.show("R_res");
                }
            } else if (payload.cmd === "ignore_element") {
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
            } else if (payload.cmd === "reinit") {
                viewer.reset();
                viewer.resetAllNodes();
                viewer.resetExtension();
                ruleHost.clearScratch();
                viewer.cache.clear();
                viewer.init(null, true);
                window.addEventListener("mousemove", viewer.onInitMouseMove, true);
            } else if (payload.cmd === "hello") {
                viewer.init(null, true);
                viewer.init(payload);
            } else if (payload.cmd === "disable") {
                if (viewer.state !== -1) {
                    viewer.reset();
                    viewer.setState(-1, true);
                }
            } else if (payload.cmd === "enable") {
                if (viewer.state === -1) {
                    viewer.setState(0, true);
                }
            } else if (payload.cmd === "download") {
                download(payload);
            } else if (payload.cmd === "download_done") {
                viewer.showMsg(_("DOWNLOAD_DONE"));
            } else if (payload.cmd === "download_failed") {
                viewer.showMsg(_("DOWNLOAD_FAILED"));
            } else if (payload.cmd === "new_frame") {
                sendRuntimeMessage({
                    cmd: "to_frame",
                    frameId: payload.frameId,
                    state: viewer.state,
                    fullZm: viewer.fullZm
                });
            } else if (payload.cmd === "from_frame") {
                viewer.onIframeMessage?.(payload);
            } else if (payload.cmd === "to_frame") {
                if (!viewer.iFrame) return;
                if (payload.reset) {
                    viewer.reset(undefined, undefined, false);
                    return;
                }
                if (payload.state !== undefined) viewer.setState(payload.state, true);
                if (payload.fullZm) viewer.fzEnable();
                else if (payload.fullZm === false) viewer.fzDisable();
            }
        },

        resetExtension: function () {
            ruleHost.resetExtension();
        },

        init: function (e?: Record<string, unknown> | null, deinit?: boolean) {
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
                    viewer.iFrame = !!e?.isIframe;
                    win.addEventListener("keydown", viewer.key_action, { capture: !viewer.iFrame });
                    win.addEventListener("keyup", viewer.key_action, { capture: !viewer.iFrame });
                }

                if (e !== undefined) {
                    if (!e) {
                        viewer.initOnMouseMoveEnd();
                        return;
                    }
                    setCfg(e.prefs as AppConfig);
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
                    const pageLoaded = function () {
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
            if (viewer.mutObserver) {
                viewer.mutObserver.disconnect();
                viewer.mutObserver = null;
            }
            if (deinit) return;

            viewer.mutObserver = new win.MutationObserver(function (muts: MutationRecord[]) {
                let index = muts.length;
                while (index--) {
                    const mutation = muts[index];
                    const trg = mutation.target as HTMLElement & { alt?: string };
                    const attr = mutation.attributeName;
                    notTRG: if (trg !== viewer.TRG) {
                        if (viewer.TRG)
                            if (trg.contains(viewer.TRG) || viewer.TRG.contains(trg)) break notTRG;
                        viewer.attrObserver?.(trg, attr === "style", mutation.oldValue);
                        continue;
                    }
                    if (attr === "title" || attr === "alt") {
                        if (trg[attr] === "") continue;
                    } else if (attr === "style") {
                        const bgImg = trg.style.backgroundImage;
                        if (!bgImg) continue;
                        if (!shouldResetForStyleChange(mutation.oldValue, bgImg)) continue;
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

    let domShell: ReturnType<typeof createDomShell>;
    let events: ReturnType<typeof createEventController>;
    let caption: ReturnType<typeof createCaptionMethods>;
    let mediaLoader: ReturnType<typeof createMediaLoader>;
    let cursor: ReturnType<typeof createCursorMethods>;
    let hoverMark: ReturnType<typeof createHoverMarkMethods>;
    let preload: ReturnType<typeof createPreloadMethods>;
    let iframeBridge: ReturnType<typeof createIframeBridge>;
    let gallery: ReturnType<typeof createGalleryMethods>;
    let video: ReturnType<typeof createVideoMethods>;
    let fullzoom: ReturnType<typeof createFullzoomMethods>;
    let resolver: ReturnType<typeof createResolverMethods>;
    let shortcuts: ReturnType<typeof createShortcutMethods>;

    ({ flip, rotate, copyImg, copyUrls, openTab, download } = createMediaActionHelpers(
        viewer,
        win,
        doc,
        {
            _,
            cache: mediaCache,
            timers,
            popupRotation: () => video.popupRotation(),
            setPlayerNaturalSize: () => video.setPlayerNaturalSize(),
            show: () => viewer.show(),
            showMsg: (msg) => domShell.showMsg(msg),
            m_move: (xyImg) => events.methods.m_move(xyImg as never),
            isVideo: () => events.methods.isVideo(),
            reset: () => mediaLoader.reset()
        }
    ));

    domShell = createDomShell(viewer, win, doc, {
        _,
        timers,
        rotate,
        copyImg,
        copyUrls,
        openTab,
        download,
        gallery: () => gallery.gallery(),
        runShortcutAction: (action) => shortcuts.runShortcutAction(action),
        toggleFullscreen: () => fullzoom.toggleFullscreen(),
        content_onerror: (event) => mediaLoader.content_onerror.call(viewer.IMG ?? {}, event),
        content_onload: (event) =>
            viewer.IMG && mediaLoader.content_onload.call(viewer.IMG as HTMLImageElement, event),
        isVideo: () => events.methods.isVideo(),
        setCursorHint: (show) => cursor.setCursorHint(show as never),
        resize: (mode) => fullzoom.resize(mode as never),
        createCAP: () => caption.createCAP(),
        galleryClick: (event) => gallery.galleryClick(event),
        reset: () => mediaLoader.reset()
    });
    const { injectCss, injectJs, transitionOnce } = domShell;

    events = createEventController(viewer, win, doc, {
        cache: mediaCache,
        timers,
        isDisabled,
        enableUntilPageReload,
        rotate,
        getElementsFromPoint,
        checkIMG,
        _preload: (src) => preload._preload(src),
        album: (idx, manual) => gallery.album(idx, manual),
        create: () => domShell.create(),
        find: (trg, x, y, srcOnly) => resolver.find(trg as never, x, y, srcOnly),
        fzDragEnd: () => fullzoom.fzDragEnd(),
        gallery: (state) => gallery.gallery(state),
        getCapHeight: () => caption.getCapHeight(),
        hide: (e) => mediaLoader.hide(e as never),
        hideCaption: (opts) => caption.hideCaption(opts),
        isVideo: () => events.methods.isVideo(),
        key_action: (e) => shortcuts.key_action(e as never),
        keyup_freeze: () => shortcuts.keyup_freeze(),
        popupRotation: () => video.popupRotation(),
        reset: (e, keepAlbum, toFrame) =>
            mediaLoader.reset(e as boolean | undefined, keepAlbum as never, toFrame),
        resetNode: (node, keepAlbum) => resolver.resetNode(node, keepAlbum),
        resize: (mode, xy) => fullzoom.resize(mode as never, xy ?? undefined),
        resolve: (url, rule, trg, nowait) =>
            resolver.resolve(url, rule as never, trg as never, nowait),
        runShortcutAction: (action, e) => shortcuts.runShortcutAction(action, e as never),
        set: (src) => mediaLoader.set(src),
        setCursor: (c) => cursor.setCursor(c),
        setCursorHint: (show, target, hint) =>
            cursor.setCursorHint(show as never, target as never, hint),
        show: (msg) => viewer.show(msg),
        showHVR: (visible, target) => hoverMark.showHVR(visible, target as never),
        tbarClick: (e) => domShell.tbarClick(e),
        updateCaption: (e, width, height) => caption.updateCaption(e, width, height)
    });
    const { releaseFreeze, onMouseDown, onContextMenu, viewportDimensions, resetWheelState } =
        events;

    setResizeMode = createSetResizeMode(viewer, {
        transitionOnce,
        resize: (mode, xyImg) => fullzoom.resize(mode, xyImg),
        fzEnable: (e, mode, noAnimation) => fullzoom.fzEnable(e as never, mode, noAnimation)
    });

    shortcutActions = createShortcutActions(viewer, win, {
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
        setResizeMode: (mode, e) => setResizeMode(mode, e as Event | null | undefined),
        album: (idx, manual) => gallery.album(idx, manual),
        cycleCaptionState: () => caption.cycleCaptionState(),
        fzDisable: () => fullzoom.fzDisable(),
        fzEnable: (e) => fullzoom.fzEnable(e as never),
        gallery: () => gallery.gallery(),
        hiResToggle: (e) => gallery.hiResToggle(e as never),
        history: (auto) => mediaLoader.history(auto),
        isFullscreenVideo: () => events.methods.isFullscreenVideo(),
        keyup_pause: (e) => shortcuts.keyup_pause(e as never),
        m_over: (e) => events.methods.m_over(e as never),
        preload: () => preload.preload(),
        reset: (preventImmediateHover) => mediaLoader.reset(preventImmediateHover),
        resize: (mode) => fullzoom.resize(mode),
        show: () => viewer.show(),
        toggleCaptionWrap: () => caption.toggleCaptionWrap(),
        toggleFullscreen: () => fullzoom.toggleFullscreen()
    });

    const ruleHost = createRuleHost(viewer, {
        find: (...args) =>
            resolver.find(args[0] as never, args[1] as never, args[2] as never, args[3] as never),
        album: (...args) => gallery.album(args[0] as never, args[1] as never),
        show: (...args) => viewer.show(args[0] as never),
        set: (...args) => mediaLoader.set(args[0]),
        createCAP: () => caption.createCAP(),
        prepareCaption: (...args) => caption.prepareCaption(args[0] as HTMLElement, args[1]),
        updateCaption: (...args) =>
            caption.updateCaption(args[0] as never, args[1] as never, args[2] as never),
        onMessage: (...args) => viewer.onMessage(args[0]),
        _preload: (...args) => preload._preload(args[0])
    });

    caption = createCaptionMethods(viewer, win, doc, {
        cache: mediaCache,
        timers,
        create: () => domShell.create(),
        popupRotation: () => video.popupRotation(),
        show: (msg) => viewer.show(msg)
    });

    mediaLoader = createMediaLoader(viewer, win, doc, {
        cache: mediaCache,
        timers,
        rotate,
        resetWheelState,
        getTopWinSize: events.getTopWinSize,
        create: () => domShell.create(),
        show: (msg) => viewer.show(msg),
        httpPrepend: (url) => resolver.httpPrepend(url),
        openVideojs: (src, sources) => {
            void video.openVideojs(src, sources);
        },
        setPlayerNaturalSize: (w, h) => video.setPlayerNaturalSize(w, h),
        hideCaption: (opts) => caption.hideCaption(opts),
        resetNode: (node, keepAlbum) => resolver.resetNode(node, keepAlbum),
        switchToHiResInFZ: () => gallery.switchToHiResInFZ(),
        hiResToggle: () => gallery.hiResToggle(),
        HD_cursor: (reset) => cursor.HD_cursor(reset),
        setState: (state, force) => viewer.setState(state, force),
        showHVR: (visible, target) => hoverMark.showHVR(visible, target),
        setCursor: (c) => cursor.setCursor(c),
        gallery: (state) => gallery.gallery(state),
        onMove: (e) => events.methods.m_move(e as never),
        onWheel: (e) => events.methods.onWheel(e as WheelEvent),
        onKeyupPause: (e) => shortcuts.keyup_pause(e as never),
        onFzClickAct: (e) => fullzoom.fzClickAct(e as MouseEvent),
        onFzDragEnd: () => fullzoom.fzDragEnd(),
        onPageScroll: (e) => events.methods.onPageScroll(e),
        onMouseLeave: (e) => events.methods.m_leave(e as MouseEvent)
    });

    cursor = createCursorMethods(viewer, win, doc, {
        isDisabled,
        getElementFromPoint,
        getWinSize: events.getWinSize,
        create: () => domShell.create(),
        shouldScroll: (e, target) => events.methods.shouldScroll(e as never, target)
    });

    hoverMark = createHoverMarkMethods(viewer, win, {
        timers,
        create: () => domShell.create()
    });

    preload = createPreloadMethods(viewer, doc, {
        timers,
        httpPrepend: (url) => resolver.httpPrepend(url),
        find: (node) => resolver.find(node as never)
    });

    iframeBridge = createIframeBridge(viewer, {
        cache: mediaCache,
        onMouseDown,
        onContextMenu,
        create: () => domShell.create(),
        reset: () => mediaLoader.reset(),
        resetNode: (node) => resolver.resetNode(node),
        hide: (e) => mediaLoader.hide(e as never),
        show: (msg) => viewer.show(msg),
        showMsg: (msg) => domShell.showMsg(msg),
        album: (idx) => gallery.album(idx),
        set: (src) => mediaLoader.set(src),
        runShortcutAction: (action, e) => shortcuts.runShortcutAction(action, e as never),
        key_action: (e) => shortcuts.key_action(e as never),
        keyup_modifierTap: (e) => shortcuts.keyup_modifierTap(e as never)
    });

    gallery = createGalleryMethods(viewer, {
        cache: mediaCache,
        timers,
        parseExtensionItem: (item) => mediaLoader.parseExtensionItem(item) as never,
        resetNode: (node, keepAlbum) => resolver.resetNode(node, keepAlbum),
        hideCaption: (opts) => caption.hideCaption(opts),
        prepareCaption: (trg, text) => caption.prepareCaption(trg, text),
        set: (src) => mediaLoader.set(src),
        _preload: (src) => preload._preload(src),
        fzEnable: () => fullzoom.fzEnable(),
        httpPrepend: (url) => resolver.httpPrepend(url),
        show: (msg) => viewer.show(msg)
    });

    video = createVideoMethods(viewer, {
        injectCss,
        injectJs,
        onWinResize: () => events.methods.onWinResize(),
        show: (flag) => viewer.show(flag),
        content_onready: () => mediaLoader.content_onready(),
        content_onerror: (e) =>
            viewer.PLAYER && mediaLoader.content_onerror.call(viewer.PLAYER as never, e),
        updateCaption: (e) => caption.updateCaption(e)
    });

    fullzoom = createFullzoomMethods(viewer, win, doc, {
        cache: mediaCache,
        transitionOnce,
        getMdownstart: events.getMdownstart,
        setMdownstart: events.setMdownstart,
        viewportDimensions,
        getWinSize: events.getWinSize,
        switchToHiResInFZ: () => gallery.switchToHiResInFZ(),
        m_move: (xyImg, incrementalZoom) => events.methods.m_move(xyImg as never, incrementalZoom),
        onPageScroll: () => events.methods.onPageScroll(),
        setCursorHint: () => cursor.setCursorHint(),
        setCursor: (c) => cursor.setCursor(c),
        show: () => viewer.show(),
        reset: (preventImmediateHover) => mediaLoader.reset(preventImmediateHover),
        gallery: () => gallery.gallery(),
        isVideo: () => events.methods.isVideo(),
        popupRotation: () => video.popupRotation(),
        getCapHeight: () => caption.getCapHeight()
    });

    resolver = createResolverMethods(viewer, win, doc, {
        cache: mediaCache,
        timers,
        ruleHost: ruleHost.host,
        isDisabled,
        isUrlIgnored,
        getElementsFromPoint,
        getTopWinSize: events.getTopWinSize,
        isEnlargeable: (img, src, isContainer) =>
            mediaLoader.isEnlargeable(img as never, src as never, isContainer),
        onMessage: (msg) => viewer.onMessage(msg),
        prepareCaption: (trg, text) => caption.prepareCaption(trg, text),
        showMsg: (msg) => domShell.showMsg(msg)
    });

    shortcuts = createShortcutMethods(viewer, win, {
        isDisabled,
        enableUntilPageReload,
        shortcutActions,
        setCursorHint: (e) => cursor.setCursorHint(e),
        m_move: (e) => events.methods.m_move(e as never),
        m_over: (e) => events.methods.m_over(e as never),
        mover: (e) => events.methods.mover(e as never),
        load: (src) => events.methods.load(src),
        isVideo: () => events.methods.isVideo()
    });

    // Wire viewer's own lifecycle methods to the named subsystem handles (zero Object.assign).
    viewer.create = () => domShell.create();
    viewer.reset = (preventImmediateHover, target, buble) =>
        mediaLoader.reset(preventImmediateHover as boolean | undefined, target as never, buble);
    viewer.showMsg = (msg) => domShell.showMsg(msg);
    viewer.showHVR = (visible, target) => hoverMark.showHVR(visible, target);
    viewer.HD_cursor = (reset) => cursor.HD_cursor(reset);
    viewer.setCursor = (c) => cursor.setCursor(c);
    viewer.setCursorHint = (e, target, state) =>
        cursor.setCursorHint(e as never, target as never, state);
    viewer.parseExtensionItem = (item) => mediaLoader.parseExtensionItem(item) as never;
    viewer.prepareCaption = (trg, text) => caption.prepareCaption(trg, text);
    viewer.updateCaption = (e, width, height) => caption.updateCaption(e, width, height);
    viewer.getCapHeight = () => caption.getCapHeight();
    viewer.popupRotation = () => video.popupRotation();
    viewer.album = (idx, manual) => gallery.album(idx, manual);
    viewer.set = (src) => mediaLoader.set(src);
    viewer._preload = (src) => preload._preload(src);
    viewer.preload = (e) => preload.preload(e);
    viewer.find = (trg, x, y, srcOnly) => resolver.find(trg as never, x, y, srcOnly);
    viewer.resetNode = (node, keepAlbum) => resolver.resetNode(node, keepAlbum);
    viewer.resetAllNodes = () => resolver.resetAllNodes();
    viewer.resize = (mode, xyImg) => fullzoom.resize(mode as never, xyImg ?? undefined);
    viewer.m_move = (e, incrementalZoom) => events.methods.m_move(e as never, incrementalZoom);
    viewer.m_over = (e) => events.methods.m_over(e as never);
    viewer.m_leave = (e) => events.methods.m_leave(e as MouseEvent);
    viewer.onWheel = (e) => events.methods.onWheel(e as WheelEvent);
    viewer.onPageScroll = (e) => events.methods.onPageScroll(e);
    viewer.onVisibilityChange = (e) => events.methods.onVisibilityChange(e);
    viewer.onBlur = () => events.methods.onBlur();
    viewer.onWinResize = () => events.methods.onWinResize();
    viewer.key_action = (e) => shortcuts.key_action(e as never);
    viewer.fzEnable = (e, mode, noAnimation) => fullzoom.fzEnable(e as never, mode, noAnimation);
    viewer.fzDisable = () => fullzoom.fzDisable();
    viewer.loadKeymap = () => shortcuts.loadKeymap();
    viewer.onIframeMessage = (d) => iframeBridge.onIframeMessage(d as never);
    viewer.attrObserver = (target, isStyle, oldValue) =>
        resolver.attrObserver(target, isStyle, oldValue);

    window.addEventListener("mousemove", viewer.onInitMouseMove, true);
})(window, document);
