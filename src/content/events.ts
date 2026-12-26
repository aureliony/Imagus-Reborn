"use strict";

import { Port, cfg, sendRuntimeMessage } from "../common/app.ts";
import { serializeEvent, pdsp, checkBG } from "./utils.ts";
import { computeFullZoomBox } from "./fullzoom.ts";

import type { MediaCache, TimerRegistry, ViewerState } from "../types/viewer.ts";

interface EventMouseLike {
    type?: string;
    target?: EventTarget | null;
    relatedTarget?: EventTarget | null;
    clientX?: number;
    clientY?: number;
    pageX?: number;
    pageY?: number;
    screenX?: number;
    screenY?: number;
    button?: number;
    buttons?: number;
    which?: number;
    detail?: number;
    timeStamp?: number;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
    deltaY?: number;
    fromIframe?: boolean;
    IMGS_?: boolean;
    0?: boolean | number;
    1?: number;
    2?: number;
    3?: number;
    preventDefault?: () => void;
    stopPropagation?: () => void;
    stopImmediatePropagation?: () => void;
}

type EventViewer = Pick<
    ViewerState,
    | "BOX"
    | "CAP"
    | "CNT"
    | "CUR"
    | "DBOX"
    | "DIV"
    | "GLR"
    | "IMG"
    | "ROOT"
    | "TBAR"
    | "TRG"
    | "VID"
    | "VIDEOJS"
    | "anim"
    | "contextEvent"
    | "fullZm"
    | "galleryState"
    | "hideTime"
    | "iFrame"
    | "keymap"
    | "lastEvent"
    | "lastTRGStyle"
    | "nodeToReset"
    | "resizeMode"
    | "state"
    | "wh"
    | "x"
    | "x0"
    | "y"
    | "y0"
> & {
    SRC?: unknown;
    fireHide: boolean | number;
    freeze?: boolean | number;
    lastScrollTRG: EventTarget | boolean | null;
    TBOX: {
        left: number;
        right: number;
        top: number;
        bottom: number;
        width: number;
        height: number;
        Left?: number;
        Right?: number;
        Top?: number;
        Bottom?: number;
    } | null;
    keyup_freeze_on?: boolean;
    lastScrollTime?: number;
    md_x: number;
    md_y: number;
};

interface EventWin extends Window {
    fullScreen?: boolean;
}

interface EventDeps {
    cache: MediaCache;
    timers: TimerRegistry;
    isDisabled(): boolean;
    enableUntilPageReload(): void;
    rotate(deg?: number | boolean): void;
    getElementsFromPoint(x: number, y: number): Element[];
    checkIMG(el: Element): unknown;
    _preload(src: unknown): void;
    album(idx: string | number | boolean, manual?: boolean): void;
    create(): void;
    find(trg: unknown, x?: number, y?: number, srcOnly?: boolean): unknown;
    fzDragEnd(e?: Event): void;
    gallery(state?: number): void;
    getCapHeight(): number;
    hide(e?: Event | EventMouseLike | boolean): void;
    hideCaption(opts?: { resetBadge?: boolean; resetTime?: boolean }): void;
    isVideo(): boolean;
    key_action(e: KeyboardEvent | MouseEvent): void;
    keyup_freeze(): void;
    popupRotation(): number;
    reset(e?: Event | boolean | null, keepAlbum?: boolean, toFrame?: boolean): void;
    resetNode(node: HTMLElement | null, keepAlbum?: boolean): void;
    resize(mode?: string | number | boolean, xy?: number[] | null): void;
    resolve(url: string, rule: unknown, trg: HTMLElement, nowait?: boolean): unknown;
    runShortcutAction(action: string, e?: Event): void;
    set(src: unknown): void;
    setCursor(cursor?: string): void;
    setCursorHint(show?: boolean | EventMouseLike, target?: unknown, hint?: string): void;
    show(msg?: string | boolean): void;
    showHVR(show?: boolean, target?: unknown): void;
    tbarClick(e: Event): void;
    updateCaption(e?: Event | null, width?: number, height?: number): void;
}

/**
 * Owns viewport tracking, pointer/wheel/scroll state, and hover/move/click
 * interaction handlers for the content script.
 */
export function createEventController(
    viewer: EventViewer,
    win: EventWin,
    doc: Document,
    {
        cache,
        timers,
        isDisabled,
        enableUntilPageReload,
        rotate,
        getElementsFromPoint,
        checkIMG,
        _preload,
        album,
        create,
        find,
        fzDragEnd,
        gallery,
        getCapHeight,
        hide,
        hideCaption,
        isVideo,
        key_action,
        keyup_freeze,
        popupRotation,
        reset,
        resetNode,
        resize,
        resolve,
        runShortcutAction,
        set,
        setCursor,
        setCursorHint,
        show,
        showHVR,
        tbarClick,
        updateCaption
    }: EventDeps
) {
    let mdownstart: number | boolean | null = null;
    let winW = 0;
    let winH = 0;
    let topWinW = 0;
    let topWinH = 0;

    // Smooth scroll support (trackpad / smooth-scroll mouse)
    let wheelRAF: number | null = null;
    let wheelDeltaAccum = 0;
    let albumDeltaAccum = 0;
    let wheelLastXY: number[] | null = null;
    let albumDeltaTimer: ReturnType<typeof setTimeout> | undefined;
    let lastZoomScrollTime = 0;

    function savePointerPos(e: EventMouseLike) {
        if (e.clientX !== undefined) viewer.x = e.clientX;
        if (e.clientY !== undefined) viewer.y = e.clientY;

        if (
            e.screenX !== undefined &&
            e.screenY !== undefined &&
            e.clientX !== undefined &&
            e.clientY !== undefined
        ) {
            viewer.x0 = e.screenX - e.clientX;
            viewer.y0 = e.screenY - e.clientY;
        }
    }

    function resetWheelState() {
        if (wheelRAF) {
            cancelAnimationFrame(wheelRAF);
            wheelRAF = null;
        }
        wheelDeltaAccum = 0;
        albumDeltaAccum = 0;
        clearTimeout(albumDeltaTimer);
    }

    function applyAccumulatedZoom() {
        wheelRAF = null;
        const delta = wheelDeltaAccum;
        wheelDeltaAccum = 0;
        if (delta === 0 || !viewer.fullZm) return;
        resize(delta, wheelLastXY);
    }

    function viewportDimensions(targetDoc?: Document) {
        const activeDoc = targetDoc || doc;
        const rootEl =
            (activeDoc.compatMode === "BackCompat" && activeDoc.body) || activeDoc.documentElement;
        const width = rootEl.clientWidth;
        const height = rootEl.clientHeight;
        if (targetDoc) return { width, height };
        if (width === winW && height === winH) return;
        winW = width;
        winH = height;
        topWinW = width;
        topWinH = height;
    }

    function releaseFreeze(e?: MouseEvent | Event) {
        if (typeof viewer.freeze === "number") {
            viewer.freeze = !isDisabled();
            return;
        }
        if (e && e.type === "mouseup") {
            const me = e as MouseEvent;
            const target = me.composedPath?.()[0] as Node | undefined;
            if ([1, 3, 4].includes(me.button)) {
                if (me.button === 1 && target && viewer.TBAR?.contains(target)) {
                    // middle click on the toolbar
                    tbarClick(me);
                } else {
                    key_action(me);
                }
                return;
            }
            if (target !== viewer.ROOT || viewer.fullZm || me.button !== 0) return;
            if (me.ctrlKey || me.shiftKey || me.altKey) return;
            if (viewer.md_x !== me.clientX || viewer.md_y !== me.clientY) return;
            reset(true);
            return;
        }
        if (viewer.keyup_freeze_on) keyup_freeze();
    }

    function onMouseDown(e: MouseEvent & { fromIframe?: boolean }) {
        if (!cfg || !e.isTrusted || viewer.state < 0) return;
        const root = doc.compatMode && doc.compatMode[0] === "B" ? doc.body : doc.documentElement;
        if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return;
        const target = e.composedPath?.()[0] as (HTMLElement & { href?: string }) | undefined;

        const isRightButton = e.button === 2;
        let shouldFreeze =
            isRightButton && viewer.freeze && viewer.SRC !== undefined && !isDisabled();

        if (viewer.fireHide && viewer.state < 3 && !shouldFreeze) {
            methods.m_over({ relatedTarget: viewer.TRG });
            if (!viewer.freeze || viewer.lastScrollTRG) viewer.freeze = 1;
            return;
        }
        if (e.button === 0) {
            if (isVideo() && target?.closest?.(".vjs-control-bar")) return;

            if (viewer.fullZm) {
                if (e.fromIframe) return;
                if (e.ctrlKey || (target && viewer.CAP?.contains(target)) || viewer.fullZm === 2) {
                    mdownstart = true;
                    pdsp(e);
                    viewer.fullZm = 3;
                    setCursor("grabbing");
                    viewer.DIV?.classList.add("dragging");
                    if (viewer.CUR) viewer.CUR.classList.remove("show");
                    win.addEventListener("mouseup", fzDragEnd, true);
                }
                return;
            }
            if (target === viewer.CNT) {
                viewer.md_x = e.clientX;
                viewer.md_y = e.clientY;
                return;
            }
            if (viewer.fireHide)
                methods.m_over({
                    relatedTarget: viewer.TRG,
                    clientX: e.clientX,
                    clientY: e.clientY
                });
            if (!viewer.freeze || viewer.lastScrollTRG) viewer.freeze = 1;

            if (viewer.iFrame) {
                sendRuntimeMessage({
                    cmd: "from_frame",
                    event: serializeEvent(e as unknown as Record<string, unknown>)
                });
            }

            return;
        }

        // middle button pressed
        if (
            e.button === 1 &&
            ((target && viewer.TBAR?.contains(target)) || // on the toolbar
                (viewer.state === 4 && viewer.keymap?.usesKey("M1"))) // visible and the middle button is bound
        ) {
            e.preventDefault();
            return;
        }

        if (!isRightButton) return;
        if (cfg.hz.actTrigger === "m2") {
            enableUntilPageReload();
            shouldFreeze = isDisabled();
            if (viewer.fireHide && shouldFreeze) {
                const srcObj =
                    viewer.SRC && typeof viewer.SRC === "object"
                        ? (viewer.SRC as { m2?: unknown })
                        : null;
                viewer.SRC = {
                    m2: viewer.SRC === null ? viewer.TRG?.IMGS_c_resolved : srcObj?.m2 || viewer.SRC
                };
            }
        } else if (viewer.keyup_freeze_on) {
            keyup_freeze();
            viewer.freeze = viewer.freeze ? 1 : 0;
        }
        mdownstart = e.timeStamp;
        viewer.md_x = e.clientX;
        viewer.md_y = e.clientY;

        if (target?.href || (target?.parentNode as (Node & { href?: string }) | null)?.href) {
            e.preventDefault();
        }

        if (viewer.iFrame) {
            sendRuntimeMessage({
                cmd: "from_frame",
                event: serializeEvent(e as unknown as Record<string, unknown>)
            });
            return;
        }

        if (
            viewer.state > 2 &&
            (cfg.hz.fzOnPress === 1 || cfg.hz.fzOnPress === 2) &&
            !viewer.fullZm
        ) {
            timers.clear("cursor_hide");
            timers.clear("cursor_wait");
            if (target) {
                const oldCursor = target.style.cursor;
                const oldTarget = target;
                oldTarget.style.cursor = "progress";
                timers.setTimeout(
                    "cursor_wait",
                    () => {
                        oldTarget.style.cursor = oldCursor;
                    },
                    300
                );
            }
        }
    }

    function onContextMenu(e: MouseEvent & { fromIframe?: boolean }) {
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

        const elapsed = e.timeStamp - Number(mdownstart) >= 300;
        mdownstart = null;

        const shouldFullZoom =
            viewer.state > 2 &&
            ((elapsed && cfg.hz.fzOnPress === 2) ||
                (!elapsed && !viewer.fullZm && cfg.hz.fzOnPress === 1));

        if (shouldFullZoom) {
            runShortcutAction(
                viewer.fullZm || e.shiftKey ? "view.fullZoomOtherMode" : "view.fullZoom"
            );
            pdsp(e);
            return;
        }

        const srcObj =
            viewer.SRC && typeof viewer.SRC === "object" ? (viewer.SRC as { m2?: unknown }) : null;
        const hasAltSrc = viewer.state < 3 && srcObj?.m2 !== undefined;

        if (hasAltSrc) {
            if (elapsed) return;
            methods.load(srcObj.m2);
            viewer.SRC = undefined;
            pdsp(e);
            return;
        }

        if (elapsed && viewer.state > 2 && !viewer.fullZm && cfg.hz.fzOnPress === 1) {
            return;
        }

        if (
            (viewer.DIV && viewer.DIV.contains(e.target as Node)) ||
            (viewer.ROOT && e.target === viewer.ROOT)
        ) {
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
                elements.find((el: Element) => tags.includes(el?.nodeName?.toUpperCase())) ||
                elements[0];
            if (!target) return;
            const imgSrc =
                checkIMG(target) || checkBG(win.getComputedStyle(target).backgroundImage);

            if (imgSrc) {
                viewer.TRG = viewer.nodeToReset = target as HTMLElement;
                viewer.fireHide = true;
                savePointerPos(e as unknown as EventMouseLike);
                set(Array.isArray(imgSrc) ? imgSrc[0] : imgSrc);
                pdsp(e);
            }
        }
    }

    const methods = {
        onVisibilityChange: function (e: Event) {
            if (doc.hidden) {
                setCursorHint(false);
                if (!viewer.fullZm && viewer.fireHide)
                    methods.m_over({ relatedTarget: viewer.TRG });
            } else if (!viewer.fullZm) {
                releaseFreeze(e);
            }
        },

        onPageScroll: function (e?: Event) {
            if (e) {
                if (viewer.fullZm) return;
                if (!(e.target as HTMLElement | null)?.IMGS_ && e.target !== viewer.ROOT) {
                    if (viewer.lastScrollTRG && viewer.lastScrollTRG !== e.target) {
                        viewer.lastScrollTRG = false;
                    } else if (viewer.lastScrollTRG !== false) {
                        viewer.lastScrollTRG = e.target;
                    }
                }
            }
            if (viewer.freeze || viewer.keyup_freeze_on) return;
            if (e) {
                if (viewer.fireHide) methods.m_over({ relatedTarget: viewer.TRG });
                savePointerPos(e as EventMouseLike);
            }
            viewer.freeze = true;
            win.addEventListener("mousemove", methods.mover, true);
        },

        mover: function (e: MouseEvent) {
            if (viewer.x === e.clientX && viewer.y === e.clientY) return;
            win.removeEventListener("mousemove", methods.mover, true);
            if (viewer.keyup_freeze_on) {
                viewer.lastScrollTRG = null;
                return;
            }
            if (viewer.freeze === true) viewer.freeze = !isDisabled();
            if (viewer.lastScrollTRG !== e.target) {
                if (viewer.hideTime !== null) viewer.hideTime -= 1e3;
                methods.m_over(e as unknown as EventMouseLike);
            }
            viewer.lastScrollTRG = null;
        },

        shouldScroll: function (
            e?:
                | (Event & {
                      clientX?: number;
                      clientY?: number;
                      altKey?: boolean;
                      shiftKey?: boolean;
                      ctrlKey?: boolean;
                  })
                | null,
            target?: Element | null
        ) {
            const gap = 100;
            const posX = e?.clientX ?? viewer.x;
            const posY = e?.clientY ?? viewer.y;
            target ||= e?.target instanceof Element ? e.target : null;
            const isScroll =
                viewer.TRG &&
                cfg.hz.pileWheel &&
                !e?.altKey &&
                (!viewer.fullZm ||
                    e?.shiftKey ||
                    posX < gap ||
                    posY < gap ||
                    win.innerWidth - posX < gap ||
                    win.innerHeight - posY < gap ||
                    (target && !viewer.DIV?.contains(target)));
            if (
                isVideo() &&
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
            return (
                Boolean(viewer.CNT) && (viewer.CNT === viewer.VID || viewer.CNT === viewer.VIDEOJS)
            );
        },

        isFullscreenVideo: function () {
            return (
                methods.isVideo() &&
                !!(
                    win.fullScreen ||
                    doc.fullscreenElement ||
                    (topWinW === win.screen.width && topWinH === win.screen.height)
                )
            );
        },

        onWheel: function (e: WheelEvent & { wheelDelta?: number; wheelDeltaX?: number }) {
            viewer.lastEvent = e;
            if (e.clientX >= winW || e.clientY >= winH || viewer.state < 0) return;
            const target =
                viewer.ROOT?.shadowRoot?.elementsFromPoint?.(e.clientX, e.clientY)?.[0] ||
                doc.elementsFromPoint(e.clientX, e.clientY)?.[0];
            if (!target) return;

            if (
                viewer.DIV?.contains(target) &&
                target.closest(".imagus-sidebar, .vjs-control-bar") &&
                !target.closest(".vjs-progress-control, .vjs-volume-panel")
            ) {
                return;
            }

            let delay: number | boolean | null = cfg.hz.scrollDelay ?? 0;
            if (viewer.state > 2 && delay >= 20)
                if (e.timeStamp - (viewer.lastScrollTime || 0) < delay) delay = null;
                else viewer.lastScrollTime = e.timeStamp;

            const scroll = methods.shouldScroll(e, target);
            if (scroll === 2) {
                pdsp(e);
                if (e.timeStamp - lastZoomScrollTime < 500) {
                    return;
                }
                let wheelDown = cfg.hz.invertWheel ? e.deltaY < 0 : e.deltaY > 0;
                if (target.closest(".vjs-volume-panel")) {
                    if (cfg.hz.mediaVolOrient === "vertical" && !cfg.hz.invertWheel)
                        wheelDown = !wheelDown;
                    runShortcutAction(wheelDown ? "media.volumeUp" : "media.volumeDown");
                } else if (viewer.state === 4) {
                    runShortcutAction(wheelDown ? "media.forward" : "media.back");
                }
                return;
            } else if (viewer.galleryState === 2 && viewer.GLR?.contains(target) && e.ctrlKey) {
                pdsp(e);
                cfg.hz.galleryGridSize = Math.round(
                    (cfg.hz.galleryGridSize ?? 150) * (e.deltaY < 0 ? 1.25 : 1 / 1.25)
                );
                Port.send({
                    cmd: "savePrefs",
                    prefs: { hz: { galleryGridSize: cfg.hz.galleryGridSize } }
                });
                gallery(2);
                return;
            } else if (viewer.galleryState === 2 && viewer.GLR?.contains(target) && !e.altKey) {
                // scroll over gallery
                return;
            } else if (scroll === 1) {
                if (delay !== null) {
                    if (e.timeStamp - lastZoomScrollTime < 500) {
                        pdsp(e);
                        return;
                    }
                    if (cfg.hz.smoothScroll) {
                        let rawDelta;
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            rawDelta = e.deltaX || -(e.wheelDeltaX ?? 0) || 0;
                        } else {
                            rawDelta = e.deltaY || -(e.wheelDelta ?? 0) || 0;
                        }
                        albumDeltaAccum += rawDelta;
                        clearTimeout(albumDeltaTimer);
                        albumDeltaTimer = setTimeout(() => {
                            albumDeltaAccum = 0;
                        }, 200);
                        if (Math.abs(albumDeltaAccum) >= 80) {
                            album(albumDeltaAccum > 0 ? 1 : -1, true);
                            albumDeltaAccum = 0;
                        }
                    } else {
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            delay = (e.deltaX || -(e.wheelDeltaX ?? 0)) > 0;
                        } else delay = (e.deltaY || -(e.wheelDelta ?? 0)) > 0;
                        album(delay ? 1 : -1, true);
                    }
                }
                pdsp(e);
                return;
            } else if (viewer.fullZm) {
                if (delay !== null) {
                    lastZoomScrollTime = e.timeStamp;
                    const xy_img = viewer.DIV?.contains(target) ? [e.clientX, e.clientY] : [];
                    wheelLastXY = Number(viewer.fullZm) > 1 ? xy_img : null;

                    if (cfg.hz.smoothScroll) {
                        wheelDeltaAccum += e.deltaY || -(e.wheelDelta ?? 0) || 0;
                        if (!wheelRAF) {
                            wheelRAF = requestAnimationFrame(applyAccumulatedZoom);
                        }
                    } else {
                        resize((e.deltaY || -(e.wheelDelta ?? 0)) > 0 ? "-" : "+", xy_img);
                    }
                }
                pdsp(e);
                return;
            }
            viewer.lastScrollTRG = viewer.TRG;
            reset();
        },

        m_leave: function (e?: MouseEvent) {
            setCursorHint(false);
            if (!e || viewer.fullZm || !viewer.fireHide || e.relatedTarget || viewer.iFrame) return;
            if (viewer.x === e.clientX && viewer.y === e.clientY) return;
            methods.m_over({ relatedTarget: viewer.TRG, clientX: e.clientX, clientY: e.clientY });
        },

        m_over: function (e: EventMouseLike) {
            const freezeKey = cfg._freezeTriggerEventKey ?? "";
            const isFreezeTrigger = (ev: EventMouseLike) =>
                Boolean(freezeKey && (ev as Record<string, unknown>)[freezeKey]);
            if (
                (isDisabled() && (viewer.freeze || isFreezeTrigger(e))) ||
                viewer.state < 0 ||
                viewer.fullZm ||
                (doc.fullscreenElement && doc.fullscreenElement !== viewer.ROOT)
            ) {
                return;
            }

            let src: unknown, trg: HTMLElement & { IMGS_m_over?: boolean }, cachedSrc: unknown;
            const isFrozen = viewer.freeze && !isDisabled() && !isFreezeTrigger(e);

            if (e.target === viewer.ROOT) return;

            if (viewer.fireHide) {
                const rel = e.relatedTarget as (EventTarget & { IMGS_?: boolean }) | null;
                const tgt = e.target as (HTMLElement & { IMGS_?: boolean }) | null;
                const isFromPopup = e.relatedTarget === viewer.ROOT || (rel || e).IMGS_;
                if (tgt && (tgt.IMGS_ || (isFromPopup && tgt === viewer.TRG))) return;
                if (
                    viewer.state > 2 &&
                    e.type === "mouseover" &&
                    e.clientX === viewer.x &&
                    e.clientY === viewer.y
                )
                    return;
                hideCaption({ resetBadge: true, resetTime: true });
                timers.clear("preview");
                timers.clear("onReady");
                timers.clear("resolver");
                if (e.relatedTarget) {
                    showHVR(false, e.relatedTarget);
                    setCursorHint(false);
                    const markedElement = (viewer.TRG ?? e.relatedTarget) as HTMLElement;
                    const ls = viewer.lastTRGStyle;
                    if (ls.outline !== null && ls.outline !== undefined) {
                        markedElement.style.outline = ls.outline;
                        ls.outline = null;
                    }
                    if (ls.cursor !== null) {
                        markedElement.style.cursor = ls.cursor;
                        ls.cursor = null;
                    }
                }
                if (viewer.nodeToReset) {
                    resetNode(viewer.nodeToReset);
                    viewer.nodeToReset = null;
                }
                if (viewer.TRG) {
                    if (viewer.DIV && timers.has("no_anim_in_album")) {
                        timers.clear("no_anim_in_album");
                        viewer.DIV.style.transition = viewer.anim.css ?? "";
                    }
                    if (viewer.TRG?.IMGS_title) {
                        viewer.TRG.title = viewer.TRG.IMGS_title;
                        viewer.TRG.IMGS_title = undefined;
                    }
                    viewer.TRG = null;
                }
                if (viewer.hideTime === 0 && viewer.state < 3) viewer.hideTime = Date.now();
                if (!e.target) {
                    hide(e);
                    return;
                }
            }

            trg = e.target as HTMLElement & { IMGS_m_over?: boolean };
            if (trg.IMGS_c === true || trg.IMGS_m_over) {
                if (viewer.fireHide) hide(e);
                showHVR(false);
                return;
            }

            if (
                trg.clientWidth > topWinW * 0.8 &&
                trg.clientHeight > topWinH * 0.8 &&
                !trg.shadowRoot
            ) {
                if (viewer.fireHide) hide(e);
                return;
            }
            if (trg.IMGS_c && typeof trg.IMGS_c !== "boolean") {
                cachedSrc = trg.IMGS_c;
            }
            if (!cachedSrc) {
                if (trg.IMGS_c_resolved) src = trg.IMGS_c_resolved;
                else viewer.TRG = trg;
            }
            if (cachedSrc || src || (src = find(trg, e.clientX, e.clientY)) || src === null) {
                if (src === 1) src = false;
                timers.clear("preview");
                if (!cfg.hz.waitHide) timers.clear("anim_end");
                if (!viewer.iFrame)
                    win.addEventListener("mousemove", methods.m_move as EventListener, true);
                if (!cachedSrc && typeof src === "string" && !trg.IMGS_c_resolved) {
                    if (cfg.hz.preload === 2 && !cache.hasLoaded(src)) _preload(src);
                    trg.IMGS_c_resolved = src;
                }
                viewer.TRG = trg;
                viewer.SRC = cachedSrc || src;
                savePointerPos(e);
                if (
                    !isFrozen &&
                    (!cfg.hz.waitHide || (cfg.hz.delay ?? 0) < 15) &&
                    ((viewer.fireHide && viewer.state > 2) ||
                        viewer.state === 2 ||
                        (viewer.hideTime && Date.now() - viewer.hideTime < 200))
                ) {
                    if (viewer.hideTime) viewer.hideTime = 0;
                    viewer.fireHide = 1;
                    methods.load(viewer.SRC);
                    return;
                }
                if (viewer.fireHide && viewer.state > 2 && (cfg.hz.waitHide || !isDisabled())) {
                    hide(e);
                    if (!viewer.anim.maxDelay && !viewer.iFrame)
                        win.addEventListener("mousemove", methods.m_move as EventListener, true);
                    if (viewer.hideTime) viewer.hideTime = 0;
                }
                viewer.fireHide = true;
                if (cfg.hz.markOnHovered && (isFrozen || (cfg.hz.delay ?? 0) >= 25)) {
                    if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                        viewer.lastTRGStyle.cursor = trg.style.cursor;
                        if (cfg.hz.cursorHintsOnHovered) {
                            setCursorHint(e, null, "zoom");
                        } else {
                            trg.style.cursor = "zoom-in";
                        }
                    }
                    if (cfg.hz.markOnHovered === "styled" || cfg.hz.markOnHovered === "both") {
                        showHVR(true);
                    }
                }
                if (isFrozen) {
                    timers.clear("resolver");
                    return;
                }
                enableUntilPageReload();
                const delay =
                    (viewer.state === 2 || viewer.hideTime) && cfg.hz.waitHide
                        ? Math.max(viewer.anim.maxDelay, cfg.hz.delay ?? 0)
                        : (cfg.hz.delay ?? 0);
                if (delay) timers.setTimeout("preview", () => methods.load(viewer.SRC), delay);
                else methods.load(viewer.SRC);
            } else if (trg.shadowRoot) {
                if (!trg.IMGS_m_over) {
                    trg.shadowRoot.addEventListener(
                        "mouseover",
                        methods.m_over as EventListener,
                        true
                    );
                    trg.IMGS_m_over = true;
                }
            } else {
                trg.IMGS_c = true;
                viewer.TRG = null;
                if (viewer.fireHide) hide(e);
                showHVR(false);
            }
        },

        load: function (src: unknown) {
            if ((cfg.hz.waitHide || !isDisabled()) && viewer.anim.maxDelay && !viewer.iFrame)
                win.addEventListener("mousemove", methods.m_move as EventListener, true);
            if (!viewer.TRG) return;
            if (src === undefined)
                src = (cfg.hz.delayOnIdle && viewer.TRG.IMGS_c_resolved) || viewer.SRC;
            if (viewer.SRC !== undefined) viewer.SRC = undefined;
            viewer.TBOX = (
                (viewer.TRG as HTMLElement & { IMGS_overflowParent?: HTMLElement })
                    .IMGS_overflowParent || viewer.TRG
            ).getBoundingClientRect() as EventViewer["TBOX"];
            viewer.TBOX!.Left = viewer.TBOX!.left + win.pageXOffset;
            viewer.TBOX!.Right = viewer.TBOX!.Left + viewer.TBOX!.width;
            viewer.TBOX!.Top = viewer.TBOX!.top + win.pageYOffset;
            viewer.TBOX!.Bottom = viewer.TBOX!.Top + viewer.TBOX!.height;

            if (
                (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") &&
                viewer.lastTRGStyle.cursor !== null
            ) {
                if (viewer.DIV) viewer.DIV.style.cursor = "";
                viewer.TRG.style.cursor = viewer.lastTRGStyle.cursor;
                viewer.lastTRGStyle.cursor = null;
                setCursorHint();
            }
            const srcObj =
                src && typeof src === "object" ? (src as { URL?: string; params?: unknown }) : null;
            if (src === null || srcObj?.params || src === false) {
                if (
                    src === false ||
                    (srcObj?.URL && (src = resolve(srcObj.URL, srcObj.params, viewer.TRG)) === 1)
                ) {
                    create();
                    show("R_js");
                    return;
                }
                if (src === false) {
                    reset();
                    return;
                }
                if (src === null) {
                    if (viewer.state < 4 || !viewer.TRG.IMGS_c) {
                        if (viewer.state > 3) viewer.IMG?.removeAttribute("src");
                        create();
                        show("res");
                    }
                    return;
                }
            }
            if (viewer.TRG.IMGS_album) {
                const idx =
                    viewer.TRG.IMGS_album_idx ?? cache.getAlbum(viewer.TRG.IMGS_album)?.[0] ?? 1;
                album(String(idx));
                return;
            }
            set(src);
        },

        m_move: function (e?: EventMouseLike, incrementalZoom?: boolean) {
            if (
                (e && viewer.x === e.clientX && viewer.y === e.clientY) ||
                viewer.state < 0 ||
                (doc.fullscreenElement && doc.fullscreenElement !== viewer.ROOT)
            ) {
                return;
            }
            if (e?.type) viewer.lastEvent = e as unknown as Event;
            rotate(0);
            let trg = e?.target as (Element & { IMGS_?: boolean }) | null | undefined;
            while (trg?.shadowRoot && trg !== viewer.TRG && e?.clientX && e?.clientY) {
                const newTrg = trg.shadowRoot.elementsFromPoint(e.clientX, e.clientY)?.[0];
                if (!newTrg || newTrg === trg) break;
                trg = newTrg;
            }

            if (viewer.fullZm) {
                const target =
                    viewer.ROOT?.shadowRoot?.elementsFromPoint(
                        e?.clientX ?? viewer.x,
                        e?.clientY ?? viewer.y
                    )?.[0] || trg;
                if (cfg.hz.cursorHints) {
                    setCursorHint(e, target);
                } else {
                    if (methods.shouldScroll(e as unknown as Event, target)) {
                        setCursor();
                    } else if (trg) {
                        if (viewer.fullZm !== 3) {
                            setCursor("zoom-in");
                        }
                    }
                }
                // that's keydown event
                if (trg && !e?.clientX) {
                    e?.preventDefault?.();
                    return;
                }

                let posX: number | null = viewer.x;
                let posY = viewer.y;
                let width;
                let height;
                if (!e) e = {};
                const rot = viewer.state === 4 && popupRotation() % 180;
                if (mdownstart === true) mdownstart = false;
                if (trg) {
                    savePointerPos(e);
                }
                const dbox = viewer.DBOX!;
                if (Number(viewer.fullZm) > 1 && e[0] !== true) {
                    const style = viewer.BOX!.style;
                    if (viewer.fullZm === 3 && trg) {
                        posX = parseFloat(style.left) - posX + (e.clientX ?? 0);
                        posY = parseFloat(style.top) - posY + (e.clientY ?? 0);
                    } else if (e[1] !== undefined) {
                        posX = parseFloat(style.left) + Number(e[0] ?? 0);
                        posY = parseFloat(style.top) + e[1];
                    } else posX = null;
                } else {
                    if (viewer.BOX === viewer.DIV) {
                        if (viewer.TRG?.IMGS_SVG) {
                            const svgSize = cache.getSvgSize(viewer.IMG?.src);
                            height = svgSize ? svgSize[1] / svgSize[0] : 0;
                        }
                        width = e[2] || parseInt(viewer.DIV!.style.width, 10);
                        height = parseInt(
                            String(
                                width *
                                    (height || viewer.CNT!.naturalHeight / viewer.CNT!.naturalWidth)
                            ),
                            10
                        );
                        ({ w: width, h: height } = computeFullZoomBox({
                            contentW: width,
                            contentH: height,
                            dbox,
                            rot
                        }));
                    } else {
                        width = viewer.wh.ldrW;
                        height = viewer.wh.ldrH;
                        if (rot) [width, height] = [height, width];
                    }
                    const shift = rot ? (width - height) / 2 : 0;
                    posX =
                        (width - dbox["wpb"] > winW
                            ? -((viewer.x * (width - winW + 80)) / winW) + 40
                            : (winW - width) / 2) +
                        shift -
                        (dbox["ml"] ?? 0);
                    posY =
                        (height - dbox["hpb"] > winH
                            ? -((viewer.y * (height - winH + 80)) / winH) + 40
                            : (winH - height) / 2) -
                        shift -
                        (dbox["mt"] ?? 0) +
                        getCapHeight() / 2;
                }
                if (e[2] !== undefined) {
                    width = Math.floor(e[2]);
                    height = Math.ceil(e[3] ?? 0);
                    if (viewer.fullZm === 2 && !incrementalZoom && posX !== null) {
                        const wpb = dbox.wpb;
                        const hpb = dbox.hpb;
                        const ml = dbox.ml ?? 0;
                        const mt = dbox.mt ?? 0;
                        const boxWidth = width + wpb;
                        const boxHeight = height + hpb;
                        const shift = rot ? (boxHeight - boxWidth) / 2 : 0;
                        const fit = (position: number, space: number) =>
                            Math.max(Math.min(position, Math.max(0, space)), Math.min(0, space));
                        posX =
                            fit(posX + ml - shift, winW - (rot ? boxHeight : boxWidth)) +
                            shift -
                            ml;
                        posY =
                            fit(posY + mt + shift, winH - (rot ? boxWidth : boxHeight)) -
                            shift -
                            mt;
                    }
                    viewer.BOX!.style.width = width + "px";
                    viewer.BOX!.style.height = height + "px";
                    updateCaption(null, width, height);
                }
                if (posX !== null) {
                    viewer.BOX!.style.left = Math.floor(posX) + "px";
                    viewer.BOX!.style.top = Math.floor(posY) + "px";
                }
                return;
            }
            setCursorHint(e);
            if (!e) return;
            savePointerPos(e);
            if (
                viewer.freeze &&
                !isDisabled() &&
                !(
                    cfg._freezeTriggerEventKey &&
                    (e as Record<string, unknown>)[cfg._freezeTriggerEventKey]
                )
            )
                return;
            if (viewer.state < 3) {
                if (cfg.hz.delayOnIdle && viewer.fireHide !== 1 && viewer.state < 2) {
                    timers.clear("resolver");
                    timers.setTimeout("preview", methods.load, cfg.hz.delay);
                }
            } else if (
                ((trg?.IMGS_ || trg === viewer.ROOT || viewer.DIV?.contains(trg ?? null)) &&
                    viewer.TBOX &&
                    ((viewer.TBOX.Left ?? 0) > (e.pageX ?? 0) ||
                        (viewer.TBOX.Right ?? 0) < (e.pageX ?? 0) ||
                        (viewer.TBOX.Top ?? 0) > (e.pageY ?? 0) ||
                        (viewer.TBOX.Bottom ?? 0) < (e.pageY ?? 0))) ||
                (!trg?.IMGS_ &&
                    trg !== viewer.ROOT &&
                    viewer.TRG !== trg &&
                    !viewer.DIV?.contains(trg ?? null))
            )
                methods.m_over({
                    relatedTarget: viewer.TRG,
                    clientX: e.clientX,
                    clientY: e.clientY
                });
            else if (
                cfg.hz.move &&
                viewer.state > 2 &&
                !timers.has("m_move") &&
                (viewer.state === 3 || (cfg.hz.placement ?? 0) < 2 || (cfg.hz.placement ?? 0) > 3)
            )
                timers.requestFrame("m_move", methods.m_move_show, win.requestAnimationFrame);
        },

        m_move_show: function () {
            if (viewer.state > 2) show();
            timers.clear("m_move");
        },

        onWinResize: function () {
            viewportDimensions();
            if (viewer.state < 3) return;
            if (!viewer.fullZm) {
                show();
            } else if (viewer.fullZm === 1) {
                if (viewer.resizeMode) {
                    resize(viewer.resizeMode);
                } else {
                    methods.m_move();
                }
            }
        },

        onBlur: function () {
            setCursorHint(false);
        }
    };

    return {
        methods,
        releaseFreeze,
        onMouseDown,
        onContextMenu,
        viewportDimensions,
        resetWheelState,
        getMdownstart: () => mdownstart,
        setMdownstart: (v: number | boolean | null) => {
            mdownstart = v;
        },
        getWinSize: (): [number, number] => [winW, winH],
        getTopWinSize: (): [number, number] => [topWinW, topWinH]
    };
}
