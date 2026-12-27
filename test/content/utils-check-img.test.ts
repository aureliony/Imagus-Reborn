import assert from "node:assert/strict";
import test from "node:test";
import { checkIMG, pdsp } from "../../src/content/runtime/utils.ts";
import { testGlobals } from "../helpers/globals.ts";

test("checkIMG() encodes Unicode SVG nodes without throwing", () => {
    const prevSerializer = testGlobals.XMLSerializer;
    testGlobals.XMLSerializer = class {
        serializeToString() {
            return '<svg xmlns="http://www.w3.org/2000/svg"><text>日本語 🎨</text></svg>';
        }
    };
    try {
        const result = checkIMG({ nodeName: "svg" } as never, {} as never);
        assert.match(result ?? "", /^data:image\/svg\+xml;/);
    } finally {
        testGlobals.XMLSerializer = prevSerializer;
    }
});

test("checkIMG() returns null for AREA when matching usemap img is missing", () => {
    const doc = { querySelector: () => null };
    assert.equal(
        checkIMG({ nodeName: "AREA", parentNode: { name: "missing-map" } } as never, doc as never),
        null
    );
});

test("pdsp() calls preventDefault even when stopImmediatePropagation is missing", () => {
    let prevented = false;
    const e = {
        preventDefault: () => {
            prevented = true;
        },
        stopPropagation: () => {}
    };
    assert.doesNotThrow(() => pdsp(e as never));
    assert.equal(prevented, true);
});
