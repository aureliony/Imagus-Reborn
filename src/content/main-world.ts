"use strict";

(() => {
    const BRIDGE_FLAG = Symbol.for("imagus.mainWorldBridge");
    const flaggedDoc = document as Document & { [BRIDGE_FLAG]?: boolean };
    if (flaggedDoc[BRIDGE_FLAG]) return;
    flaggedDoc[BRIDGE_FLAG] = true;

    const EVENT_NAME = "imagus-get-main-var";
    const REQ_ATTR = "data-imagus-var-req";
    const RES_ATTR = "data-imagus-var-res";

    function resolvePath(path: unknown): unknown {
        const win = window as unknown as Record<string, unknown>;
        if (typeof path === "string" && path in win) return win[path];

        const parts = Array.isArray(path)
            ? path
            : typeof path === "string" && path
              ? path.split(".")
              : null;
        if (!parts?.length) return undefined;

        let cur: unknown = window;
        for (const part of parts) {
            if (cur == null) return undefined;
            cur = (cur as Record<PropertyKey, unknown>)[part as PropertyKey];
        }
        return cur;
    }

    function safeStringify(value: unknown): string | undefined {
        const ancestors: unknown[] = [];
        return JSON.stringify(value, function (this: unknown, _key: string, val: unknown) {
            if (typeof val === "bigint") {
                return val.toString();
            }
            if (typeof val !== "object" || val === null) {
                return val;
            }
            while (ancestors.length > 0 && ancestors.at(-1) !== this) {
                ancestors.pop();
            }
            if (ancestors.includes(val)) {
                return undefined;
            }
            ancestors.push(val);
            return val;
        });
    }

    document.addEventListener(EVENT_NAME, () => {
        const root = document.documentElement;
        if (!root) return;

        const rawPath = root.getAttribute(REQ_ATTR);
        root.removeAttribute(REQ_ATTR);
        if (!rawPath) return;

        try {
            const value = resolvePath(JSON.parse(rawPath));
            if (value === undefined) return;
            const serialized = safeStringify(value);
            if (serialized !== undefined) {
                root.setAttribute(RES_ATTR, serialized);
            }
        } catch {
            // Ignore inaccessible getters or unserializable page objects
        }
    });
})();
