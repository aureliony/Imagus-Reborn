import assert from "node:assert/strict";
import test from "node:test";
import { createExtensionUi } from "../../src/content/extension/extension-ui.ts";
import { TEST_DOMAINS } from "../helpers/domains.ts";

class FakeElement {
    tagName: string;
    id = "";
    className = "";
    textContent = "";
    src = "";
    parentNode: FakeElement | null = null;
    children: FakeElement[] = [];
    attributes = new Map<string, string>();
    style = {
        display: "",
        setProperty() {}
    };
    classList = {
        contains: () => false,
        remove() {},
        toggle: () => false
    };

    constructor(tagName: string) {
        this.tagName = tagName.toLowerCase();
    }

    appendChild(child: FakeElement) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    setAttribute(name: string, value: string) {
        this.attributes.set(name.toLowerCase(), value);
    }

    getAttribute(name: string) {
        return this.attributes.get(name.toLowerCase()) ?? null;
    }

    hasAttribute(name: string) {
        return this.attributes.has(name.toLowerCase());
    }

    addEventListener() {}

    remove() {
        this.parentNode = null;
    }
}

test("iframe extension uses Permissions Policy allow without redundant allowfullscreen", () => {
    const popup = new FakeElement("div");
    const shadowRoot = new FakeElement("shadow");
    const doc = {
        createElement: (tag: string) => new FakeElement(tag)
    };
    const slices = {
        dom: {
            popup,
            root: { shadowRoot }
        },
        media: {
            extension: undefined as { iframe?: FakeElement } | undefined
        }
    };

    const ui = createExtensionUi(slices as never, {} as Window, doc as never);
    ui.render({ tags: [], caption: "", iframeUrl: TEST_DOMAINS.EMBED_DOC_URL });

    const iframe = slices.media.extension?.iframe;
    assert.ok(iframe, "expected iframe element to be created");
    assert.equal(iframe.src, TEST_DOMAINS.EMBED_DOC_URL);
    assert.equal(iframe.getAttribute("allow"), "autoplay; fullscreen");
    assert.equal(iframe.hasAttribute("allowfullscreen"), false);
    assert.equal(iframe.getAttribute("referrerpolicy"), "no-referrer");
});
