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

export interface SieveRule {
    link?: string;
    url?: string;
    res?: string;
    img?: string;
    to?: string;
    note?: string;
    useimg?: number;
    dc?: number;
    loop?: number;
    ci?: number;
    off?: number;
    [key: string]: unknown;
}

export interface SieveRuleElement extends HTMLElement {
    rule?: string;
}

export interface AcePreElement extends HTMLElement {
    env?: { editor?: AceEditorLike };
    checked?: boolean;
    value?: string;
}

export interface SearchFieldElement extends HTMLInputElement {
    timer?: ReturnType<typeof setTimeout>;
}

export interface SaveButtonClone extends HTMLElement {
    saveStateObserver?: MutationObserver;
}

export interface SieveUIType {
    loaded: boolean;
    lastClicked: number | null;
    lastXY: number[];
    cntr: number;
    sieve: Record<string, SieveRule>;
    regexTestStrings: Record<string, string>;
    search_f: SearchFieldElement;
    info_container: HTMLElement;
    init(): void;
    load(
        local_sieve?: Record<string, SieveRule>,
        options?: { clear?: boolean; overwrite?: boolean }
    ): void;
    prepareRules(ignore_dupes?: boolean): Record<string, SieveRule> | null;
    countRules(msg?: string): void;
    genData(container: SieveRuleElement, data?: SieveRule): void;
    genEntry(name?: string, data?: SieveRule, open?: boolean): SieveRuleElement;
    clearRuleDirty(ruleNode: SieveRuleElement | null | undefined): void;
    syncRuleDirty(ruleNode: SieveRuleElement | null | undefined): void;
    add(): void;
    select(type: "add" | "remove", i?: number, until?: number): void;
    click(e: MouseEvent): void;
    toggleFullscreen(ruleNode: SieveRuleElement | null, expanded?: boolean): void;
    fitFullscreenEditors(ruleNode: SieveRuleElement | null): void;
    setupResizeHandle(pre: AcePreElement, editor: AceEditorLike): void;
    setupRegexTest(pre: AcePreElement, editor: AceEditorLike): void;
    openRegexTest(pre: AcePreElement, editor: AceEditorLike): void;
    fitEditor(pre: AcePreElement, editor: AceEditorLike, maximum?: number): void;
    move(e: MouseEvent): void;
    export(
        e?: Event | Record<string, unknown>,
        rules?: ArrayLike<SieveRuleElement> | null,
        copy?: boolean
    ): void;
    disable(rules?: ArrayLike<SieveRuleElement>): void;
    remove(rules?: ArrayLike<SieveRuleElement>): void;
    rightClick(e: MouseEvent): void;
    renameRule(ruleNode: SieveRuleElement): void;
    formatEditor(pre: AcePreElement | null): void;
    flashAction(ruleNode: Element | null | undefined, action: string): void;
    openSiteRule(domain: string, expand?: boolean): void;
    updateFilterUrl(filter: string): void;
    search(): void;
    update(local?: boolean): Promise<void>;
    checkUpdate(): Promise<void>;
}
