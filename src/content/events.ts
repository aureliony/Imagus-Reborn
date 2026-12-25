"use strict";

import { Port, cfg, sendRuntimeMessage } from "../common/app.ts";
import { serializeEvent, pdsp, checkBG } from "./utils.ts";
import { computeFullZoomBox } from "./fullzoom.ts";

/**
 * Owns viewport tracking, pointer/wheel/scroll state, and hover/move/click
 * interaction handlers for the content script.
 */
export function createEventController(
    viewer: any,
    win: any,
    doc: Document,
    {
        cache,
        timers,
        isDisabled,
        enableUntilPageReload,
        rotate,
        getElementsFromPoint,
        checkIMG
    }: any
) {
    let mdownstart: any;
    let winW: any;
    let winH: any;
    let topWinW: any;
    let topWinH: any;

    // Smooth scroll support (trackpad / smooth-scroll mouse)
    let wheelRAF: any = null;
    let wheelDeltaAccum = 0;
    let albumDeltaAccum = 0;
    let wheelLastXY: any;
    let albumDeltaTimer: any;
    let lastZoomScrollTime = 0;

    function savePointerPos(e: any) {
        viewer.x = e.clientX;
        viewer.y = e.clientY;

        if (e.screenX !== undefined && e.screenY !== undefined) {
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
        viewer.resize(delta, wheelLastXY);
    }

    function viewportDimensions(targetDoc?: Document) {
        const d = targetDoc || doc;
        const rootEl = (d.compatMode === "BackCompat" && d.body) || d.documentElement;
        const w = rootEl.clientWidth;
        const h = rootEl.clientHeight;
        if (targetDoc) return { width: w, height: h };
        if (w === winW && h === winH) return;
        winW = w;
        winH = h;
        topWinW = w;
        topWinH = h;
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
                    viewer.tbarClick(me);
                } else {
                    viewer.key_action(me);
                }
                return;
            }
            if (target !== viewer.ROOT || viewer.fullZm || me.button !== 0) return;
            if (me.ctrlKey || me.shiftKey || me.altKey) return;
            if (viewer.md_x !== me.clientX || viewer.md_y !== me.clientY) return;
            viewer.reset(true);
            return;
        }
        if (viewer.keyup_freeze_on) viewer.keyup_freeze();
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
                    m2:
                        viewer.SRC === null
                            ? viewer.TRG.IMGS_c_resolved
                            : viewer.SRC.m2 || viewer.SRC
                };
            }
        } else if (viewer.keyup_freeze_on) {
            viewer.keyup_freeze();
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

        const hasAltSrc = viewer.state < 3 && viewer.SRC && viewer.SRC.m2 !== undefined;

        if (hasAltSrc) {
            if (elapsed) return;
            methods.load(viewer.SRC.m2);
            viewer.SRC = undefined;
            pdsp(e);
            return;
        }

        if (elapsed && viewer.state > 2 && !viewer.fullZm && cfg.hz.fzOnPress === 1) {
            return;
        }

        if (viewer.DIV?.contains(e.target) || (viewer.ROOT && e.target === viewer.ROOT)) {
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
                viewer.TRG = viewer.nodeToReset = target;
                viewer.fireHide = true;
                savePointerPos(e);
                viewer.set(Array.isArray(imgSrc) ? imgSrc[0] : imgSrc);
                pdsp(e);
            }
        }
    }

    const methods = {
        onVisibilityChange: function (e: Event) {
            if (doc.hidden) {
                viewer.setCursorHint(false);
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
                savePointerPos(e);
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
                viewer.hideTime -= 1e3;
                methods.m_over(e);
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
            const x = e?.clientX ?? viewer.x;
            const y = e?.clientY ?? viewer.y;
            target ||= e?.target instanceof Element ? e.target : null;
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
                viewer.ROOT.shadowRoot.elementsFromPoint?.(e.clientX, e.clientY)?.[0] ||
                doc.elementsFromPoint(e.clientX, e.clientY)?.[0];
            if (!target) return;

            if (
                viewer.DIV.contains(target) &&
                target.closest(".imagus-sidebar, .vjs-control-bar") &&
                !target.closest(".vjs-progress-control, .vjs-volume-panel")
            ) {
                return;
            }

            let d: number | boolean | null = cfg.hz.scrollDelay ?? 0;
            if (viewer.state > 2 && d >= 20)
                if (e.timeStamp - (viewer.lastScrollTime || 0) < d) d = null;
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
                    viewer.runShortcutAction(wheelDown ? "media.volumeUp" : "media.volumeDown");
                } else if (viewer.state === 4) {
                    viewer.runShortcutAction(wheelDown ? "media.forward" : "media.back");
                }
                return;
            } else if (viewer.galleryState === 2 && viewer.GLR.contains(target) && e.ctrlKey) {
                pdsp(e);
                cfg.hz.galleryGridSize = Math.round(
                    (cfg.hz.galleryGridSize ?? 150) * (e.deltaY < 0 ? 1.25 : 1 / 1.25)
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
                            viewer.album(albumDeltaAccum > 0 ? 1 : -1, true);
                            albumDeltaAccum = 0;
                        }
                    } else {
                        if (cfg.hz.pileWheel === 2) {
                            if (!e.deltaX && !e.wheelDeltaX) return;
                            d = (e.deltaX || -(e.wheelDeltaX ?? 0)) > 0;
                        } else d = (e.deltaY || -(e.wheelDelta ?? 0)) > 0;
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
                        wheelDeltaAccum += e.deltaY || -(e.wheelDelta ?? 0) || 0;
                        if (!wheelRAF) {
                            wheelRAF = requestAnimationFrame(applyAccumulatedZoom);
                        }
                    } else {
                        viewer.resize((e.deltaY || -(e.wheelDelta ?? 0)) > 0 ? "-" : "+", xy_img);
                    }
                }
                pdsp(e);
                return;
            }
            viewer.lastScrollTRG = viewer.TRG;
            viewer.reset();
        },

        m_leave: function (e?: MouseEvent) {
            viewer.setCursorHint(false);
            if (!e || viewer.fullZm || !viewer.fireHide || e.relatedTarget || viewer.iFrame) return;
            if (viewer.x === e.clientX && viewer.y === e.clientY) return;
            methods.m_over({ relatedTarget: viewer.TRG, clientX: e.clientX, clientY: e.clientY });
        },

        m_over: function (e: any) {
            const freezeKey = cfg._freezeTriggerEventKey ?? "";
            if (
                (isDisabled() && (viewer.freeze || (freezeKey && e[freezeKey]))) ||
                viewer.state < 0 ||
                viewer.fullZm ||
                (doc.fullscreenElement && doc.fullscreenElement !== viewer.ROOT)
            ) {
                return;
            }

            let src, trg, cachedSrc;
            const isFrozen = viewer.freeze && !isDisabled() && !(freezeKey && e[freezeKey]);

            if (e.target === viewer.ROOT) return;

            if (viewer.fireHide) {
                const isFromPopup = e.relatedTarget === viewer.ROOT || (e.relatedTarget || e).IMGS_;
                if (e.target && (e.target.IMGS_ || (isFromPopup && e.target === viewer.TRG)))
                    return;
                if (
                    viewer.state > 2 &&
                    e.type === "mouseover" &&
                    e.clientX === viewer.x &&
                    e.clientY === viewer.y
                )
                    return;
                viewer.hideCaption({ resetBadge: true, resetTime: true });
                timers.clear("preview");
                timers.clear("onReady");
                timers.clear("resolver");
                if (e.relatedTarget) {
                    viewer.showHVR(false, e.relatedTarget);
                    viewer.setCursorHint(false);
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
                    if (viewer.DIV && timers.has("no_anim_in_album")) {
                        timers.clear("no_anim_in_album");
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
                cachedSrc = trg.IMGS_c;
            }
            if (!cachedSrc) {
                if (trg.IMGS_c_resolved) src = trg.IMGS_c_resolved;
                else viewer.TRG = trg;
            }
            if (
                cachedSrc ||
                src ||
                (src = viewer.find(trg, e.clientX, e.clientY)) ||
                src === null
            ) {
                if (src === 1) src = false;
                timers.clear("preview");
                if (!cfg.hz.waitHide) timers.clear("anim_end");
                if (!viewer.iFrame) win.addEventListener("mousemove", methods.m_move, true);
                if (!cachedSrc && src && !trg.IMGS_c_resolved) {
                    if (cfg.hz.preload === 2 && !cache.hasLoaded(src)) viewer._preload(src);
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
                    viewer.hide(e);
                    if (!viewer.anim.maxDelay && !viewer.iFrame)
                        win.addEventListener("mousemove", methods.m_move, true);
                    if (viewer.hideTime) viewer.hideTime = 0;
                }
                viewer.fireHide = true;
                if (cfg.hz.markOnHovered && (isFrozen || (cfg.hz.delay ?? 0) >= 25)) {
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
                    trg.shadowRoot.addEventListener("mouseover", methods.m_over, true);
                    trg.IMGS_m_over = true;
                }
            } else {
                trg.IMGS_c = true;
                viewer.TRG = null;
                if (viewer.fireHide) viewer.hide(e);
                viewer.showHVR(false);
            }
        },

        load: function (src: unknown) {
            if ((cfg.hz.waitHide || !isDisabled()) && viewer.anim.maxDelay && !viewer.iFrame)
                win.addEventListener("mousemove", methods.m_move, true);
            if (!viewer.TRG) return;
            if (src === undefined)
                src = (cfg.hz.delayOnIdle && viewer.TRG.IMGS_c_resolved) || viewer.SRC;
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
            const srcObj =
                src && typeof src === "object" ? (src as { URL?: string; params?: unknown }) : null;
            if (src === null || srcObj?.params || src === false) {
                if (
                    src === false ||
                    (srcObj && (src = viewer.resolve(srcObj.URL, srcObj.params, viewer.TRG)) === 1)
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
                const idx = viewer.TRG.IMGS_album_idx ?? cache.getAlbum(viewer.TRG.IMGS_album)[0];
                viewer.album(String(idx));
                return;
            }
            viewer.set(src);
        },

        m_move: function (e?: any, incrementalZoom?: boolean) {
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
                    if (methods.shouldScroll(e, target)) {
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

                let x = viewer.x;
                let y = viewer.y;
                let w;
                let h;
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
                            h = cache.getSvgSize(viewer.IMG.src);
                            h = h ? h[1] / h[0] : 0;
                        }
                        w = e[2] || parseInt(viewer.DIV.style.width, 10);
                        h = parseInt(
                            String(w * (h || viewer.CNT.naturalHeight / viewer.CNT.naturalWidth)),
                            10
                        );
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
                        const fit = (position: number, space: number) =>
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
                ((trg?.IMGS_ || trg === viewer.ROOT || viewer.DIV.contains(trg)) &&
                    viewer.TBOX &&
                    (viewer.TBOX.Left > e.pageX ||
                        viewer.TBOX.Right < e.pageX ||
                        viewer.TBOX.Top > e.pageY ||
                        viewer.TBOX.Bottom < e.pageY)) ||
                (!trg?.IMGS_ &&
                    trg !== viewer.ROOT &&
                    viewer.TRG !== trg &&
                    !viewer.DIV.contains(trg))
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
            if (viewer.state > 2) viewer.show();
            timers.clear("m_move");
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
                    methods.m_move();
                }
            }
        },

        onBlur: function () {
            viewer.setCursorHint(false);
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
