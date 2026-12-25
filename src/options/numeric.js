"use strict";

export function parseNumericField(fld) {
    let num = parseFloat(fld.value);
    if (!Number.isFinite(num)) num = parseFloat(fld.defaultValue);
    if (!Number.isFinite(num)) num = 0;
    const min = parseFloat(fld.min);
    const max = parseFloat(fld.max);
    if (Number.isFinite(min)) num = Math.max(min, num);
    if (Number.isFinite(max)) num = Math.min(max, num);
    return num;
}
