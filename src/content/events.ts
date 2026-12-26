"use strict";

import { Port, cfg, sendRuntimeMessage } from "../common/app.ts";
import { serializeEvent, pdsp, checkBG } from "./utils.ts";
import { computeFullZoomBox } from "./fullzoom.ts";
import type { ListenerScope } from "./listener-scope.ts";

import type {
    DomRefs,
    HoverState,
    InputState,
    MediaCache,
    MediaPlaybackState,
    PopupState,
    TimerRegistry
} from "../types/viewer.ts";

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

type EventViewer = {
    dom: Pick<
        DomRefs,
        "BOX" | "CAP" | "CNT" | "CUR" | "DIV" | "GLR" | "IMG" | "ROOT" | "TBAR" | "VID" | "VIDEOJS"
    >;
    hover: Pick<HoverState, "TRG" | "lastEvent" | "lastTRGStyle" | "nodeToReset"> & {
        lastScrollTRG: EventTarget | boolean | null;
        lastScrollTime?: number;
    };
    input: Pick<InputState, "contextEvent" | "keymap" | "keyup_freeze_on" | "md_x" | "md_y"> & {
        freeze?: boolean | number;
    };
    media: Pick<MediaPlaybackState, "SRC">;
    popup: Pick<
        PopupState,
        | "DBOX"
        | "anim"
        | "fullZm"
        | "galleryState"
        | "hideTime"
        | "iFrame"
        | "resizeMode"
        | "state"
        | "wh"
        | "x"
        | "x0"
        | "y"
        | "y0"
    > & {
        fireHide: boolean | number;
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
    };
};

interface EventWin extends Window {
    fullScreen?: boolean;
}

interface EventDeps {
    cache: MediaCache;
    timers: TimerRegistry;
    moveScope: ListenerScope;
    dragScope: ListenerScope;
    isDisabled(): boolean;
    enableUntilPageReload(): void;
    rotate(deg?: number | boolean): void;
    getElementsFromPoint(x: number, y: number): Element[];
    checkIMG(el: Element): unknown;
    _preload(src: unknown): void;
    album(idx: string | number | boolean, manual?: boolean): void;
    create(): void;
    find(trg: unknown, x?: number, y?: number, srcOnly?: boolean): unknown;
    onFzDragEnd(): void;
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
    slices: EventViewer,
    win: EventWin,
    doc: Document,
    {
        cache,
        timers,
        moveScope,
        dragScope,
        isDisabled,
        enableUntilPageReload,
        rotate,
        getElementsFromPoint,
        checkIMG,
        _preload,
        album,
        create,
        find,
        onFzDragEnd,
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
        if (e.clientX !== undefined) slices.popup.x = e.clientX;
        if (e.clientY !== undefined) slices.popup.y = e.clientY;

        if (
            e.screenX !== undefined &&
            e.screenY !== undefined &&
            e.clientX !== undefined &&
            e.clientY !== undefined
        ) {
            slices.popup.x0 = e.screenX - e.clientX;
            slices.popup.y0 = e.screenY - e.clientY;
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
        if (delta === 0 || !slices.popup.fullZm) return;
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
        if (typeof slices.input.freeze === "number") {
            slices.input.freeze = !isDisabled();
            return;
        }
        if (e && e.type === "mouseup") {
            const me = e as MouseEvent;
            const target = me.composedPath?.()[0] as Node | undefined;
            if ([1, 3, 4].includes(me.button)) {
                if (me.button === 1 && target && slices.dom.TBAR?.contains(target)) {
                    // middle click on the toolbar
                    tbarClick(me);
                } else {
                    key_action(me);
                }
                return;
            }
            if (target !== slices.dom.ROOT || slices.popup.fullZm || me.button !== 0) return;
            if (me.ctrlKey || me.shiftKey || me.altKey) return;
            if (slices.input.md_x !== me.clientX || slices.input.md_y !== me.clientY) return;
            reset(true);
            return;
        }
        if (slices.input.keyup_freeze_on) keyup_freeze();
    }

    function onMouseDown(e: MouseEvent & { fromIframe?: boolean }) {
        if (!cfg || !e.isTrusted || slices.popup.state < 0) return;
        const root = doc.compatMode && doc.compatMode[0] === "B" ? doc.body : doc.documentElement;
        if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return;
        const target = e.composedPath?.()[0] as (HTMLElement & { href?: string }) | undefined;

        const isRightButton = e.button === 2;
        let shouldFreeze =
            isRightButton && slices.input.freeze && slices.media.SRC !== undefined && !isDisabled();

        if (slices.popup.fireHide && slices.popup.state < 3 && !shouldFreeze) {
            methods.m_over({ relatedTarget: slices.hover.TRG });
            if (!slices.input.freeze || slices.hover.lastScrollTRG) slices.input.freeze = 1;
            return;
        }
        if (e.button === 0) {
            if (isVideo() && target?.closest?.(".vjs-control-bar")) return;

            if (slices.popup.fullZm) {
                if (e.fromIframe) return;
                if (
                    e.ctrlKey ||
                    (target && slices.dom.CAP?.contains(target)) ||
                    slices.popup.fullZm === 2
                ) {
                    mdownstart = true;
                    pdsp(e);
                    slices.popup.fullZm = 3;
                    setCursor("grabbing");
                    slices.dom.DIV?.classList.add("dragging");
                    if (slices.dom.CUR) slices.dom.CUR.classList.remove("show");
                    win.addEventListener("mouseup", () => onFzDragEnd(), {
                        capture: true,
                        signal: dragScope.signal()
                    });
                }
                return;
            }
            if (target === slices.dom.CNT) {
                slices.input.md_x = e.clientX;
                slices.input.md_y = e.clientY;
                return;
            }
            if (slices.popup.fireHide)
                methods.m_over({
                    relatedTarget: slices.hover.TRG,
                    clientX: e.clientX,
                    clientY: e.clientY
                });
            if (!slices.input.freeze || slices.hover.lastScrollTRG) slices.input.freeze = 1;

            if (slices.popup.iFrame) {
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
            ((target && slices.dom.TBAR?.contains(target)) || // on the toolbar
                (slices.popup.state === 4 && slices.input.keymap?.usesKey("M1"))) // visible and the middle button is bound
        ) {
            e.preventDefault();
            return;
        }

        if (!isRightButton) return;
        if (cfg.hz.actTrigger === "m2") {
            enableUntilPageReload();
            shouldFreeze = isDisabled();
            if (slices.popup.fireHide && shouldFreeze) {
                const srcObj =
                    slices.media.SRC && typeof slices.media.SRC === "object"
                        ? (slices.media.SRC as { m2?: unknown })
                        : null;
                slices.media.SRC = {
                    m2:
                        slices.media.SRC === null
                            ? slices.hover.TRG?.IMGS_c_resolved
                            : srcObj?.m2 || slices.media.SRC
                };
            }
        } else if (slices.input.keyup_freeze_on) {
            keyup_freeze();
            slices.input.freeze = slices.input.freeze ? 1 : 0;
        }
        mdownstart = e.timeStamp;
        slices.input.md_x = e.clientX;
        slices.input.md_y = e.clientY;

        if (target?.href || (target?.parentNode as (Node & { href?: string }) | null)?.href) {
            e.preventDefault();
        }

        if (slices.popup.iFrame) {
            sendRuntimeMessage({
                cmd: "from_frame",
                event: serializeEvent(e as unknown as Record<string, unknown>)
            });
            return;
        }

        if (
            slices.popup.state > 2 &&
            (cfg.hz.fzOnPress === 1 || cfg.hz.fzOnPress === 2) &&
            !slices.popup.fullZm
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
        if (slices.popup.state < 0) return;

        if (e.button === 2) {
            slices.input.contextEvent = e;
        }

        const isCursorMoved =
            Math.abs(slices.input.md_x - e.clientX) > 5 ||
            Math.abs(slices.input.md_y - e.clientY) > 5;
        if (!mdownstart || e.button !== 2 || isCursorMoved) {
            if (mdownstart) mdownstart = null;

            if (
                e.button === 2 &&
                (!slices.popup.fireHide || slices.popup.state > 2) &&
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
            slices.popup.state > 2 &&
            ((elapsed && cfg.hz.fzOnPress === 2) ||
                (!elapsed && !slices.popup.fullZm && cfg.hz.fzOnPress === 1));

        if (shouldFullZoom) {
            runShortcutAction(
                slices.popup.fullZm || e.shiftKey ? "view.fullZoomOtherMode" : "view.fullZoom"
            );
            pdsp(e);
            return;
        }

        const srcObj =
            slices.media.SRC && typeof slices.media.SRC === "object"
                ? (slices.media.SRC as { m2?: unknown })
                : null;
        const hasAltSrc = slices.popup.state < 3 && srcObj?.m2 !== undefined;

        if (hasAltSrc) {
            if (elapsed) return;
            methods.load(srcObj.m2);
            slices.media.SRC = undefined;
            pdsp(e);
            return;
        }

        if (elapsed && slices.popup.state > 2 && !slices.popup.fullZm && cfg.hz.fzOnPress === 1) {
            return;
        }

        if (
            (slices.dom.DIV && slices.dom.DIV.contains(e.target as Node)) ||
            (slices.dom.ROOT && e.target === slices.dom.ROOT)
        ) {
            pdsp(e, false);
        } else if (
            e.ctrlKey &&
            !elapsed &&
            !e.shiftKey &&
            !e.altKey &&
            cfg.tls.opzoom &&
            slices.popup.state < 2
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
                slices.hover.TRG = slices.hover.nodeToReset = target as HTMLElement;
                slices.popup.fireHide = true;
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
                if (!slices.popup.fullZm && slices.popup.fireHide)
                    methods.m_over({ relatedTarget: slices.hover.TRG });
            } else if (!slices.popup.fullZm) {
                releaseFreeze(e);
            }
        },

        onPageScroll: function (e?: Event) {
            if (e) {
                if (slices.popup.fullZm) return;
                if (!(e.target as HTMLElement | null)?.IMGS_ && e.target !== slices.dom.ROOT) {
                    if (slices.hover.lastScrollTRG && slices.hover.lastScrollTRG !== e.target) {
                        slices.hover.lastScrollTRG = false;
                    } else if (slices.hover.lastScrollTRG !== false) {
                        slices.hover.lastScrollTRG = e.target;
                    }
                }
            }
            if (slices.input.freeze || slices.input.keyup_freeze_on) return;
            if (e) {
                if (slices.popup.fireHide) methods.m_over({ relatedTarget: slices.hover.TRG });
                savePointerPos(e as EventMouseLike);
            }
            slices.input.freeze = true;
            win.addEventListener("mousemove", methods.mover, true);
        },

        mover: function (e: MouseEvent) {
            if (slices.popup.x === e.clientX && slices.popup.y === e.clientY) return;
            win.removeEventListener("mousemove", methods.mover, true);
            if (slices.input.keyup_freeze_on) {
                slices.hover.lastScrollTRG = null;
                return;
            }
            if (slices.input.freeze === true) slices.input.freeze = !isDisabled();
            if (slices.hover.lastScrollTRG !== e.target) {
                if (slices.popup.hideTime !== null) slices.popup.hideTime -= 1e3;
                methods.m_over(e as unknown as EventMouseLike);
            }
            slices.hover.lastScrollTRG = null;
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
            const posX = e?.clientX ?? slices.popup.x;
            const posY = e?.clientY ?? slices.popup.y;
            target ||= e?.target instanceof Element ? e.target : null;
            const isScroll =
                slices.hover.TRG &&
                cfg.hz.pileWheel &&
                !e?.altKey &&
                (!slices.popup.fullZm ||
                    e?.shiftKey ||
                    posX < gap ||
                    posY < gap ||
                    win.innerWidth - posX < gap ||
                    win.innerHeight - posY < gap ||
                    (target && !slices.dom.DIV?.contains(target)));
            if (
                isVideo() &&
                (e?.ctrlKey ||
                    (!slices.hover.TRG?.IMGS_album && !cfg.hz.scrollVideoWithCtrl && isScroll) ||
                    (target?.closest?.(".vjs-progress-control, .vjs-volume-panel") &&
                        !e?.shiftKey &&
                        !e?.altKey))
            ) {
                return 2;
            }

            if (slices.hover.TRG?.IMGS_album && isScroll) return 1;

            return 0;
        },

        isVideo: function () {
            return (
                Boolean(slices.dom.CNT) &&
                (slices.dom.CNT === slices.dom.VID || slices.dom.CNT === slices.dom.VIDEOJS)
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
            slices.hover.lastEvent = e;
            if (e.clientX >= winW || e.clientY >= winH || slices.popup.state < 0) return;
            const target =
                slices.dom.ROOT?.shadowRoot?.elementsFromPoint?.(e.clientX, e.clientY)?.[0] ||
                doc.elementsFromPoint(e.clientX, e.clientY)?.[0];
            if (!target) return;

            if (
                slices.dom.DIV?.contains(target) &&
                target.closest(".imagus-sidebar, .vjs-control-bar") &&
                !target.closest(".vjs-progress-control, .vjs-volume-panel")
            ) {
                return;
            }

            let delay: number | boolean | null = cfg.hz.scrollDelay ?? 0;
            if (slices.popup.state > 2 && delay >= 20)
                if (e.timeStamp - (slices.hover.lastScrollTime || 0) < delay) delay = null;
                else slices.hover.lastScrollTime = e.timeStamp;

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
                } else if (slices.popup.state === 4) {
                    runShortcutAction(wheelDown ? "media.forward" : "media.back");
                }
                return;
            } else if (
                slices.popup.galleryState === 2 &&
                slices.dom.GLR?.contains(target) &&
                e.ctrlKey
            ) {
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
            } else if (
                slices.popup.galleryState === 2 &&
                slices.dom.GLR?.contains(target) &&
                !e.altKey
            ) {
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
            } else if (slices.popup.fullZm) {
                if (delay !== null) {
                    lastZoomScrollTime = e.timeStamp;
                    const xy_img = slices.dom.DIV?.contains(target) ? [e.clientX, e.clientY] : [];
                    wheelLastXY = Number(slices.popup.fullZm) > 1 ? xy_img : null;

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
            slices.hover.lastScrollTRG = slices.hover.TRG;
            reset();
        },

        m_leave: function (e?: MouseEvent) {
            setCursorHint(false);
            if (
                !e ||
                slices.popup.fullZm ||
                !slices.popup.fireHide ||
                e.relatedTarget ||
                slices.popup.iFrame
            )
                return;
            if (slices.popup.x === e.clientX && slices.popup.y === e.clientY) return;
            methods.m_over({
                relatedTarget: slices.hover.TRG,
                clientX: e.clientX,
                clientY: e.clientY
            });
        },

        m_over: function (e: EventMouseLike) {
            const freezeKey = cfg._freezeTriggerEventKey ?? "";
            const isFreezeTrigger = (ev: EventMouseLike) =>
                Boolean(freezeKey && (ev as Record<string, unknown>)[freezeKey]);
            if (
                (isDisabled() && (slices.input.freeze || isFreezeTrigger(e))) ||
                slices.popup.state < 0 ||
                slices.popup.fullZm ||
                (doc.fullscreenElement && doc.fullscreenElement !== slices.dom.ROOT)
            ) {
                return;
            }

            let src: unknown, trg: HTMLElement & { IMGS_m_over?: boolean }, cachedSrc: unknown;
            const isFrozen = slices.input.freeze && !isDisabled() && !isFreezeTrigger(e);

            if (e.target === slices.dom.ROOT) return;

            if (slices.popup.fireHide) {
                const rel = e.relatedTarget as (EventTarget & { IMGS_?: boolean }) | null;
                const tgt = e.target as (HTMLElement & { IMGS_?: boolean }) | null;
                const isFromPopup = e.relatedTarget === slices.dom.ROOT || (rel || e).IMGS_;
                if (tgt && (tgt.IMGS_ || (isFromPopup && tgt === slices.hover.TRG))) return;
                if (
                    slices.popup.state > 2 &&
                    e.type === "mouseover" &&
                    e.clientX === slices.popup.x &&
                    e.clientY === slices.popup.y
                )
                    return;
                hideCaption({ resetBadge: true, resetTime: true });
                timers.clear("preview");
                timers.clear("onReady");
                timers.clear("resolver");
                if (e.relatedTarget) {
                    showHVR(false, e.relatedTarget);
                    setCursorHint(false);
                    const markedElement = (slices.hover.TRG ?? e.relatedTarget) as HTMLElement;
                    const ls = slices.hover.lastTRGStyle;
                    if (ls.outline !== null && ls.outline !== undefined) {
                        markedElement.style.outline = ls.outline;
                        ls.outline = null;
                    }
                    if (ls.cursor !== null) {
                        markedElement.style.cursor = ls.cursor;
                        ls.cursor = null;
                    }
                }
                if (slices.hover.nodeToReset) {
                    resetNode(slices.hover.nodeToReset);
                    slices.hover.nodeToReset = null;
                }
                if (slices.hover.TRG) {
                    if (slices.dom.DIV && timers.has("no_anim_in_album")) {
                        timers.clear("no_anim_in_album");
                        slices.dom.DIV.style.transition = slices.popup.anim.css ?? "";
                    }
                    if (slices.hover.TRG?.IMGS_title) {
                        slices.hover.TRG.title = slices.hover.TRG.IMGS_title;
                        slices.hover.TRG.IMGS_title = undefined;
                    }
                    slices.hover.TRG = null;
                }
                if (slices.popup.hideTime === 0 && slices.popup.state < 3)
                    slices.popup.hideTime = Date.now();
                if (!e.target) {
                    hide(e);
                    return;
                }
            }

            trg = e.target as HTMLElement & { IMGS_m_over?: boolean };
            if (trg.IMGS_c === true || trg.IMGS_m_over) {
                if (slices.popup.fireHide) hide(e);
                showHVR(false);
                return;
            }

            if (
                trg.clientWidth > topWinW * 0.8 &&
                trg.clientHeight > topWinH * 0.8 &&
                !trg.shadowRoot
            ) {
                if (slices.popup.fireHide) hide(e);
                return;
            }
            if (trg.IMGS_c && typeof trg.IMGS_c !== "boolean") {
                cachedSrc = trg.IMGS_c;
            }
            if (!cachedSrc) {
                if (trg.IMGS_c_resolved) src = trg.IMGS_c_resolved;
                else slices.hover.TRG = trg;
            }
            if (cachedSrc || src || (src = find(trg, e.clientX, e.clientY)) || src === null) {
                if (src === 1) src = false;
                timers.clear("preview");
                if (!cfg.hz.waitHide) timers.clear("anim_end");
                if (!slices.popup.iFrame)
                    win.addEventListener("mousemove", methods.m_move as EventListener, {
                        capture: true,
                        signal: moveScope.signal()
                    });
                if (!cachedSrc && typeof src === "string" && !trg.IMGS_c_resolved) {
                    if (cfg.hz.preload === 2 && !cache.hasLoaded(src)) _preload(src);
                    trg.IMGS_c_resolved = src;
                }
                slices.hover.TRG = trg;
                slices.media.SRC = cachedSrc || src;
                savePointerPos(e);
                if (
                    !isFrozen &&
                    (!cfg.hz.waitHide || (cfg.hz.delay ?? 0) < 15) &&
                    ((slices.popup.fireHide && slices.popup.state > 2) ||
                        slices.popup.state === 2 ||
                        (slices.popup.hideTime && Date.now() - slices.popup.hideTime < 200))
                ) {
                    if (slices.popup.hideTime) slices.popup.hideTime = 0;
                    slices.popup.fireHide = 1;
                    methods.load(slices.media.SRC);
                    return;
                }
                if (
                    slices.popup.fireHide &&
                    slices.popup.state > 2 &&
                    (cfg.hz.waitHide || !isDisabled())
                ) {
                    hide(e);
                    if (!slices.popup.anim.maxDelay && !slices.popup.iFrame)
                        win.addEventListener("mousemove", methods.m_move as EventListener, {
                            capture: true,
                            signal: moveScope.signal()
                        });
                    if (slices.popup.hideTime) slices.popup.hideTime = 0;
                }
                slices.popup.fireHide = true;
                if (cfg.hz.markOnHovered && (isFrozen || (cfg.hz.delay ?? 0) >= 25)) {
                    if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                        slices.hover.lastTRGStyle.cursor = trg.style.cursor;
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
                    (slices.popup.state === 2 || slices.popup.hideTime) && cfg.hz.waitHide
                        ? Math.max(slices.popup.anim.maxDelay, cfg.hz.delay ?? 0)
                        : (cfg.hz.delay ?? 0);
                if (delay)
                    timers.setTimeout("preview", () => methods.load(slices.media.SRC), delay);
                else methods.load(slices.media.SRC);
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
                slices.hover.TRG = null;
                if (slices.popup.fireHide) hide(e);
                showHVR(false);
            }
        },

        load: function (src: unknown) {
            if (
                (cfg.hz.waitHide || !isDisabled()) &&
                slices.popup.anim.maxDelay &&
                !slices.popup.iFrame
            )
                win.addEventListener("mousemove", methods.m_move as EventListener, {
                    capture: true,
                    signal: moveScope.signal()
                });
            if (!slices.hover.TRG) return;
            if (src === undefined)
                src = (cfg.hz.delayOnIdle && slices.hover.TRG.IMGS_c_resolved) || slices.media.SRC;
            if (slices.media.SRC !== undefined) slices.media.SRC = undefined;
            slices.popup.TBOX = (
                (slices.hover.TRG as HTMLElement & { IMGS_overflowParent?: HTMLElement })
                    .IMGS_overflowParent || slices.hover.TRG
            ).getBoundingClientRect() as EventViewer["popup"]["TBOX"];
            slices.popup.TBOX!.Left = slices.popup.TBOX!.left + win.pageXOffset;
            slices.popup.TBOX!.Right = slices.popup.TBOX!.Left + slices.popup.TBOX!.width;
            slices.popup.TBOX!.Top = slices.popup.TBOX!.top + win.pageYOffset;
            slices.popup.TBOX!.Bottom = slices.popup.TBOX!.Top + slices.popup.TBOX!.height;

            if (
                (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") &&
                slices.hover.lastTRGStyle.cursor !== null
            ) {
                if (slices.dom.DIV) slices.dom.DIV.style.cursor = "";
                slices.hover.TRG.style.cursor = slices.hover.lastTRGStyle.cursor;
                slices.hover.lastTRGStyle.cursor = null;
                setCursorHint();
            }
            const srcObj =
                src && typeof src === "object" ? (src as { URL?: string; params?: unknown }) : null;
            if (src === null || srcObj?.params || src === false) {
                if (
                    src === false ||
                    (srcObj?.URL &&
                        (src = resolve(srcObj.URL, srcObj.params, slices.hover.TRG)) === 1)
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
                    if (slices.popup.state < 4 || !slices.hover.TRG.IMGS_c) {
                        if (slices.popup.state > 3) slices.dom.IMG?.removeAttribute("src");
                        create();
                        show("res");
                    }
                    return;
                }
            }
            if (slices.hover.TRG.IMGS_album) {
                const idx =
                    slices.hover.TRG.IMGS_album_idx ??
                    cache.getAlbum(slices.hover.TRG.IMGS_album)?.[0] ??
                    1;
                album(String(idx));
                return;
            }
            set(src);
        },

        m_move: function (e?: EventMouseLike, incrementalZoom?: boolean) {
            if (
                (e && slices.popup.x === e.clientX && slices.popup.y === e.clientY) ||
                slices.popup.state < 0 ||
                (doc.fullscreenElement && doc.fullscreenElement !== slices.dom.ROOT)
            ) {
                return;
            }
            if (e?.type) slices.hover.lastEvent = e as unknown as Event;
            rotate(0);
            let trg = e?.target as (Element & { IMGS_?: boolean }) | null | undefined;
            while (trg?.shadowRoot && trg !== slices.hover.TRG && e?.clientX && e?.clientY) {
                const newTrg = trg.shadowRoot.elementsFromPoint(e.clientX, e.clientY)?.[0];
                if (!newTrg || newTrg === trg) break;
                trg = newTrg;
            }

            if (slices.popup.fullZm) {
                const target =
                    slices.dom.ROOT?.shadowRoot?.elementsFromPoint(
                        e?.clientX ?? slices.popup.x,
                        e?.clientY ?? slices.popup.y
                    )?.[0] || trg;
                if (cfg.hz.cursorHints) {
                    setCursorHint(e, target);
                } else {
                    if (methods.shouldScroll(e as unknown as Event, target)) {
                        setCursor();
                    } else if (trg) {
                        if (slices.popup.fullZm !== 3) {
                            setCursor("zoom-in");
                        }
                    }
                }
                // that's keydown event
                if (trg && typeof e?.clientX !== "number") {
                    e?.preventDefault?.();
                    return;
                }

                let posX: number | null = slices.popup.x;
                let posY = slices.popup.y;
                let width;
                let height;
                if (!e) e = {};
                const rot = slices.popup.state === 4 && popupRotation() % 180;
                if (mdownstart === true) mdownstart = false;
                if (trg) {
                    savePointerPos(e);
                }
                const dbox = slices.popup.DBOX;
                if (!dbox) return;
                if (Number(slices.popup.fullZm) > 1 && e[0] !== true) {
                    const style = slices.dom.BOX!.style;
                    if (slices.popup.fullZm === 3 && trg) {
                        posX = parseFloat(style.left) - posX + (e.clientX ?? 0);
                        posY = parseFloat(style.top) - posY + (e.clientY ?? 0);
                    } else if (e[1] !== undefined) {
                        posX = parseFloat(style.left) + Number(e[0] ?? 0);
                        posY = parseFloat(style.top) + e[1];
                    } else posX = null;
                } else {
                    let shift = 0;
                    if (slices.dom.BOX === slices.dom.DIV) {
                        width = e[2] || parseInt(slices.dom.DIV!.style.width, 10);
                        height = parseInt(
                            String(
                                width *
                                    (slices.dom.CNT!.naturalHeight / slices.dom.CNT!.naturalWidth)
                            ),
                            10
                        );
                        ({
                            w: width,
                            h: height,
                            shift
                        } = computeFullZoomBox({
                            contentW: width,
                            contentH: height,
                            dbox,
                            rot
                        }));
                    } else {
                        width = slices.popup.wh.ldrW;
                        height = slices.popup.wh.ldrH;
                        if (rot) {
                            [width, height] = [height, width];
                            shift = (width - height) / 2;
                        }
                    }
                    posX =
                        (width - dbox["wpb"] > winW
                            ? -((slices.popup.x * (width - winW + 80)) / winW) + 40
                            : (winW - width) / 2) +
                        shift -
                        (dbox["ml"] ?? 0);
                    posY =
                        (height - dbox["hpb"] > winH
                            ? -((slices.popup.y * (height - winH + 80)) / winH) + 40
                            : (winH - height) / 2) -
                        shift -
                        (dbox["mt"] ?? 0) +
                        getCapHeight() / 2;
                }
                if (e[2] !== undefined) {
                    width = Math.floor(e[2]);
                    height = Math.ceil(e[3] ?? 0);
                    if (slices.popup.fullZm === 2 && !incrementalZoom && posX !== null) {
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
                    slices.dom.BOX!.style.width = width + "px";
                    slices.dom.BOX!.style.height = height + "px";
                    updateCaption(null, width, height);
                }
                if (posX !== null) {
                    slices.dom.BOX!.style.left = Math.floor(posX) + "px";
                    slices.dom.BOX!.style.top = Math.floor(posY) + "px";
                }
                return;
            }
            setCursorHint(e);
            if (!e) return;
            savePointerPos(e);
            if (
                slices.input.freeze &&
                !isDisabled() &&
                !(
                    cfg._freezeTriggerEventKey &&
                    (e as Record<string, unknown>)[cfg._freezeTriggerEventKey]
                )
            )
                return;
            if (slices.popup.state < 3) {
                if (cfg.hz.delayOnIdle && slices.popup.fireHide !== 1 && slices.popup.state < 2) {
                    timers.clear("resolver");
                    timers.setTimeout("preview", methods.load, cfg.hz.delay);
                }
            } else if (
                ((trg?.IMGS_ || trg === slices.dom.ROOT || slices.dom.DIV?.contains(trg ?? null)) &&
                    slices.popup.TBOX &&
                    ((slices.popup.TBOX.Left ?? 0) > (e.pageX ?? 0) ||
                        (slices.popup.TBOX.Right ?? 0) < (e.pageX ?? 0) ||
                        (slices.popup.TBOX.Top ?? 0) > (e.pageY ?? 0) ||
                        (slices.popup.TBOX.Bottom ?? 0) < (e.pageY ?? 0))) ||
                (!trg?.IMGS_ &&
                    trg !== slices.dom.ROOT &&
                    slices.hover.TRG !== trg &&
                    !slices.dom.DIV?.contains(trg ?? null))
            )
                methods.m_over({
                    relatedTarget: slices.hover.TRG,
                    clientX: e.clientX,
                    clientY: e.clientY
                });
            else if (
                cfg.hz.move &&
                slices.popup.state > 2 &&
                !timers.has("m_move") &&
                (slices.popup.state === 3 ||
                    (cfg.hz.placement ?? 0) < 2 ||
                    (cfg.hz.placement ?? 0) > 3)
            )
                timers.requestFrame("m_move", methods.m_move_show, win.requestAnimationFrame);
        },

        m_move_show: function () {
            if (slices.popup.state > 2) show();
            timers.clear("m_move");
        },

        onWinResize: function () {
            viewportDimensions();
            if (slices.popup.state < 3) return;
            if (!slices.popup.fullZm) {
                show();
            } else if (slices.popup.fullZm === 1) {
                if (slices.popup.resizeMode) {
                    resize(slices.popup.resizeMode);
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
