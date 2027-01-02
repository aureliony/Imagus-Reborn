"use strict";

import { cfg, sendCommand } from "../../common/app.ts";
import { serializeEvent, pdsp, checkBG, isVideoControlBarTarget } from "./utils.ts";
import { computeFullZoomBox } from "../media/fullzoom.ts";
import { getLegacy, getNodeMeta, setLegacy } from "../resolver/rule-host.ts";
import { CSS_CLASSES } from "../ui/dom-tokens.ts";
import type { ResolverTarget } from "../resolver/resolver-dom.ts";
import type { ViewerContext } from "../viewer-context.ts";
import type { ViewerSlices } from "../../types/viewer.ts";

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
    0?: boolean | number;
    1?: number;
    2?: number;
    3?: number;
    preventDefault?: () => void;
    stopPropagation?: () => void;
    stopImmediatePropagation?: () => void;
}

type EventViewer = ViewerSlices;

interface EventWin extends Window {
    fullScreen?: boolean;
}

export function createEventController(
    slices: EventViewer,
    win: EventWin,
    doc: Document,
    ctx: ViewerContext
) {
    const {
        cache,
        timers,
        scopes,
        actions,
        modules,
        isDisabled,
        enableUntilPageReload,
        getElementsFromPoint,
        checkIMG
    } = ctx;
    const { move: moveScope, drag: dragScope } = scopes;
    let mdownstart: number | boolean | null = null;
    let winW = 0;
    let winH = 0;

    // Smooth scroll support (trackpad / smooth-scroll mouse)
    let wheelDeltaAccum = 0;
    let albumDeltaAccum = 0;
    let wheelLastXY: number[] | null = null;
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
        timers.clear("wheelZoom");
        timers.clear("albumDelta");
        wheelDeltaAccum = 0;
        albumDeltaAccum = 0;
    }

    function applyAccumulatedZoom() {
        const delta = wheelDeltaAccum;
        wheelDeltaAccum = 0;
        if (delta === 0 || slices.popup.fullZoomMode === "off") return;
        modules.fullzoom.resize(delta, wheelLastXY ?? undefined);
    }

    function viewportDimensions() {
        const rootEl = (doc.compatMode === "BackCompat" && doc.body) || doc.documentElement;
        const width = rootEl.clientWidth;
        const height = rootEl.clientHeight;
        if (width === winW && height === winH) return;
        winW = width;
        winH = height;
    }

    const boundShadowRoots = new WeakSet<ShadowRoot>();

    function teardownHoverState(e: EventMouseLike): boolean {
        const isFromPopup = e.relatedTarget === slices.dom.root || ctx.isPopupNode(e.relatedTarget);
        const tgt = e.target as HTMLElement | null;
        if (tgt && (ctx.isPopupNode(tgt) || (isFromPopup && tgt === slices.hover.target)))
            return true;
        if (
            slices.popup.state > 2 &&
            e.type === "mouseover" &&
            e.clientX === slices.popup.x &&
            e.clientY === slices.popup.y
        )
            return true;
        modules.caption.hideCaption({ resetBadge: true, resetTime: true });
        timers.clear("preview");
        timers.clear("onReady");
        timers.clear("resolver");
        if (e.relatedTarget) {
            modules.hoverMark.showHVR(false, e.relatedTarget as Node);
            modules.cursor.setCursorHint(false);
            const markedElement = (slices.hover.target ?? e.relatedTarget) as HTMLElement;
            const ls = slices.hover.lastTargetStyle;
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
            modules.resolver.resetNode(slices.hover.nodeToReset);
            slices.hover.nodeToReset = null;
        }
        if (slices.hover.target) {
            if (slices.dom.popup && timers.has("no_anim_in_album")) {
                timers.clear("no_anim_in_album");
                slices.dom.popup.style.transition = slices.popup.anim.css ?? "";
            }
            if (slices.hover.savedTitle) {
                slices.hover.target.title = slices.hover.savedTitle;
                slices.hover.savedTitle = undefined;
            }
            slices.hover.isHd = undefined;
            slices.hover.hdToggleSources = undefined;
            slices.hover.isSvg = undefined;
            slices.hover.target = null;
        }
        if (slices.popup.hideTime === 0 && slices.popup.state < 3)
            slices.popup.hideTime = Date.now();
        if (!e.target) {
            modules.mediaLoader.hide(e);
            return true;
        }
        return false;
    }

    function scheduleHoverPreview(
        e: EventMouseLike,
        trg: HTMLElement,
        src: unknown,
        cachedSrc: unknown,
        isFrozen: boolean
    ): void {
        if (src === 1) src = false;
        timers.clear("preview");
        if (!cfg.hz.waitHide) timers.clear("anim_end");
        if (!slices.popup.iFrame)
            win.addEventListener("mousemove", methods.onMouseMove as EventListener, {
                capture: true,
                signal: moveScope.signal()
            });
        if (!cachedSrc && typeof src === "string" && !getLegacy(trg, "remaining")) {
            if (cfg.hz.preload === 2 && !cache.hasLoaded(src)) ctx.hostPreload(src);
            setLegacy(trg, "remaining", src);
        }
        slices.hover.target = trg;
        slices.media.source = cachedSrc || src;
        savePointerPos(e);
        if (
            !isFrozen &&
            (!cfg.hz.waitHide || (cfg.hz.delay ?? 0) < 15) &&
            ((slices.popup.hidePending && slices.popup.state > 2) ||
                slices.popup.state === 2 ||
                (slices.popup.hideTime && Date.now() - slices.popup.hideTime < 200))
        ) {
            if (slices.popup.hideTime) slices.popup.hideTime = 0;
            slices.popup.hidePending = true;
            slices.popup.immediateReload = true;
            methods.load(slices.media.source);
            return;
        }
        if (
            slices.popup.hidePending &&
            slices.popup.state > 2 &&
            (cfg.hz.waitHide || !isDisabled())
        ) {
            modules.mediaLoader.hide(e);
            if (!slices.popup.anim.maxDelay && !slices.popup.iFrame)
                win.addEventListener("mousemove", methods.onMouseMove as EventListener, {
                    capture: true,
                    signal: moveScope.signal()
                });
            if (slices.popup.hideTime) slices.popup.hideTime = 0;
        }
        slices.popup.hidePending = true;
        slices.popup.immediateReload = false;
        if (cfg.hz.markOnHovered && (isFrozen || (cfg.hz.delay ?? 0) >= 25)) {
            if (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") {
                slices.hover.lastTargetStyle.cursor = trg.style.cursor;
                if (cfg.hz.cursorHintsOnHovered) {
                    modules.cursor.setCursorHint(e, null, "zoom");
                } else {
                    trg.style.cursor = "zoom-in";
                }
            }
            if (cfg.hz.markOnHovered === "styled" || cfg.hz.markOnHovered === "both") {
                modules.hoverMark.showHVR(true);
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
        if (delay) timers.setTimeout("preview", () => methods.load(slices.media.source), delay);
        else methods.load(slices.media.source);
    }

    function releaseFreeze(e?: MouseEvent | Event) {
        if (slices.input.tempFreeze) {
            slices.input.tempFreeze = false;
            slices.input.freeze = !isDisabled();
            return;
        }
        if (e && e.type === "mouseup") {
            const me = e as MouseEvent;
            const target = me.composedPath?.()[0] as Node | undefined;
            if ([1, 3, 4].includes(me.button)) {
                modules.shortcuts.key_action(me);
                return;
            }
            if (
                target !== slices.dom.root ||
                slices.popup.fullZoomMode !== "off" ||
                me.button !== 0
            )
                return;
            if (me.ctrlKey || me.shiftKey || me.altKey) return;
            if (slices.input.mouseDownX !== me.clientX || slices.input.mouseDownY !== me.clientY)
                return;
            modules.mediaLoader.reset(true);
            return;
        }
        if (slices.input.freezeOnKeyUp) modules.shortcuts.keyup_freeze();
    }

    function onMouseDown(e: MouseEvent & { fromIframe?: boolean }) {
        if (!cfg || !e.isTrusted || slices.popup.state < 0) return;
        const root = doc.compatMode && doc.compatMode[0] === "B" ? doc.body : doc.documentElement;
        if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return;
        const target = e.composedPath?.()[0] as (HTMLElement & { href?: string }) | undefined;

        const isRightButton = e.button === 2;
        let shouldFreeze =
            isRightButton &&
            slices.input.freeze &&
            slices.media.source !== undefined &&
            !isDisabled();

        if (slices.popup.hidePending && slices.popup.state < 3 && !shouldFreeze) {
            methods.onMouseOver({ relatedTarget: slices.hover.target });
            if (!slices.input.freeze || slices.hover.lastScrollTarget) {
                slices.input.freeze = true;
                slices.input.tempFreeze = true;
            }
            return;
        }
        if (e.button === 0) {
            if (methods.isVideo() && target?.closest?.(".vjs-control-bar")) {
                // Video.js sliders call preventDefault() on mousedown, leaving focus stranded in
                // a host-page input/iframe (so scOffInInput or the frame swallows shortcuts).
                // Move focus into the player when it is outside the popup without disturbing
                // controls already focused inside the shadow root (e.g., open menus).
                if (doc.activeElement !== slices.dom.root) {
                    slices.dom.videojs?.focus?.({ preventScroll: true });
                }
                return;
            }

            if (slices.popup.fullZoomMode !== "off") {
                if (e.fromIframe) return;
                if (
                    e.ctrlKey ||
                    (target && slices.dom.caption?.contains(target)) ||
                    slices.popup.fullZoomMode === "pan"
                ) {
                    mdownstart = true;
                    pdsp(e);
                    slices.popup.isFullZoomDragging = true;
                    modules.cursor.setCursor("grabbing");
                    slices.dom.popup?.classList.add(CSS_CLASSES.dragging);
                    if (slices.dom.cursorIndicator)
                        slices.dom.cursorIndicator.classList.remove(CSS_CLASSES.show);
                    win.addEventListener("mouseup", () => modules.fullzoom.fzDragEnd(), {
                        capture: true,
                        signal: dragScope.signal()
                    });
                }
                return;
            }
            if (target === slices.dom.media) {
                slices.input.mouseDownX = e.clientX;
                slices.input.mouseDownY = e.clientY;
                return;
            }
            if (slices.popup.hidePending)
                methods.onMouseOver({
                    relatedTarget: slices.hover.target,
                    clientX: e.clientX,
                    clientY: e.clientY
                });
            if (!slices.input.freeze || slices.hover.lastScrollTarget) {
                slices.input.freeze = true;
                slices.input.tempFreeze = true;
            }

            if (slices.popup.iFrame) {
                sendCommand({
                    cmd: "from_frame",
                    event: serializeEvent(e as unknown as Record<string, unknown>)
                });
            }

            return;
        }

        // middle button pressed
        if (
            e.button === 1 &&
            slices.popup.state === 4 &&
            slices.input.keymap?.usesKey("M1") // visible and the middle button is bound
        ) {
            e.preventDefault();
            return;
        }

        if (!isRightButton) return;
        if (cfg.hz.actTrigger === "m2") {
            enableUntilPageReload();
            shouldFreeze = isDisabled();
            if (slices.popup.hidePending && shouldFreeze) {
                slices.media.altM2 =
                    slices.media.source === null
                        ? getLegacy(slices.hover.target, "remaining")
                        : (slices.media.altM2 ?? slices.media.source);
            }
        } else if (slices.input.freezeOnKeyUp) {
            modules.shortcuts.keyup_freeze();
            slices.input.tempFreeze = Boolean(slices.input.freeze);
        }
        mdownstart = e.timeStamp;
        slices.input.mouseDownX = e.clientX;
        slices.input.mouseDownY = e.clientY;

        if (target?.href || (target?.parentNode as (Node & { href?: string }) | null)?.href) {
            e.preventDefault();
        }

        if (slices.popup.iFrame) {
            sendCommand({
                cmd: "from_frame",
                event: serializeEvent(e as unknown as Record<string, unknown>)
            });
            return;
        }

        if (
            slices.popup.state > 2 &&
            (cfg.hz.fzOnPress === 1 || cfg.hz.fzOnPress === 2) &&
            slices.popup.fullZoomMode === "off"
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
            Math.abs(slices.input.mouseDownX - e.clientX) > 5 ||
            Math.abs(slices.input.mouseDownY - e.clientY) > 5;
        if (!mdownstart || e.button !== 2 || isCursorMoved) {
            if (mdownstart) mdownstart = null;

            if (
                e.button === 2 &&
                (!slices.popup.hidePending || slices.popup.state > 2) &&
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
                (!elapsed && slices.popup.fullZoomMode === "off" && cfg.hz.fzOnPress === 1));

        if (shouldFullZoom) {
            modules.shortcuts.runShortcutAction(
                slices.popup.fullZoomMode !== "off" || e.shiftKey
                    ? "view.fullZoomOtherMode"
                    : "view.fullZoom"
            );
            pdsp(e);
            return;
        }

        const hasAltSrc = slices.popup.state < 3 && slices.media.altM2 !== undefined;

        if (hasAltSrc) {
            if (elapsed) return;
            methods.load(slices.media.altM2);
            slices.media.altM2 = undefined;
            slices.media.source = undefined;
            pdsp(e);
            return;
        }

        if (
            elapsed &&
            slices.popup.state > 2 &&
            slices.popup.fullZoomMode === "off" &&
            cfg.hz.fzOnPress === 1
        ) {
            return;
        }

        if (
            (slices.dom.popup && slices.dom.popup.contains(e.target as Node)) ||
            (slices.dom.root && e.target === slices.dom.root)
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
                slices.hover.target = slices.hover.nodeToReset = target as HTMLElement;
                slices.popup.hidePending = true;
                savePointerPos(e as unknown as EventMouseLike);
                ctx.hostSet(Array.isArray(imgSrc) ? imgSrc[0] : imgSrc);
                pdsp(e);
            }
        }
    }

    function positionFullZoom(e: EventMouseLike, incrementalZoom?: boolean) {
        const trg = e?.target as HTMLElement | undefined;
        // that's keydown event
        if (trg && typeof e?.clientX !== "number") {
            e?.preventDefault?.();
            return;
        }

        let posX: number | null = slices.popup.x;
        let posY = slices.popup.y;
        let width = 0;
        let height = 0;
        const rot = slices.popup.state === 4 && modules.video.popupRotation() % 180;
        if (mdownstart === true) mdownstart = false;
        if (trg) savePointerPos(e);
        const dbox = slices.popup.boxMetrics;
        if (!dbox) return;

        if (slices.popup.fullZoomMode === "pan" && e[0] !== true) {
            const style = slices.dom.box!.style;
            if (slices.popup.isFullZoomDragging && trg && posX !== null) {
                posX = parseFloat(style.left) - posX + (e.clientX ?? 0);
                posY = parseFloat(style.top) - posY + (e.clientY ?? 0);
            } else if (e[1] !== undefined) {
                posX = parseFloat(style.left) + Number(e[0] ?? 0);
                posY = parseFloat(style.top) + e[1];
            } else posX = null;
        } else {
            let shift = 0;
            if (slices.dom.box === slices.dom.popup) {
                width = e[2] || parseInt(slices.dom.popup!.style.width, 10);
                height = parseInt(
                    String(
                        width * (slices.dom.media!.naturalHeight / slices.dom.media!.naturalWidth)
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
                width = slices.popup.loaderSize.loaderWidth;
                height = slices.popup.loaderSize.loaderHeight;
                if (rot) {
                    [width, height] = [height, width];
                    shift = (width - height) / 2;
                }
            }
            posX =
                (width - dbox.paddingBorderX > winW
                    ? -((slices.popup.x * (width - winW + 80)) / winW) + 40
                    : (winW - width) / 2) +
                shift -
                (dbox.marginLeft ?? 0);
            posY =
                (height - dbox.paddingBorderY > winH
                    ? -((slices.popup.y * (height - winH + 80)) / winH) + 40
                    : (winH - height) / 2) -
                shift -
                (dbox.marginTop ?? 0) +
                modules.caption.getCapHeight() / 2;
        }

        if (e[2] !== undefined) {
            width = Math.floor(e[2]);
            height = Math.ceil(e[3] ?? 0);
            if (slices.popup.fullZoomMode === "pan" && !incrementalZoom && posX !== null) {
                const marginLeft = dbox.marginLeft ?? 0;
                const marginTop = dbox.marginTop ?? 0;
                const boxWidth = width + dbox.paddingBorderX;
                const boxHeight = height + dbox.paddingBorderY;
                const shift = rot ? (boxHeight - boxWidth) / 2 : 0;
                const fit = (position: number, space: number) =>
                    Math.max(Math.min(position, Math.max(0, space)), Math.min(0, space));
                posX =
                    fit(posX + marginLeft - shift, winW - (rot ? boxHeight : boxWidth)) +
                    shift -
                    marginLeft;
                posY =
                    fit(posY + marginTop + shift, winH - (rot ? boxWidth : boxHeight)) -
                    shift -
                    marginTop;
            }
            slices.dom.box!.style.width = width + "px";
            slices.dom.box!.style.height = height + "px";
            modules.caption.updateCaption(null, width, height);
        }

        if (posX !== null) {
            slices.dom.box!.style.left = Math.floor(posX) + "px";
            slices.dom.box!.style.top = Math.floor(posY) + "px";
        }
    }

    function handleHoverMove(e: EventMouseLike | undefined, trg: Element | null | undefined) {
        modules.cursor.setCursorHint(e);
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
        const isPopup = ctx.isPopupNode(trg);
        if (slices.popup.state < 3) {
            if (cfg.hz.delayOnIdle && !slices.popup.immediateReload && slices.popup.state < 2) {
                timers.clear("resolver");
                timers.setTimeout("preview", methods.load, cfg.hz.delay);
            }
        } else if (
            ((isPopup || trg === slices.dom.root || slices.dom.popup?.contains(trg ?? null)) &&
                slices.popup.targetRect &&
                ((slices.popup.targetRect.Left ?? 0) > (e.pageX ?? 0) ||
                    (slices.popup.targetRect.Right ?? 0) < (e.pageX ?? 0) ||
                    (slices.popup.targetRect.Top ?? 0) > (e.pageY ?? 0) ||
                    (slices.popup.targetRect.Bottom ?? 0) < (e.pageY ?? 0))) ||
            (!isPopup &&
                trg !== slices.dom.root &&
                slices.hover.target !== trg &&
                !slices.dom.popup?.contains(trg ?? null))
        )
            methods.onMouseOver({
                relatedTarget: slices.hover.target,
                clientX: e.clientX,
                clientY: e.clientY
            });
        else if (
            cfg.hz.move &&
            slices.popup.state > 2 &&
            !timers.has("m_move") &&
            (slices.popup.state === 3 || (cfg.hz.placement ?? 0) < 2 || (cfg.hz.placement ?? 0) > 3)
        )
            timers.requestFrame("m_move", methods.showOnMouseMove, win.requestAnimationFrame);
    }

    const methods = {
        onVisibilityChange: function (e: Event) {
            if (doc.hidden) {
                modules.cursor.setCursorHint(false);
                if (slices.popup.fullZoomMode === "off" && slices.popup.hidePending)
                    methods.onMouseOver({ relatedTarget: slices.hover.target });
            } else if (slices.popup.fullZoomMode === "off") {
                releaseFreeze(e);
            }
        },

        onPageScroll: function (e?: Event) {
            if (e) {
                if (slices.popup.fullZoomMode !== "off") return;
                if (!ctx.isPopupNode(e.target) && e.target !== slices.dom.root) {
                    if (
                        slices.hover.lastScrollTarget &&
                        slices.hover.lastScrollTarget !== e.target
                    ) {
                        slices.hover.multiScrollTarget = true;
                        slices.hover.lastScrollTarget = null;
                    } else if (!slices.hover.multiScrollTarget) {
                        slices.hover.lastScrollTarget = e.target;
                    }
                }
            }
            if (slices.input.freeze || slices.input.freezeOnKeyUp) return;
            if (e) {
                if (slices.popup.hidePending)
                    methods.onMouseOver({ relatedTarget: slices.hover.target });
                savePointerPos(e as EventMouseLike);
            }
            slices.input.freeze = true;
            win.addEventListener("mousemove", methods.mover, true);
        },

        mover: function (e: MouseEvent) {
            if (slices.popup.x === e.clientX && slices.popup.y === e.clientY) return;
            win.removeEventListener("mousemove", methods.mover, true);
            if (slices.input.freezeOnKeyUp) {
                slices.hover.lastScrollTarget = null;
                slices.hover.multiScrollTarget = false;
                return;
            }
            if (slices.input.freeze && !slices.input.tempFreeze) {
                slices.input.freeze = !isDisabled();
            }
            if (slices.hover.multiScrollTarget || slices.hover.lastScrollTarget !== e.target) {
                if (slices.popup.hideTime !== null) slices.popup.hideTime -= 1e3;
                methods.onMouseOver(e as unknown as EventMouseLike);
            }
            slices.hover.lastScrollTarget = null;
            slices.hover.multiScrollTarget = false;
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
                slices.hover.target &&
                cfg.hz.pileWheel &&
                !e?.altKey &&
                (slices.popup.fullZoomMode === "off" ||
                    e?.shiftKey ||
                    posX < gap ||
                    posY < gap ||
                    win.innerWidth - posX < gap ||
                    win.innerHeight - posY < gap ||
                    (target && !slices.dom.popup?.contains(target)));
            const hasAlbum = Boolean(getLegacy(slices.hover.target, "albumId"));
            if (
                methods.isVideo() &&
                (e?.ctrlKey ||
                    (!hasAlbum && !cfg.hz.scrollVideoWithCtrl && isScroll) ||
                    (target?.closest?.(".vjs-progress-control, .vjs-volume-panel") &&
                        !e?.shiftKey &&
                        !e?.altKey))
            ) {
                return 2;
            }

            if (hasAlbum && isScroll) return 1;

            return 0;
        },

        isVideo: function () {
            return (
                Boolean(slices.dom.media) &&
                (slices.dom.media === slices.dom.video || slices.dom.media === slices.dom.videojs)
            );
        },

        isFullscreenVideo: function () {
            return (
                methods.isVideo() &&
                !!(
                    win.fullScreen ||
                    doc.fullscreenElement ||
                    (winW === win.screen.width && winH === win.screen.height)
                )
            );
        },

        onWheel: function (e: WheelEvent & { wheelDelta?: number; wheelDeltaX?: number }) {
            slices.hover.lastEvent = e;
            if (e.clientX >= winW || e.clientY >= winH || slices.popup.state < 0) return;
            const target =
                slices.dom.root?.shadowRoot?.elementsFromPoint?.(e.clientX, e.clientY)?.[0] ||
                doc.elementsFromPoint(e.clientX, e.clientY)?.[0];
            if (!target) return;

            if (slices.dom.popup?.contains(target) && isVideoControlBarTarget(target)) {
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
                    modules.shortcuts.runShortcutAction(
                        wheelDown ? "media.volumeUp" : "media.volumeDown"
                    );
                } else if (slices.popup.state === 4) {
                    modules.shortcuts.runShortcutAction(wheelDown ? "media.forward" : "media.back");
                }
                return;
            } else if (
                slices.popup.galleryState === 2 &&
                slices.dom.gallery?.contains(target) &&
                e.ctrlKey
            ) {
                pdsp(e);
                cfg.hz.galleryGridSize = Math.round(
                    (cfg.hz.galleryGridSize ?? 150) * (e.deltaY < 0 ? 1.25 : 1 / 1.25)
                );
                modules.gallery.gallery(2);
                return;
            } else if (
                slices.popup.galleryState === 2 &&
                slices.dom.gallery?.contains(target) &&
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
                        timers.setTimeout(
                            "albumDelta",
                            () => {
                                albumDeltaAccum = 0;
                            },
                            200
                        );
                        if (Math.abs(albumDeltaAccum) >= 80) {
                            modules.gallery.album(albumDeltaAccum > 0 ? 1 : -1, true);
                            albumDeltaAccum = 0;
                        }
                    } else {
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            delay = (e.deltaX || -(e.wheelDeltaX ?? 0)) > 0;
                        } else delay = (e.deltaY || -(e.wheelDelta ?? 0)) > 0;
                        modules.gallery.album(delay ? 1 : -1, true);
                    }
                }
                pdsp(e);
                return;
            } else if (slices.popup.fullZoomMode !== "off") {
                if (delay !== null) {
                    lastZoomScrollTime = e.timeStamp;
                    const xy_img = slices.dom.popup?.contains(target) ? [e.clientX, e.clientY] : [];
                    wheelLastXY = slices.popup.fullZoomMode === "pan" ? xy_img : null;

                    if (cfg.hz.smoothScroll) {
                        wheelDeltaAccum += e.deltaY || -(e.wheelDelta ?? 0) || 0;
                        if (!timers.has("wheelZoom")) {
                            timers.requestFrame("wheelZoom", applyAccumulatedZoom);
                        }
                    } else {
                        modules.fullzoom.resize(
                            (e.deltaY || -(e.wheelDelta ?? 0)) > 0 ? "-" : "+",
                            xy_img
                        );
                    }
                }
                pdsp(e);
                return;
            }
            slices.hover.lastScrollTarget = slices.hover.target;
            modules.mediaLoader.reset();
        },

        onMouseLeave: function (e?: MouseEvent) {
            modules.cursor.setCursorHint(false);
            if (
                !e ||
                slices.popup.fullZoomMode !== "off" ||
                !slices.popup.hidePending ||
                e.relatedTarget ||
                slices.popup.iFrame
            )
                return;
            if (slices.popup.x === e.clientX && slices.popup.y === e.clientY) return;
            methods.onMouseOver({
                relatedTarget: slices.hover.target,
                clientX: e.clientX,
                clientY: e.clientY
            });
        },

        onMouseOver: function (e: EventMouseLike) {
            const freezeKey = cfg._freezeTriggerEventKey ?? "";
            const isFreezeTrigger = (ev: EventMouseLike) =>
                Boolean(freezeKey && (ev as Record<string, unknown>)[freezeKey]);
            if (
                (isDisabled() && (slices.input.freeze || isFreezeTrigger(e))) ||
                slices.popup.state < 0 ||
                slices.popup.fullZoomMode !== "off" ||
                (doc.fullscreenElement && doc.fullscreenElement !== slices.dom.root)
            ) {
                return;
            }

            let src: unknown, trg: HTMLElement, cachedSrc: unknown;
            const isFrozen = slices.input.freeze && !isDisabled() && !isFreezeTrigger(e);

            if (e.target === slices.dom.root) return;

            if (slices.popup.hidePending && teardownHoverState(e)) return;

            trg = e.target as HTMLElement;
            const candidates = getLegacy(trg, "candidates");
            if (candidates === true || (trg.shadowRoot && boundShadowRoots.has(trg.shadowRoot))) {
                if (slices.popup.hidePending) modules.mediaLoader.hide(e);
                modules.hoverMark.showHVR(false);
                return;
            }

            if (trg.clientWidth > winW * 0.8 && trg.clientHeight > winH * 0.8 && !trg.shadowRoot) {
                if (slices.popup.hidePending) modules.mediaLoader.hide(e);
                return;
            }
            if (candidates && typeof candidates !== "boolean") {
                cachedSrc = candidates;
            }
            if (!cachedSrc) {
                const remaining = getLegacy(trg, "remaining");
                if (remaining) src = remaining;
                else slices.hover.target = trg;
            }
            if (
                cachedSrc ||
                src ||
                (src = ctx.hostFind(trg as ResolverTarget, e.clientX, e.clientY)) ||
                src === null
            ) {
                scheduleHoverPreview(e, trg, src, cachedSrc, Boolean(isFrozen));
            } else if (trg.shadowRoot) {
                if (slices.popup.hidePending) modules.mediaLoader.hide(e);
                if (!boundShadowRoots.has(trg.shadowRoot)) {
                    trg.shadowRoot.addEventListener(
                        "mouseover",
                        methods.onMouseOver as EventListener,
                        true
                    );
                    boundShadowRoots.add(trg.shadowRoot);
                }
            } else {
                setLegacy(trg, "candidates", true);
                slices.hover.target = null;
                if (slices.popup.hidePending) modules.mediaLoader.hide(e);
                modules.hoverMark.showHVR(false);
            }
        },

        load: function (src: unknown) {
            if (
                (cfg.hz.waitHide || !isDisabled()) &&
                slices.popup.anim.maxDelay &&
                !slices.popup.iFrame
            )
                win.addEventListener("mousemove", methods.onMouseMove as EventListener, {
                    capture: true,
                    signal: moveScope.signal()
                });
            if (!slices.hover.target) return;
            if (src === undefined)
                src =
                    (cfg.hz.delayOnIdle && getLegacy(slices.hover.target, "remaining")) ||
                    slices.media.source;
            if (slices.media.source !== undefined) slices.media.source = undefined;
            if (slices.media.altM2 !== undefined) slices.media.altM2 = undefined;
            slices.popup.targetRect = (
                getNodeMeta(slices.hover.target)?.overflowParent || slices.hover.target
            ).getBoundingClientRect() as EventViewer["popup"]["targetRect"];
            slices.popup.targetRect!.Left = slices.popup.targetRect!.left + win.scrollX;
            slices.popup.targetRect!.Right =
                slices.popup.targetRect!.Left + slices.popup.targetRect!.width;
            slices.popup.targetRect!.Top = slices.popup.targetRect!.top + win.scrollY;
            slices.popup.targetRect!.Bottom =
                slices.popup.targetRect!.Top + slices.popup.targetRect!.height;

            if (
                (cfg.hz.markOnHovered === "cr" || cfg.hz.markOnHovered === "both") &&
                slices.hover.lastTargetStyle.cursor !== null
            ) {
                if (slices.dom.popup) slices.dom.popup.style.cursor = "";
                slices.hover.target.style.cursor = slices.hover.lastTargetStyle.cursor;
                slices.hover.lastTargetStyle.cursor = null;
                modules.cursor.setCursorHint();
            }
            const srcObj =
                src && typeof src === "object" ? (src as { URL?: string; params?: unknown }) : null;
            if (src === null || srcObj?.params || src === false) {
                if (
                    src === false ||
                    (srcObj?.URL &&
                        (src = modules.resolver.resolve(
                            srcObj.URL,
                            srcObj.params,
                            slices.hover.target as ResolverTarget
                        )) === 1)
                ) {
                    modules.domShell.create();
                    ctx.show("R_js");
                    return;
                }
                if (src === false) {
                    modules.mediaLoader.reset();
                    return;
                }
                if (src === null) {
                    if (slices.popup.state < 4 || !getLegacy(slices.hover.target, "candidates")) {
                        if (slices.popup.state >= 3) {
                            modules.mediaLoader.stopMedia(true);
                        }
                        modules.domShell.create();
                        ctx.show("res");
                    }
                    return;
                }
            }
            const albumId = getLegacy(slices.hover.target, "albumId");
            if (albumId) {
                const idx = cache.getAlbum(albumId)?.[0] ?? 1;
                modules.gallery.album(String(idx));
                return;
            }
            ctx.hostSet(src);
        },

        onMouseMove: function (e?: EventMouseLike, incrementalZoom?: boolean) {
            if (
                (e && slices.popup.x === e.clientX && slices.popup.y === e.clientY) ||
                slices.popup.state < 0 ||
                (doc.fullscreenElement && doc.fullscreenElement !== slices.dom.root)
            ) {
                return;
            }
            if (e?.type) slices.hover.lastEvent = e as unknown as Event;
            actions.rotate(0);
            let trg = e?.target as Element | null | undefined;
            while (trg?.shadowRoot && trg !== slices.hover.target && e?.clientX && e?.clientY) {
                const newTrg = trg.shadowRoot.elementsFromPoint(e.clientX, e.clientY)?.[0];
                if (!newTrg || newTrg === trg) break;
                trg = newTrg;
            }

            if (slices.popup.fullZoomMode !== "off") {
                const target =
                    slices.dom.root?.shadowRoot?.elementsFromPoint(
                        e?.clientX ?? slices.popup.x,
                        e?.clientY ?? slices.popup.y
                    )?.[0] || trg;
                if (cfg.hz.cursorHints) {
                    modules.cursor.setCursorHint(e, target);
                } else {
                    if (methods.shouldScroll(e as unknown as Event, target)) {
                        modules.cursor.setCursor();
                    } else if (trg) {
                        if (!slices.popup.isFullZoomDragging) {
                            modules.cursor.setCursor("zoom-in");
                        }
                    }
                }
                positionFullZoom(e || {}, incrementalZoom);
                return;
            }
            handleHoverMove(e, trg);
        },

        showOnMouseMove: function () {
            if (slices.popup.state > 2) ctx.show();
            timers.clear("m_move");
        },

        onWinResize: function () {
            viewportDimensions();
            if (slices.popup.state < 3) return;
            if (slices.popup.fullZoomMode === "off") {
                ctx.show();
            } else if (slices.popup.fullZoomMode === "follow") {
                if (slices.popup.resizeMode) {
                    modules.fullzoom.resize(slices.popup.resizeMode);
                } else {
                    methods.onMouseMove();
                }
            }
        },

        onBlur: function () {
            modules.cursor.setCursorHint(false);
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
        getWinSize: (): [number, number] => [winW, winH]
    };
}
