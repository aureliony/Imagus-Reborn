import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import * as Keybindings from "../src/common/keybindings.ts";

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// The English messages, looked up the way chrome.i18n.getMessage() does, but failing loudly for a
// missing message instead of returning "".
const englishMessages = JSON.parse(
    fs.readFileSync(new URL("../src/_locales/en/messages.json", import.meta.url), "utf8")
) as Record<string, { message: string }>;
const localize = (name: string, ...substitutions: unknown[]): string => {
    if (!Object.hasOwn(englishMessages, name)) throw new Error(`missing message ${name}`);
    return englishMessages[name].message.replace(/\$(\d)/g, (_placeholder, index: string) =>
        String(substitutions[Number(index) - 1] ?? "")
    );
};

const stateFlags = {
    pending: false,
    popup: false,
    visible: false,
    fullZm: false,
    album: false,
    video: false,
    image: false,
    singleArrowSeek: false
};
const contextOf = (flags: Partial<typeof stateFlags>) => ({ ...stateFlags, ...flags });
const visibleImage = contextOf({ popup: true, visible: true, image: true });
const visibleVideo = contextOf({ popup: true, visible: true, video: true });
const visibleImageAlbum = contextOf({ popup: true, visible: true, image: true, album: true });
const visibleVideoAlbum = contextOf({ popup: true, visible: true, video: true, album: true });

// keybindings.ts validates its registry (unique IDs, known groups, valid `when` expressions and
// defaults) as it loads, so a mistake there fails every test.

test("chords normalize to one canonical form", () => {
    const cases: Record<string, string> = {
        o: "O",
        "Shift+o": "shift+O",
        "SHIFT+CTRL+o": "ctrl+shift+O",
        "cmd+alt+ctrl+shift+K": "ctrl+shift+alt+meta+K",
        "ctrl++": "ctrl++",
        "+": "+",
        "shift+=": "shift+=",
        ArrowLeft: "Left",
        pagedown: "PgDn",
        escape: "Esc",
        m1: "M1",
        Shift: "shift",
        f12: "F12"
    };
    for (const [input, expected] of Object.entries(cases)) {
        assert.equal(Keybindings.normalizeChord(input), expected, input);
    }
    for (const invalid of ["", "  ", "ctrl+shift", "Equal(Add)", "hyper+K", "ctrl+", null, 42]) {
        assert.equal(Keybindings.normalizeChord(invalid), null, String(invalid));
    }
});

test("chords format for display", () => {
    assert.equal(Keybindings.formatChord("ctrl+shift+O", { localize }), "Ctrl+Shift+O");
    assert.equal(Keybindings.formatChord("shift", { localize }), "Shift (tap)");
    assert.equal(Keybindings.formatChord("M1", { localize }), "Middle click");
    assert.equal(
        Keybindings.formatChord("alt+meta+PgDn", { mac: true, localize }),
        "Option+Cmd+Page Down"
    );
    assert.equal(Keybindings.formatChord("ctrl++", { localize }), "Ctrl++");
});

test("when expressions compile and evaluate", () => {
    const isSeekActive = Keybindings.compileWhen("popup && video && (!album || singleArrowSeek)");
    assert.equal(isSeekActive(visibleVideo), true);
    assert.equal(isSeekActive(visibleVideoAlbum), false);
    assert.equal(isSeekActive({ ...visibleVideoAlbum, singleArrowSeek: true }), true);
    assert.equal(Keybindings.compileWhen("")(stateFlags), true);
    for (const invalid of ["popup &&", "popup && unknownFlag", "(popup", "popup video"]) {
        // the modules run in their own realm, so match the error by name rather than class
        assert.throws(
            () => Keybindings.compileWhen(invalid),
            (error: unknown) => (error as Error).name === "SyntaxError",
            invalid
        );
    }
});

test("when expressions describe themselves readably", () => {
    assert.equal(Keybindings.describeWhen("popup && video", localize), "Pop-up · Video/audio");
    assert.equal(
        Keybindings.describeWhen("!album || singleArrowSeek", localize),
        "not Album, or Single-arrow seeking"
    );
    assert.equal(Keybindings.describeWhen("", localize), "");
});

test("only the arrow-key seek defaults have their own context, each with a note", () => {
    const narrowed = Keybindings.ACTIONS.flatMap((action) =>
        Keybindings.defaultBindings(action.id)
            .filter((binding) => binding.when)
            .map((binding) => `${action.id} ${binding.key}`)
    );
    assert.deepEqual(plain(narrowed), [
        "media.forward Right",
        "media.back Left",
        "media.forwardLong shift+Right",
        "media.backLong shift+Left"
    ]);
    for (const entry of narrowed) {
        const [actionId, chord] = entry.split(" ");
        const binding = Keybindings.defaultBindings(actionId).find(
            (candidate) => candidate.key === chord
        );
        assert.ok(binding);
        assert.match(
            Keybindings.bindingNote(actionId, binding, localize),
            /^in albums, only when “Use single Right\/\u2060Left keys to seek videos in albums” is on$/
        );
    }
    // a narrowed binding that isn't a default gets a generic note; a plain one gets none
    assert.equal(
        Keybindings.bindingNote("view.rotateLeft", { key: "J", when: "album" }, localize),
        "only when: Album"
    );
    assert.equal(Keybindings.bindingNote("view.rotateLeft", { key: "E", when: "" }, localize), "");
});

test("every message the registry and the editor use exists in English", () => {
    for (const action of Keybindings.ACTIONS) {
        assert.ok(
            localize(action.labelMessage, ...(action.labelSubstitutions || []).map(String)),
            action.id
        );
    }
    for (const group of Keybindings.GROUPS) {
        assert.ok(localize(group.labelMessage), group.id);
    }
    // every key name, modifier, and context, through the functions that name them
    const keyNames = [
        "M1",
        "M3",
        "M4",
        "BS",
        "Tab",
        "Esc",
        "Space",
        "Enter",
        "Ins",
        "Del",
        "Home",
        "End",
        "PgUp",
        "PgDn",
        "Left",
        "Up",
        "Right",
        "Down"
    ];
    for (const mac of [false, true]) {
        for (const keyName of keyNames)
            Keybindings.formatChord("ctrl+shift+alt+meta+" + keyName, { mac, localize });
        for (const modifier of ["ctrl", "shift", "alt", "meta"])
            Keybindings.formatChord(modifier, { mac, localize });
    }
    Keybindings.describeWhen(
        Object.keys(Keybindings.CONTEXTS)
            .map((flag) => "!" + flag)
            .join(" || "),
        localize
    );
    // every message name the editor and the options page mention
    const sources = ["../src/options/shortcuts.ts", "../src/options/options.html"]
        .map((file) => fs.readFileSync(new URL(file, import.meta.url), "utf8"))
        .join("\n");
    const mentioned = new Set(sources.match(/\bSC_[A-Z0-9_]+\b/g));
    const missing = [...mentioned].filter((name) => !Object.hasOwn(englishMessages, name));
    assert.deepEqual(missing, []);
});

test("stock bindings have no conflicts, and only the intended overlaps", () => {
    const summarize = (singleArrowSeek: boolean) =>
        plain(Keybindings.analyzeOverlaps(Keybindings.createKeymap({}), { singleArrowSeek }))
            .map(
                (finding) =>
                    `${finding.chord}: ${finding.actionId} < ${finding.shadowedBy.join(",")} (${finding.severity})`
            )
            .sort();
    const spaceOverlaps = [
        "Space: album.next < media.playPause (overlap)",
        "shift+Space: album.previous < media.controls (overlap)"
    ];
    assert.deepEqual(summarize(false), spaceOverlaps);
    // with single-arrow seeking, the arrows seek a video in an album instead of stepping through it
    assert.deepEqual(
        summarize(true),
        [
            "Left: album.previous < media.back (overlap)",
            "Right: album.next < media.forward (overlap)",
            ...spaceOverlaps,
            "shift+Left: album.back5 < media.backLong (overlap)",
            "shift+Right: album.forward5 < media.forwardLong (overlap)"
        ].sort()
    );
});

test("a user binding that can never run is a conflict", () => {
    const keymap = Keybindings.createKeymap({ "view.rotateLeft": ["Z"] });
    const findings = Keybindings.analyzeOverlaps(keymap, { singleArrowSeek: false });
    assert.deepEqual(plain(findings.filter((finding) => finding.chord === "Z")), [
        {
            chord: "Z",
            actionId: "view.rotateLeft",
            binding: { key: "Z", when: "" },
            severity: "conflict",
            shadowedBy: ["view.fullZoom"]
        }
    ]);
});

test("resolution follows priority and context", () => {
    const keymap = Keybindings.createKeymap({});
    assert.equal(keymap.resolve("Space", visibleVideoAlbum)?.action.id, "media.playPause");
    assert.equal(keymap.resolve("Space", visibleImageAlbum)?.action.id, "album.next");
    assert.equal(keymap.resolve("Right", visibleVideoAlbum)?.action.id, "album.next");
    assert.equal(
        keymap.resolve("Right", { ...visibleVideoAlbum, singleArrowSeek: true })?.action.id,
        "media.forward"
    );
    assert.equal(keymap.resolve("Space", visibleImage), null);
    assert.equal(keymap.resolve("shift+alt+D", stateFlags)?.action.id, "general.toggleSite");
});

test("resolution matches chords exactly without falling back on Shift", () => {
    const keymap = Keybindings.createKeymap({});
    assert.equal(keymap.resolve("shift+Q", visibleImage), null);
    assert.equal(keymap.resolve("shift+O", visibleImage)?.action.id, "open.backgroundTab");
    assert.equal(keymap.resolve("shift+1", visibleVideo)?.action.id, "media.jumpTo10");
    assert.equal(keymap.resolve("shift+1", visibleImage), null);
    assert.equal(keymap.resolve("ctrl+shift+S", visibleImage), null);
    assert.equal(keymap.resolve("shift+Space", visibleVideo)?.action.id, "media.controls");
    assert.equal(keymap.resolve("shift+Esc", visibleImage), null);
});

test("only text-input-safe actions run while typing", () => {
    const keymap = Keybindings.createKeymap({});
    const pending = contextOf({ pending: true });
    assert.equal(keymap.resolve("Esc", pending, { inTextInput: true })?.action.id, "popup.reset");
    assert.equal(
        keymap.resolve("Esc", visibleImage, { inTextInput: true })?.action.id,
        "popup.reset"
    );
});

test("overrides keep only actions that differ from the defaults, in any order", () => {
    const overrides = Keybindings.overridesFromBindings({
        "view.rotateLeft": ["E"],
        "view.rotateRight": ["shift+R", "J"],
        "media.playPause": ["ctrl+Space", "Space"],
        "future.action": ["X"]
    });
    assert.deepEqual(plain(overrides), {
        "view.rotateRight": ["shift+R", "J"],
        "future.action": ["X"]
    });

    const stored = { "view.rotateRight": ["shift+R", "J"], "future.action": ["X"] };
    assert.equal(
        Keybindings.overridesEqual(stored, {
            "future.action": ["X"],
            "view.rotateRight": ["J", "shift+R"]
        }),
        true
    );
    assert.equal(
        Keybindings.overridesEqual(stored, {
            "view.rotateRight": ["shift+R"],
            "future.action": ["X"]
        }),
        false
    );
    assert.equal(
        Keybindings.overridesEqual(stored, { "view.rotateRight": ["shift+R", "J"] }),
        false
    );
});

test("stored overrides are sanitized", () => {
    const sanitized = Keybindings.sanitizeOverrides({
        "view.rotateLeft": [
            "j",
            "J",
            "Equal(Add)",
            { key: "k", when: "album" },
            { key: "L", when: "bogus" }
        ],
        "view.rotateRight": "not a list"
    });
    assert.deepEqual(plain(sanitized), { "view.rotateLeft": ["J", { key: "K", when: "album" }] });
    assert.deepEqual(plain(Keybindings.sanitizeOverrides(null)), {});
});
