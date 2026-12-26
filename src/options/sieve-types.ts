"use strict";

export interface AceEditorLike {
    getValue(): string;
    setValue(val: string, cursorPos?: number): void;
    resize(): void;
    focus(): void;
    destroy(): void;
    gotoLine(row: number, col: number): void;
    on(event: string, cb: () => void): void;
    setKeyboardHandler(handler: string): void;
    selection: { getCursor(): { row: number; column: number } };
    session: {
        setOptions(opts: Record<string, unknown>): void;
        getScreenLength(): number;
    };
    renderer: {
        lineHeight?: number;
        setScrollMargin(t: number, b: number, l: number, r: number): void;
    };
}

export interface AceStatic {
    edit(el: Element, options: Record<string, unknown>): AceEditorLike;
}

export interface SieveRuleElement extends HTMLElement {
    rule?: string;
}

export interface AcePreElement extends HTMLElement {
    env?: { editor?: AceEditorLike };
    checked?: boolean;
    value?: string;
}

export interface SaveButtonClone extends HTMLElement {
    saveStateObserver?: MutationObserver;
}
