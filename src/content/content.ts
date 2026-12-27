"use strict";
import type { AppConfig } from "../types/config.ts";
import type { ContentMessage } from "../types/messages.ts";
import type {
    DomRefs,
    HoverState,
    InputState,
    MediaPlaybackState,
    PopupState
} from "../types/viewer.ts";
import {
    Port,
    cfg,
    setCfg,
    getMainWorldVar,
    platform as runtimePlatform,
    sendCommand
} from "../common/app.ts";
import { matches as matchesGrant } from "../common/grants.ts";
import {
    shouldResetForStyleChange,
    checkIMG as checkIMGHelper,
    getElementsFromPoint as getElementsFromPointHelper
} from "./runtime/utils.ts";
import {
    seekMediaBy as seekMediaByHelper,
    changeMediaVolume as changeMediaVolumeHelper,
    changeMediaSpeed as changeMediaSpeedHelper,
    stepMediaFrame as stepMediaFrameHelper,
    createVideoMethods
} from "./media/video.ts";
import { createMediaActionHelpers } from "./media/media-actions.ts";
import { createCaptionMethods } from "./ui/caption.ts";
import { createGalleryMethods } from "./media/gallery.ts";
import { createFullzoomMethods } from "./media/fullzoom.ts";
import { createResolverMethods } from "./resolver/resolver.ts";
import { createShortcutMethods, createShortcutActions } from "./runtime/shortcuts.ts";
import { createMediaCache } from "./runtime/cache.ts";
import { createTimerRegistry } from "./runtime/timers.ts";
import { computePopupLayout, computeLoaderLayout } from "./media/positioning.ts";
import { createCursorMethods } from "./ui/cursor.ts";
import { createHoverMarkMethods } from "./ui/hover-mark.ts";
import { createPreloadMethods } from "./resolver/preload.ts";
import { onIframeMessage } from "./runtime/iframe-bridge.ts";
import { createDomShell } from "./ui/dom-shell.ts";
import { createMediaLoader } from "./media/media-loader.ts";
import { createEventController } from "./runtime/events.ts";
import {
    createRuleConfigView,
    createRuleHost,
    createRulePlatformGlobal,
    createRulePortShim,
    targetMeta
} from "./resolver/rule-host.ts";
import type { RulePortShim } from "./resolver/rule-host.ts";
import { createListenerScope } from "./runtime/listener-scope.ts";
import { isExtensionUrl, resolveExtensionEntry } from "./extension/extension-tags.ts";
import { createExtensionUi } from "./extension/extension-ui.ts";
import { createAsyncXhrClass, forEachAsync, mapAsync } from "./runtime/async-xhr.ts";
import { getUboCssForHost } from "../common/ubo-filters.ts";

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

    const AsyncXMLHttpRequest = createAsyncXhrClass(win);

    const uboCss =
        typeof __IMAGUS_UBO_FILTERS__ !== "undefined" && Array.isArray(__IMAGUS_UBO_FILTERS__)
            ? getUboCssForHost(win.location.hostname, __IMAGUS_UBO_FILTERS__)
            : "";
    let uboStyleEl: HTMLStyleElement | null = null;

    function applyUboCss() {
        if (!uboCss || !cfg?.hz?.nativeUboFilters || popup.state === -1) return;
        if (uboStyleEl && uboStyleEl.isConnected !== false) return;
        const parent = doc.head || doc.documentElement;
        if (!parent) return;
        const style = doc.createElement("style");
        style.setAttribute("data-imagus-ubo", "");
        style.textContent = uboCss;
        parent.appendChild(style);
        uboStyleEl = style;
    }

    function removeUboCss() {
        uboStyleEl?.remove();
        uboStyleEl = null;
    }

    const _ = function (msg: string) {
        return cfg?.messages?.[msg] || msg;
    };

    const isDisabled = function () {
        return !!cfg && cfg.hz.deactivate === 1;
    };

    const enableUntilPageReload = function () {
        if (!cfg || cfg.hz.deactivate !== 2 || !hover.target) return false;
        cfg.hz.deactivate = 1;
        input.freeze = false;
        return true;
    };

    const isUrlIgnored = function (url: unknown): boolean {
        if (!cfg.hz.grantUrlsEnabled || !cfg.grantUrls?.length || !url) return false;
        const grants = cfg.grantUrls;

        function checkUrl(targetUrl: string): boolean {
            for (const g of grants) {
                try {
                    if (g.op[1] && typeof g.url === "string") {
                        g.url = new RegExp(g.url, "i");
                    }
                    if (g.op[0] === "!" && matchesGrant(targetUrl, g)) {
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

    const checkIMG = (node: Element) => checkIMGHelper(node, doc);

    function getElementFromPoint(x: number, y: number) {
        return dom.root?.shadowRoot?.elementFromPoint(x, y) || doc.elementFromPoint(x, y);
    }

    const getElementsFromPoint = (x: number, y: number, importantFirst = true) =>
        getElementsFromPointHelper(x, y, importantFirst, doc);

    let flip: ReturnType<typeof createMediaActionHelpers>["flip"];
    let rotate: ReturnType<typeof createMediaActionHelpers>["rotate"];
    let copyImg: ReturnType<typeof createMediaActionHelpers>["copyImg"];
    let copyUrls: ReturnType<typeof createMediaActionHelpers>["copyUrls"];
    let shortcutActions: ReturnType<typeof createShortcutActions>;

    const mediaCache = createMediaCache();
    const timers = createTimerRegistry(win);
    const moveScope = createListenerScope();
    const wheelScope = createListenerScope();
    const fullzoomScope = createListenerScope();
    const dragScope = createListenerScope();
    const pauseScope = createListenerScope();

    function abortPopupListeners() {
        moveScope.abort();
        wheelScope.abort();
        fullzoomScope.abort();
        dragScope.abort();
        pauseScope.abort();
        shortcuts?.abortTransientListeners();
    }

    const dom: DomRefs = {
        root: null,
        box: null,
        popup: null,
        loader: null,
        hoverMark: null,
        cursorIndicator: null,
        media: null,
        video: null,
        videojs: null,
        image: null,
        caption: null,
        captionTime: null,
        gallery: null,
        preview: null,
        postview: null,
        helperLink: doc.createElement("a"),
        message: null
    };

    const popup: PopupState = {
        /* state
            -1 - turned off
            0 - uninitialized - dom.popup not created
            1 - hidden - dom.popup and dom.loader are in the DOM, but not displayed
            2 - hiding - dom.popup or dom.loader is hiding
            3 - loading - dom.loader is visible, but dom.image is hidden
            4 - visible - dom.image is visible
        */
        state: null as unknown as number,
        fullZoom: false,
        /* gallery state
            0 - not initialized
            1 - ready, hidden
            2 - visible
        */
        galleryState: 0,
        iFrame: undefined,
        hidePending: false,
        hideTime: null,
        x: 0,
        y: 0,
        x0: 0,
        y0: 0,
        boxMetrics: undefined,
        targetRect: null,
        anim: { maxDelay: 0 },
        loaderSize: {
            loaderWidth: 38,
            loaderHeight: 38,
            cursorWidth: 38,
            cursorHeight: 38
        },
        resizeMode: "",
        fullZoomDefaultSuspended: false,
        loaderMessage: null,
        palette: {
            load: "rgb(255, 255, 255)",
            R_load: "rgb(255, 204, 204)",
            res: "rgb(222, 255, 205)",
            R_res: "rgb(255, 234, 128)",
            R_js: "rgb(200, 200, 200)",
            pile_fg: "#000",
            pile_bg: "rgb(255, 255, 0)"
        }
    };

    const hover: HoverState = {
        target: null,
        node: null,
        nodeToReset: null,
        resolving: [],
        lastTargetStyle: { cursor: null, outline: null },
        lastEvent: null,
        lastScrollTarget: null,
        resolveDelay: 0,
        pileFlickerTimer: null,
        httpsRe: /^https?:\/\/(?:www\.)?/,
        pageProtocol: win.location.protocol.replace(/^(?!https?:).+/, "http:")
    };

    const media: MediaPlaybackState = {
        player: null,
        videojsLoading: false,
        onVideojsReady: null,
        extension: undefined
    };

    const input: InputState = {
        keymap: null,
        pauseIsDown: 0,
        contextEvent: null,
        capturedMoveEvent: null,
        mouseDownX: 0,
        mouseDownY: 0
    };

    function setState(state: number, force?: boolean) {
        if (popup.state !== -1 || force) {
            popup.state = state;
            if (!popup.iFrame) {
                sendCommand({
                    cmd: "to_frame",
                    state: popup.state,
                    fullZoom: popup.fullZoom
                });
            }
        }
    }

    function convertSieveRegexes() {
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
    }

    function show(msg?: string | boolean | null) {
        if (popup.iFrame) {
            sendCommand({
                cmd: "from_frame",
                msg: msg ?? undefined,
                x: popup.x,
                y: popup.y,
                x0: popup.x0,
                y0: popup.y0
            });
            return;
        }
        if (typeof msg === "string" && dom.loader) {
            cursor.HD_cursor(true);
            dom.box = dom.loader;
            dom.loader.style.backgroundColor = popup.palette[msg];
            if (msg[0] !== "R" && popup.state !== 3 && !popup.fullZoom) {
                setState(3);
                popup.loaderMessage = msg;
            }
        }
        if (msg) {
            if (popup.state === 2 && cfg.hz.waitHide) return;
            viewportDimensions();
            if (popup.state < 3 || popup.loaderMessage) {
                popup.loaderMessage = null;
                win.addEventListener("wheel", events.methods.onWheel as EventListener, {
                    capture: true,
                    passive: false,
                    signal: wheelScope.signal()
                });
            }
            if (msg === true && dom.popup && dom.loader && dom.media) {
                dom.box = dom.popup;
                dom.loader.classList.remove("show");
                dom.media.style.display = "block";
                const el = dom.media === dom.image ? dom.videojs : dom.image;
                if (el) el.style.display = "none";
                if (typeof dom.popup.cursor_hide === "function") dom.popup.cursor_hide();
            } else if (popup.state < 4 && dom.popup) {
                if (popup.anim.left || popup.anim.top) {
                    dom.popup.style.left = popup.x + "px";
                    dom.popup.style.top = popup.y + "px";
                }
                if (popup.anim.width || popup.anim.height)
                    dom.popup.style.width = dom.popup.style.height = "0";
            }
            if (
                dom.box &&
                (popup.state < 3 || dom.box === dom.loader) &&
                !dom.box.classList.contains("show") &&
                (((popup.anim.left || popup.anim.top) && dom.box === dom.popup) ||
                    dom.box === dom.loader)
            ) {
                // Prime the initial transition position before adding `.show`, without running
                // showHVR/setCursorHint twice.
                const [winW, winH] = events.getWinSize();
                const loaderPos = computeLoaderLayout({
                    x: popup.x,
                    y: popup.y,
                    winW,
                    winH,
                    loaderWidth: popup.loaderSize.loaderWidth,
                    loaderHeight: popup.loaderSize.loaderHeight,
                    placement: cfg.hz.placement,
                    minPopupDistance: cfg.hz.minPopupDistance
                });
                dom.box.style.left = Math.floor(loaderPos.left) + "px";
                dom.box.style.top = Math.floor(loaderPos.top) + "px";
            }
            dom.box?.classList.add("show");
            setState(dom.box === dom.loader ? 3 : 4);

            if (cfg.hz.fzDefault && !popup.fullZoomDefaultSuspended && popup.state === 4) {
                win.requestAnimationFrame(() => fullzoom.fzEnable());
            }
            dom.popup?.classList.toggle("album", !!targetMeta.getAlbumId(hover.target));
            if (hover.target?.title) {
                targetMeta.setSavedTitle(hover.target, hover.target.title);
                hover.target.title = "";
            }
        }
        const posX = popup.x;
        const posY = popup.y;
        let left: number | undefined;
        let top = 0;
        let width = 0;
        let height = 0;

        if ((msg === undefined && popup.state === 4) || msg === true) {
            msg = false;
            if (dom.media) {
                width = dom.media.naturalWidth;
                height = dom.media.naturalHeight;
                if (!width) {
                    msg = true;
                }
            }
        }

        if (popup.fullZoom) {
            if (!dom.box) dom.box = dom.loader;
            if (msg === false) {
                fullzoom.resize(popup.resizeMode || false);
                caption.updateCaption();
            } else events.methods.onMouseMove();
            return;
        }

        if (msg === false && popup.boxMetrics && dom.popup) {
            const [winW, winH] = events.getWinSize();
            const layout = computePopupLayout({
                x: posX,
                y: posY,
                pointerX: popup.x,
                pointerY: popup.y,
                winW,
                winH,
                width,
                height,
                dbox: popup.boxMetrics,
                tbox: popup.targetRect,
                rot: video.popupRotation() % 180 !== 0,
                capHeight: caption.getCapHeight(),
                placement: cfg.hz.placement,
                fullspace: cfg.hz.fullspace,
                scaleUp: cfg.hz.scaleUp,
                minPopupDistance: cfg.hz.minPopupDistance,
                isHelperTarget: hover.target === dom.helperLink,
                capPos: cfg.hz.capPos
            });
            left = layout.left;
            top = layout.top;
            dom.popup.style.width = layout.width + "px";
            dom.popup.style.height = layout.height + "px";
            caption.updateCaption();
        } else {
            const [winW, winH] = events.getWinSize();
            const loaderPos = computeLoaderLayout({
                x: posX,
                y: posY,
                winW,
                winH,
                loaderWidth: popup.loaderSize.loaderWidth,
                loaderHeight: popup.loaderSize.loaderHeight,
                placement: cfg.hz.placement,
                minPopupDistance: cfg.hz.minPopupDistance
            });
            left = loaderPos.left;
            top = loaderPos.top;
        }
        if (left !== undefined && dom.box) {
            dom.box.style.left = Math.floor(left) + "px";
            dom.box.style.top = Math.floor(top) + "px";
        }
        extensionUi?.positionSidebar();
        hoverMark.showHVR();
        cursor.setCursorHint();
    }

    async function onMessage(msg: unknown) {
        if (!msg || typeof msg !== "object" || !("cmd" in msg)) return;
        type ResolvedPayload = Record<string, unknown> & {
            ""?: unknown;
            idx?: number;
            loop?: string;
        };
        const payload = msg as ContentMessage;
        if (payload.cmd === "resolved") {
            const trg = hover.resolving[payload.id];
            const sieveArr = cfg.sieve as Record<string | number, { res?: unknown; loop?: number }>;
            const rule = sieveArr[payload.params.rule.id];
            delete hover.resolving[payload.id];
            if (!trg) return;
            if (!payload.return_url) domShell.create();
            if (!payload.cache && (payload.m === true || payload.params.rule.skip_resolve)) {
                if (!trg || trg !== hover.target) return;
                try {
                    if (rule.res === 1 && typeof payload.params.rule.req_res === "string") {
                        const AsyncFunction = async function () {}.constructor;
                        const debug = cfg.hz.debugRules ? "debugger;\n" : "";
                        if (payload.params.rule.req_res_async === true) {
                            const fn = AsyncFunction(
                                "$",
                                "cfg",
                                "XMLHttpRequest",
                                "__imagusMapAsync",
                                "__imagusForEachAsync",
                                `${debug}${payload.params.rule.req_res}`
                            );
                            rule.res = function (this: unknown, params: unknown) {
                                return fn.call(
                                    this,
                                    params,
                                    ruleCfg,
                                    AsyncXMLHttpRequest,
                                    mapAsync,
                                    forEachAsync
                                );
                            };
                        } else {
                            const fn = AsyncFunction(
                                "$",
                                "cfg",
                                `${debug}${payload.params.rule.req_res}`
                            );
                            rule.res = function (this: unknown, params: unknown) {
                                return fn.call(this, params, ruleCfg);
                            };
                        }
                    }
                    hover.node = trg;
                    payload.m = await (
                        rule.res as (this: unknown, params: unknown) => Promise<unknown> | unknown
                    ).call(ruleHost.host, payload.params);

                    if (trg !== hover.target) return;

                    if (dom.media?.filename && trg) {
                        targetMeta.setFilename(trg, dom.media.filename);
                    }
                } catch (ex: unknown) {
                    const errMsg = ex instanceof Error ? ex.message : String(ex);
                    if (trg !== hover.target) return;
                    if (cfg.hz.debugRules) domShell.showMsg("❌ " + errMsg);
                    console.error(
                        cfg.app?.name + ": [rule " + payload.params.rule.id + "] " + errMsg
                    );
                    if (!payload.return_url && trg === hover.target) show("R_js");
                    return 1;
                }

                const mObj =
                    payload.m && typeof payload.m === "object"
                        ? (payload.m as ResolvedPayload)
                        : null;
                if (isExtensionUrl(payload.m) || isExtensionUrl(mObj?.loop)) {
                    // Handle imagus://extension natively so the legacy [EXT] rule never executes.
                    payload.noloop = true;
                    const extData = targetMeta.getExtensionData(trg);
                    if (Array.isArray(extData)) {
                        payload.m = extData;
                    } else {
                        payload.m = null;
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
                            targetMeta.setAlbumId(trg, albumUrl);
                            if (mediaCache.hasAlbum(albumUrl)) {
                                const album = mediaCache.getAlbum(albumUrl)!;
                                payload.m = album[album[0]];
                            } else {
                                const clamped =
                                    Math.max(1, Math.min(Number(payload.idx), mArr.length)) || 1;
                                payload.idx = clamped;
                                mArr.unshift(clamped);
                                mediaCache.setAlbum(
                                    albumUrl,
                                    mArr as Parameters<typeof mediaCache.setAlbum>[1]
                                );
                                payload.m = mArr[clamped];
                                payload.idx = `${clamped}`;
                            }
                        } else payload.m = mArr[0];
                    }
                    const entry = payload.m as unknown[];
                    const resolvedExt = resolveExtensionEntry(entry, win.innerHeight);
                    const rawCaption = entry[1];
                    const resolvedSrc = resolvedExt ? resolvedExt.entry[0] : entry[0];
                    if (cfg.hz.capText && resolvedSrc) {
                        const savedCaption = targetMeta.getCaption(trg);
                        if (rawCaption) caption.prepareCaption(trg, rawCaption);
                        else if (/* cfg.hz.capLinkText && */ savedCaption) entry[1] = savedCaption;
                    } else if (resolvedSrc && rawCaption) {
                        caption.prepareCaption(trg, rawCaption);
                    }
                    if (entry[3]) {
                        targetMeta.setFilename(trg, entry[3] as string);
                    }
                    payload.m = resolvedSrc;
                } else payload.m = null;
            } else if (typeof payload.m !== "object" && typeof payload.m !== "string")
                payload.m = false;
            if (payload.m) {
                const trgAlbumId = targetMeta.getAlbumId(trg);
                if (
                    !payload.noloop &&
                    !trgAlbumId &&
                    typeof payload.m === "string" &&
                    (payload.loop ||
                        (rule.loop &&
                            rule.loop & (payload.params.rule.loop_param === "img" ? 2 : 1)))
                ) {
                    if (!payload.return_url && trg !== hover.target) return;
                    const loopTarget = { href: payload.m, target: trg };
                    targetMeta.setOriginalTarget(loopTarget as unknown as HTMLElement, trg);
                    payload.m = withRuleTarget(trg, () => hostFind(loopTarget));
                    if (payload.m === null || payload.m === 1) return payload.m;
                    else if (payload.m === false) {
                        if (!payload.return_url) show("R_res");
                        return payload.m;
                    }
                }
                if (payload.return_url) return payload.m;
                if (trg === hover.target)
                    if (trgAlbumId) gallery.album(payload.idx || "1");
                    else hostSet(payload.m);
                else {
                    if ((cfg.hz.preload ?? 0) > 1 || hover.preloading) hostPreload(payload.m);
                    targetMeta.setRemainingSources(trg, payload.m);
                }
            } else if (payload.return_url) {
                if (hover.target) targetMeta.setRemainingSources(hover.target, undefined);
                return payload.m;
            } else if (trg === hover.target) {
                const fallbackZoom = targetMeta.getFallbackZoom(trg);
                if (fallbackZoom) {
                    hostSet(fallbackZoom);
                    targetMeta.setFallbackZoom(trg, undefined);
                    return;
                }
                if (payload.m === false) {
                    events.methods.onMouseOver({ relatedTarget: trg } as never);
                    targetMeta.setCandidates(trg, true);
                    targetMeta.setRemainingSources(trg, undefined);
                } else show("R_res");
            }
        } else if (payload.cmd === "reinit") {
            mediaLoader.reset();
            resolver.resetAllNodes();
            ruleHost.resetExtension();
            ruleHost.clearScratch();
            rulePort.reset();
            mediaCache.clear();
            init(null, true);
            if (uboCss) {
                Port.listen(onMessage);
                sendCommand({ cmd: "hello" }, onMessage);
            } else {
                window.addEventListener("mousemove", onInitMouseMove, true);
            }
        } else if (payload.cmd === "hello") {
            init(null, true);
            init(payload as unknown as Record<string, unknown>);
        } else if (payload.cmd === "disable") {
            if (popup.state !== -1) {
                removeUboCss();
                mediaLoader.reset();
                setState(-1, true);
            }
        } else if (payload.cmd === "enable") {
            if (popup.state === -1) {
                setState(0, true);
                applyUboCss();
            }
        } else if (payload.cmd === "new_frame") {
            sendCommand({
                cmd: "to_frame",
                frameId: payload.frameId,
                state: popup.state,
                fullZoom: popup.fullZoom
            });
        } else if (payload.cmd === "from_frame") {
            onIframeMessage(
                payload as never,
                { dom, hover, popup },
                {
                    cache: mediaCache,
                    onMouseDown,
                    onContextMenu,
                    create: () => domShell.create(),
                    reset: () => mediaLoader.reset(),
                    resetNode: (node) => resolver.resetNode(node),
                    hide: (e) => mediaLoader.hide(e as never),
                    show: (msg) => show(msg),
                    showMsg: (msg) => domShell.showMsg(msg),
                    album: (idx) => gallery.album(idx),
                    set: (src) => hostSet(src),
                    runShortcutAction: (action, e) =>
                        shortcuts.runShortcutAction(action, e as never),
                    key_action: (e) => shortcuts.key_action(e as never),
                    keyup_modifierTap: (e) => shortcuts.keyup_modifierTap(e as never)
                }
            );
        } else if (payload.cmd === "to_frame") {
            if (!popup.iFrame) return;
            if (payload.reset) {
                mediaLoader.reset(undefined, undefined, false);
                return;
            }
            if (payload.state !== undefined) setState(payload.state, true);
            if (payload.fullZoom) fullzoom.fzEnable();
            else if (payload.fullZoom === false) fullzoom.fzDisable();
        }
    }

    function init(e?: Record<string, unknown> | null, deinit?: boolean) {
        if (deinit) {
            removeUboCss();
            mediaLoader.reset();
            abortPopupListeners();
            timers.clearAll();
            setState(0, true);
            if (dom.root) {
                doc.documentElement.removeChild(dom.root);
                dom.root =
                    dom.box =
                    dom.popup =
                    dom.loader =
                    dom.hoverMark =
                    dom.media =
                    dom.video =
                    dom.videojs =
                    dom.image =
                    dom.caption =
                    hover.target =
                    dom.cursorIndicator =
                    dom.preview =
                    dom.postview =
                        null;
            }
            hover.lastScrollTarget = null;
        } else {
            if (popup.iFrame === undefined) {
                popup.iFrame = !!e?.isIframe;
                win.addEventListener("keydown", shortcuts.key_action as unknown as EventListener, {
                    capture: !popup.iFrame
                });
                win.addEventListener("keyup", shortcuts.key_action as unknown as EventListener, {
                    capture: !popup.iFrame
                });
            }

            if (e !== undefined) {
                if (!e) {
                    initOnMouseMoveEnd();
                    return;
                }
                setCfg(e.prefs as AppConfig);
                ruleApp.name = cfg?.app?.name ?? "";
                if (cfg && !isDisabled() && cfg.hz.actTrigger === "0")
                    setCfg(null as unknown as AppConfig);
                if (e.disabled) {
                    setState(-1, true);
                }
                input.freeze = !isDisabled();
                if (!cfg) {
                    initOnMouseMoveEnd();
                    return;
                }
                applyUboCss();
                cfg._freezeTriggerEventKey = (cfg.hz.actTrigger ?? "").toLowerCase() + "Key";
                convertSieveRegexes();
                shortcuts.loadKeymap();
                const pageLoaded = function () {
                    doc.removeEventListener("DOMContentLoaded", pageLoaded);
                    if (doc.body) targetMeta.setCandidates(doc.body, true);
                    if (cfg.hz.preload === 3) preload.preload();
                    domShell.create();
                };
                if (doc.readyState === "loading")
                    doc.addEventListener("DOMContentLoaded", pageLoaded);
                else pageLoaded();
            } else if (!cfg?.sieve) {
                initOnMouseMoveEnd();
                return;
            }
            viewportDimensions();
            Port.listen(onMessage);
        }
        const listenerMethod: "removeEventListener" | "addEventListener" = deinit
            ? "removeEventListener"
            : "addEventListener";
        doc[listenerMethod]("wheel", events.methods.onPageScroll as EventListener, {
            capture: true,
            passive: true
        });
        if (!popup.iFrame) {
            doc.documentElement[listenerMethod](
                "mouseleave",
                events.methods.onMouseLeave as EventListener,
                false
            );
            doc[listenerMethod]("mouseleave", events.methods.onMouseLeave as EventListener, false);
        }
        doc[listenerMethod]("visibilitychange", events.methods.onVisibilityChange, true);
        win[listenerMethod]("blur", events.methods.onBlur, true);
        win[listenerMethod]("contextmenu", onContextMenu as EventListener, true);
        win[listenerMethod]("mouseover", events.methods.onMouseOver as EventListener, true);
        win[listenerMethod]("mousedown", onMouseDown as EventListener, true);
        win[listenerMethod]("mouseup", releaseFreeze, true);
        win[listenerMethod]("dragend", releaseFreeze, true);
        if (!popup.iFrame) win[listenerMethod]("resize", events.methods.onWinResize);
        initOnMouseMoveEnd(!!input.capturedMoveEvent);
        if (!win.MutationObserver) return;
        if (hover.mutObserver) {
            hover.mutObserver.disconnect();
            hover.mutObserver = null;
        }
        if (deinit) return;

        hover.mutObserver = new win.MutationObserver(function (muts: MutationRecord[]) {
            let index = muts.length;
            while (index--) {
                const mutation = muts[index];
                const trg = mutation.target as HTMLElement & { alt?: string };
                const attr = mutation.attributeName;
                notTRG: if (trg !== hover.target) {
                    if (hover.target)
                        if (trg.contains(hover.target) || hover.target.contains(trg)) break notTRG;
                    resolver.attrObserver(trg, attr === "style", mutation.oldValue);
                    continue;
                }
                if (attr === "title" || attr === "alt") {
                    if (trg[attr] === "") continue;
                } else if (attr === "style") {
                    const bgImg = trg.style.backgroundImage;
                    if (!bgImg) continue;
                    if (!shouldResetForStyleChange(mutation.oldValue, bgImg)) continue;
                }
                hover.nodeToReset = trg;
            }
        });
        hover.mutObserverConf = {
            attributes: true,
            attributeOldValue: true,
            attributeFilter: ["href", "src", "style", "alt", "title"]
        };
    }

    function onInitMouseMove(e: MouseEvent) {
        if (popup.state < 0) return;
        if (input.capturedMoveEvent) {
            input.capturedMoveEvent = e;
            return;
        }
        input.capturedMoveEvent = e;
        Port.listen(onMessage);
        sendCommand({ cmd: "hello" }, onMessage);
    }

    function initOnMouseMoveEnd(triggerMouseover?: boolean) {
        window.removeEventListener("mousemove", onInitMouseMove, true);
        if (cfg && triggerMouseover && (!popup.x || popup.state !== null))
            events.methods.onMouseOver(input.capturedMoveEvent as never);
        delete input.capturedMoveEvent;
    }

    const seekMediaBy = (seconds: number, e?: Event) =>
        media.player && seekMediaByHelper(media.player, seconds, e);
    const changeMediaVolume = (delta: number) =>
        media.player && changeMediaVolumeHelper(media.player, delta);
    const changeMediaSpeed = (delta: number) =>
        media.player && changeMediaSpeedHelper(media.player, delta);
    const stepMediaFrame = (direction: number) =>
        media.player &&
        stepMediaFrameHelper(media.player, Boolean(media.player._isAudio), direction);

    let domShell: ReturnType<typeof createDomShell>;
    let events: ReturnType<typeof createEventController>;
    let caption: ReturnType<typeof createCaptionMethods>;
    let mediaLoader: ReturnType<typeof createMediaLoader>;
    let cursor: ReturnType<typeof createCursorMethods>;
    let hoverMark: ReturnType<typeof createHoverMarkMethods>;
    let preload: ReturnType<typeof createPreloadMethods>;
    let gallery: ReturnType<typeof createGalleryMethods>;
    let video: ReturnType<typeof createVideoMethods>;
    let fullzoom: ReturnType<typeof createFullzoomMethods>;
    let resolver: ReturnType<typeof createResolverMethods>;
    let shortcuts: ReturnType<typeof createShortcutMethods>;
    let extensionUi: ReturnType<typeof createExtensionUi>;

    ({ flip, rotate, copyImg, copyUrls } = createMediaActionHelpers(
        { dom, hover, media, popup },
        win,
        doc,
        {
            _,
            cache: mediaCache,
            timers,
            popupRotation: () => video.popupRotation(),
            setPlayerNaturalSize: () => video.setPlayerNaturalSize(),
            show: () => show(),
            showMsg: (msg) => domShell.showMsg(msg),
            onMouseMove: (xyImg) => events.methods.onMouseMove(xyImg as never),
            isVideo: () => events.methods.isVideo()
        }
    ));

    domShell = createDomShell({ dom, popup }, win, doc, {
        timers,
        content_onerror: (event) => mediaLoader.content_onerror(dom.image, event),
        content_onload: (event) =>
            dom.image && mediaLoader.content_onload.call(dom.image as HTMLImageElement, event),
        isVideo: () => events.methods.isVideo(),
        setCursorHint: (show) => cursor.setCursorHint(show),
        resize: (mode) => fullzoom.resize(mode),
        createCAP: () => caption.createCAP(),
        galleryClick: (event) => gallery.galleryClick(event),
        reset: () => mediaLoader.reset()
    });
    const { injectCss, injectJs, transitionOnce } = domShell;

    events = createEventController({ dom, hover, input, media, popup }, win, doc, {
        cache: mediaCache,
        timers,
        moveScope,
        dragScope,
        isDisabled,
        enableUntilPageReload,
        rotate,
        getElementsFromPoint,
        checkIMG,
        _preload: (src) => hostPreload(src),
        album: (idx, manual) => gallery.album(idx, manual),
        create: () => domShell.create(),
        find: (trg, x, y, srcOnly) => hostFind(trg, x, y, srcOnly),
        onFzDragEnd: () => fullzoom.fzDragEnd(),
        gallery: (state) => gallery.gallery(state),
        getCapHeight: () => caption.getCapHeight(),
        hide: (e) =>
            mediaLoader.hide(e as { relatedTarget?: EventTarget | null } | boolean | undefined),
        hideCaption: (opts) => caption.hideCaption(opts),
        isVideo: () => events.methods.isVideo(),
        key_action: (e) => shortcuts.key_action(e),
        keyup_freeze: () => shortcuts.keyup_freeze(),
        popupRotation: () => video.popupRotation(),
        reset: (e, keepAlbum, toFrame) => mediaLoader.reset(e, keepAlbum, toFrame),
        resetNode: (node, keepAlbum) => resolver.resetNode(node, keepAlbum),
        resize: (mode, xy) => fullzoom.resize(mode, xy ?? undefined),
        resolve: (url, rule, trg, nowait) => resolver.resolve(url, rule as never, trg, nowait),
        runShortcutAction: (action, e) =>
            shortcuts.runShortcutAction(action, e as KeyboardEvent | MouseEvent | undefined),
        set: (src) => hostSet(src),
        setCursor: (c) => cursor.setCursor(c),
        setCursorHint: (show, target, hint) => cursor.setCursorHint(show, target, hint),
        show: (msg) => show(msg),
        showHVR: (visible, target) => hoverMark.showHVR(visible, target),
        updateCaption: (e, width, height) => caption.updateCaption(e, width, height)
    });
    const { releaseFreeze, onMouseDown, onContextMenu, viewportDimensions, resetWheelState } =
        events;

    shortcutActions = createShortcutActions({ dom, hover, input, media, popup }, win, {
        cache: mediaCache,
        seekMediaBy: (seconds, e) => seekMediaBy(seconds, e as Event | undefined),
        changeMediaVolume,
        changeMediaSpeed,
        stepMediaFrame,
        flip: (ori) => flip(Boolean(ori)),
        rotate,
        copyImg,
        copyUrls: (e) => copyUrls(e as Event | null | undefined),
        setResizeMode: (mode, e) => fullzoom.setResizeMode(mode, e as Event | null | undefined),
        album: (idx, manual) => gallery.album(idx, manual),
        cycleCaptionState: () => caption.cycleCaptionState(),
        fzDisable: () => fullzoom.fzDisable(),
        fzEnable: (e) => fullzoom.fzEnable(e as MouseEvent | KeyboardEvent | null | undefined),
        gallery: () => gallery.gallery(),
        hiResToggle: (e) => gallery.hiResToggle(e as KeyboardEvent | undefined),
        isFullscreenVideo: () => events.methods.isFullscreenVideo(),
        pauseScope,
        onKeyupPause: (e) => shortcuts.keyup_pause(e as unknown as KeyboardEvent),
        onMouseOver: (e) => events.methods.onMouseOver(e as MouseEvent),
        preload: () => preload.preload(),
        reset: (preventImmediateHover) => mediaLoader.reset(preventImmediateHover),
        resize: (mode) => fullzoom.resize(mode),
        show: () => show(),
        toggleCaptionWrap: () => caption.toggleCaptionWrap(),
        toggleFullscreen: () => fullzoom.toggleFullscreen()
    });

    const ruleCfg = createRuleConfigView(() => cfg);

    const ruleHost = createRuleHost(
        { dom, hover, media, cache: mediaCache },
        {
            find: (...args) =>
                resolver.find(
                    args[0] as never,
                    args[1] as never,
                    args[2] as never,
                    args[3] as never
                ),
            album: (...args) => gallery.album(args[0] as never, args[1] as never),
            show: (...args) => show(args[0] as never),
            set: (...args) => mediaLoader.set(args[0]),
            createCAP: () => caption.createCAP(),
            prepareCaption: (...args) => caption.prepareCaption(args[0] as HTMLElement, args[1]),
            updateCaption: (...args) =>
                caption.updateCaption(args[0] as never, args[1] as never, args[2] as never),
            onMessage: (...args) => onMessage(args[0]),
            _preload: (...args) => preload._preload(args[0])
        }
    );

    const withRuleTarget = <T>(target: HTMLElement | null, fn: () => T): T => {
        const prevTarget = hover.target;
        const prevNode = hover.node;
        hover.target = target;
        hover.node = target;
        try {
            return fn();
        } finally {
            hover.target = prevTarget;
            hover.node = prevNode;
        }
    };

    const hostFind = (trg: unknown, x?: number, y?: number, srcOnly?: boolean) =>
        (ruleHost.host.find as (...args: unknown[]) => unknown).call(
            ruleHost.host,
            trg,
            x,
            y,
            srcOnly
        );
    const hostSet = (src: unknown) =>
        (ruleHost.host.set as (src: unknown) => unknown).call(ruleHost.host, src);
    const hostPreload = (src: unknown) =>
        (ruleHost.host._preload as (src: unknown) => unknown).call(ruleHost.host, src);

    // Scoped globals consumed by upstream sieve rules in the isolated USER_SCRIPT world.
    const rulePort = createRulePortShim(
        (msg, onReply) => {
            sendCommand(msg as never, onReply as never);
        },
        (msg) => {
            void onMessage(msg);
        }
    );
    const ruleApp = { name: "" };
    const ruleGlobals = globalThis as typeof globalThis & {
        Port?: RulePortShim;
        platform?: { firefox: boolean };
        app?: { name: string };
    };
    ruleGlobals.Port = rulePort.port;
    ruleGlobals.platform = createRulePlatformGlobal(runtimePlatform);
    ruleGlobals.app = ruleApp;

    caption = createCaptionMethods({ dom, hover, media, popup }, win, doc, {
        cache: mediaCache,
        timers,
        create: () => domShell.create(),
        popupRotation: () => video.popupRotation(),
        show: (msg) => show(msg)
    });

    cursor = createCursorMethods({ dom, hover, popup }, win, doc, {
        isDisabled,
        getElementFromPoint,
        getWinSize: events.getWinSize,
        create: () => domShell.create(),
        shouldScroll: (e, target) => events.methods.shouldScroll(e, target)
    });

    hoverMark = createHoverMarkMethods({ dom, hover, popup }, win, {
        timers,
        create: () => domShell.create()
    });

    preload = createPreloadMethods({ hover, popup }, doc, {
        timers,
        httpPrepend: (url) => resolver.httpPrepend(url),
        find: (node) => withRuleTarget(node, () => hostFind(node))
    });

    gallery = createGalleryMethods(
        { dom, hover, media, popup },
        {
            cache: mediaCache,
            timers,
            parseExtensionItem: (item) => mediaLoader.parseExtensionItem(item) as never,
            resetNode: (node, keepAlbum) => resolver.resetNode(node, keepAlbum),
            hideCaption: (opts) => caption.hideCaption(opts),
            prepareCaption: (trg, text) => caption.prepareCaption(trg, text),
            set: (src) => hostSet(src),
            _preload: (src) => hostPreload(src),
            fzEnable: () => fullzoom.fzEnable(),
            httpPrepend: (url) => resolver.httpPrepend(url),
            show: (msg) => show(msg)
        }
    );

    video = createVideoMethods(
        { dom, hover, media },
        {
            injectCss,
            injectJs,
            onWinResize: () => events.methods.onWinResize(),
            show: (flag) => show(flag),
            content_onready: () => mediaLoader.content_onready(),
            content_onerror: (e) => mediaLoader.content_onerror(media.player, e),
            updateCaption: (e) => caption.updateCaption(e)
        }
    );

    fullzoom = createFullzoomMethods({ dom, hover, media, popup }, win, doc, {
        transitionOnce,
        getMdownstart: events.getMdownstart,
        setMdownstart: events.setMdownstart,
        viewportDimensions,
        getWinSize: events.getWinSize,
        switchToHiResInFZ: () => gallery.switchToHiResInFZ(),
        onMouseMove: events.methods.onMouseMove as (
            xyImg?: Array<number | boolean | null> | MouseEvent,
            incrementalZoom?: boolean
        ) => void,
        moveScope,
        fullzoomScope,
        dragScope,
        setCursorHint: () => cursor.setCursorHint(),
        setCursor: (c) => cursor.setCursor(c),
        show: () => show(),
        reset: (preventImmediateHover) => mediaLoader.reset(preventImmediateHover),
        gallery: () => gallery.gallery(),
        isVideo: () => events.methods.isVideo(),
        popupRotation: () => video.popupRotation(),
        getCapHeight: () => caption.getCapHeight()
    });

    resolver = createResolverMethods({ dom, hover, popup }, win, doc, {
        cache: mediaCache,
        timers,
        ruleHost: ruleHost.host,
        isDisabled,
        isUrlIgnored,
        getElementsFromPoint,
        getTopWinSize: events.getTopWinSize,
        isEnlargeable: (img, src, isContainer) =>
            mediaLoader.isEnlargeable(img as never, src as never, isContainer),
        onMessage: (msg) => onMessage(msg),
        prepareCaption: (trg, text) => caption.prepareCaption(trg, text),
        showMsg: (msg) => domShell.showMsg(msg)
    });

    shortcuts = createShortcutMethods({ dom, hover, input, media, popup }, win, {
        isDisabled,
        pauseScope,
        enableUntilPageReload,
        shortcutActions,
        setCursorHint: (e) => cursor.setCursorHint(e),
        onMouseMove: (e) => events.methods.onMouseMove(e as never),
        onMouseOver: (e) => events.methods.onMouseOver(e),
        mover: (e) => events.methods.mover(e as never),
        load: (src) => events.methods.load(src),
        isVideo: () => events.methods.isVideo()
    });

    extensionUi = createExtensionUi({ dom, media, popup }, win, doc);

    mediaLoader = createMediaLoader({ dom, popup, hover, media, input }, win, doc, {
        cache: mediaCache,
        timers,
        rotate,
        resetWheelState,
        getTopWinSize: events.getTopWinSize,
        create: () => domShell.create(),
        show: (msg) => show(msg),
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
        setState: (state, force) => setState(state, force),
        showHVR: (visible, target) => hoverMark.showHVR(visible, target),
        setCursor: (c) => cursor.setCursor(c),
        gallery: (state) => gallery.gallery(state),
        abortMoveListeners: () => moveScope.abort(),
        abortPopupListeners,
        onPageScroll: () => events.methods.onPageScroll(),
        renderExtension: (ext) => extensionUi.render(ext),
        resetExtension: () => extensionUi.reset()
    });

    if (uboCss) {
        Port.listen(onMessage);
        sendCommand({ cmd: "hello" }, onMessage);
    } else {
        window.addEventListener("mousemove", onInitMouseMove, true);
    }
})(window, document);
