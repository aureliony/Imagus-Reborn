import assert from "node:assert/strict";
import test from "node:test";
import { createTimerRegistry } from "../src/content/timers.ts";

test("_preload picks HD URL when hiRes is true, decodes &amp;, and skips non-string entries", async () => {
    globalThis.window ??= globalThis;
    globalThis.chrome ??= { runtime: {} };
    const { setCfg } = await import("../src/common/app.ts");
    setCfg({ hz: { hiRes: true } });
    const { createPreloadMethods } = await import("../src/content/preload.ts");

    const loadedSrcs = [];
    class FakeImage {
        set src(v) {
            loadedSrcs.push(v);
        }
    }

    const viewer = {
        state: 1,
        httpPrepend: (u) => "https:" + u
    };
    const { _preload } = createPreloadMethods(
        viewer,
        {},
        {
            timers: createTimerRegistry(),
            ImageCtor: FakeImage
        }
    );

    _preload([
        { src: "https://example.com/obj.mp4", label: "720p" },
        "https://example.com/sd.jpg",
        "#//cdn.example.com/hd.jpg?a=1&amp;b=2"
    ]);
    assert.deepEqual(loadedSrcs, ["https://cdn.example.com/hd.jpg?a=1&b=2"]);
});
