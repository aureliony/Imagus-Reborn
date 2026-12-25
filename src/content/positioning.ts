"use strict";

import type { DBoxMetrics, TargetBox } from "../types/viewer.ts";

export interface PopupLayoutInput {
    x: number;
    y: number;
    pointerX?: number;
    pointerY?: number;
    winW: number;
    winH: number;
    width: number;
    height: number;
    dbox: DBoxMetrics;
    tbox?: TargetBox | null;
    rot?: boolean | number;
    capHeight?: number;
    placement?: number;
    fullspace?: boolean;
    scaleUp?: boolean;
    minPopupDistance?: number;
    isHelperTarget?: boolean;
    capPos?: number;
}

export interface LoaderLayoutInput {
    x: number;
    y: number;
    winW: number;
    winH: number;
    ldrW: number;
    ldrH: number;
    placement?: number;
    minPopupDistance?: number;
}

/**
 * Pure popup sizing and placement math extracted from `show()`.
 */
export function computePopupLayout({
    x,
    y,
    pointerX = x,
    pointerY = y,
    winW,
    winH,
    width,
    height,
    dbox,
    tbox,
    rot = false,
    capHeight = 0,
    placement = 0,
    fullspace = false,
    scaleUp = false,
    minPopupDistance = 0,
    isHelperTarget = false,
    capPos = 0
}: PopupLayoutInput) {
    let w = width;
    let h = height;
    let rSide = winW - x;
    let bSide = winH - y;

    if (rot) {
        [w, h] = [h, w];
    }
    if (placement === 3 && tbox) {
        x = tbox.left;
        y = tbox.top;
        rSide = winW - tbox.right;
        bSide = winH - tbox.bottom;
    }

    const ratio = w / h;
    const lrMax = Math.max(rSide, x);
    const tbMax = Math.max(bSide, y);
    const useFullSpace = fullspace || placement === 2;
    const wBor = dbox.wm + (rot ? dbox.hpb : dbox.wpb);
    const hBor = dbox.hm + (rot ? dbox.wpb : dbox.hpb) + capHeight;

    let wImageAreaMin = Math.min(w, (useFullSpace ? winW : lrMax) - wBor);
    let wImageWinMin = Math.min(w, winW - wBor);
    let hImageWinMin = Math.min(h, winH - hBor);
    let hImageAreaMin = Math.min(h, (useFullSpace ? winH : tbMax) - hBor);

    if (scaleUp) {
        wImageAreaMin = wImageWinMin = winW - wBor;
        hImageAreaMin = hImageWinMin = winH - hBor;
    }

    let tmp;
    if ((tmp = wImageAreaMin / ratio) > hImageWinMin) wImageAreaMin = hImageWinMin * ratio;
    else hImageWinMin = tmp;
    if ((tmp = hImageAreaMin * ratio) > wImageWinMin) hImageAreaMin = wImageWinMin / ratio;
    else wImageWinMin = tmp;

    if (wImageWinMin > wImageAreaMin) {
        w = Math.floor(wImageWinMin);
        h = Math.ceil(hImageAreaMin);
    } else {
        w = Math.floor(wImageAreaMin);
        h = Math.ceil(hImageWinMin);
    }

    const boxW = w + wBor;
    const boxH = h + hBor;
    let dist: number | false = !isHelperTarget && minPopupDistance;
    let placeVertically: boolean | null = null;
    let left;
    let top;

    switch (placement) {
        case 1: // cursor at pop-up side
            placeVertically = lrMax < boxW;
            if (
                placeVertically &&
                fullspace &&
                (winH - boxH <= winW - boxW || boxW <= lrMax)
            ) {
                placeVertically = false;
            }
            left = x - (placeVertically ? boxW / 2 : x < rSide ? 0 : boxW);
            top = y - (placeVertically ? (y < bSide ? 0 : boxH) : boxH / 2);
            break;
        case 2: // pop-up at the center of the screen
            left = (winW - boxW) / 2;
            top = (winH - boxH) / 2;
            dist = false;
            break;
        case 3: // no cover
            if (!tbox) {
                left = x;
                top = y;
                break;
            }
            left =
                x < rSide || (boxW >= pointerX && winW - pointerX >= boxW)
                    ? tbox.right
                    : x - boxW;
            top =
                y < bSide || (boxH >= pointerY && winH - pointerY >= boxH)
                    ? tbox.bottom
                    : y - boxH;
            placeVertically =
                lrMax < boxW ||
                (tbMax >= boxH &&
                    winW >= boxW &&
                    (tbox.width >= winW / 2 || Math.abs(pointerX - left) >= winW / 3.5));
            if (!fullspace || (placeVertically ? boxH <= tbMax : boxW <= lrMax)) {
                const targetRatio = tbox.width / tbox.height;
                if (placeVertically) {
                    left = (tbox.left + tbox.right - boxW) / 2;
                    if (targetRatio > 10) {
                        left =
                            x < rSide
                                ? Math.max(left, tbox.left)
                                : Math.min(left, tbox.right - boxW);
                    }
                } else {
                    top = (tbox.top + tbox.bottom - boxH) / 2;
                    if (targetRatio < 0.1) {
                        top =
                            y < bSide
                                ? Math.max(top, tbox.top)
                                : Math.min(top, tbox.bottom - boxH);
                    }
                }
            }
            break;
        case 4: // cursor at pop-up center
            left = x - boxW / 2;
            top = y - boxH / 2;
            dist = false;
            break;
        default: // cursor at pop-up corner
            placeVertically = null;
            left = x - (x < rSide ? Math.max(0, boxW - rSide) : boxW);
            top = y - (y < bSide ? Math.max(0, boxH - bSide) : boxH);
    }

    if (dist) {
        if (placeVertically || lrMax < boxW || winH < boxH) {
            top += y < bSide ? dist : -dist;
        } else {
            left += x < rSide ? dist : -dist;
        }
    }

    left = left < 0 ? 0 : left > winW - boxW ? winW - boxW : left;
    top = top < 0 ? 0 : top > winH - boxH ? winH - boxH : top;
    if (capHeight && !capPos) top += capHeight;
    if (rot) {
        [w, h] = [h, w];
        const shift = (boxW - boxH) / 2;
        left += shift;
        top -= shift;
    }

    return {
        left: Math.floor(left),
        top: Math.floor(top),
        width: Math.floor(w),
        height: Math.ceil(h)
    };
}

/**
 * Pure loader indicator placement math extracted from `show()`.
 */
export function computeLoaderLayout({
    x,
    y,
    winW,
    winH,
    ldrW,
    ldrH,
    placement = 0,
    minPopupDistance = 0
}: LoaderLayoutInput) {
    const rSide = winW - x;
    const bSide = winH - y;
    let left;
    let top;
    if (placement === 1) {
        left = minPopupDistance;
        top = ldrH / 2;
    } else {
        left = 13;
        top = y < bSide ? -13 : ldrH + 13;
    }
    return {
        left: Math.floor(x - (x < rSide ? -left : ldrW + left)),
        top: Math.floor(y - top)
    };
}
