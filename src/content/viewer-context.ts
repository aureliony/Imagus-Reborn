import type { ParsedExtensionCaption } from "./extension/extension-tags.ts";
import type { ListenerScope } from "./runtime/listener-scope.ts";
import type { ResolverTarget } from "./resolver/resolver-dom.ts";
import type { KeyboardLikeEvent } from "../types/config.ts";
import type { MediaCache, TimerRegistry, VideoSource } from "../types/viewer.ts";

export type ShortcutActionEvent = KeyboardLikeEvent & {
    target?: EventTarget | null;
    defaultPrevented?: boolean;
    timeStamp?: number;
    preventDefault?(): void;
    stopImmediatePropagation?(): void;
};

export interface ViewerScopes {
    move: ListenerScope;
    wheel: ListenerScope;
    fullzoom: ListenerScope;
    drag: ListenerScope;
    pause: ListenerScope;
}

export interface ViewerMediaActions {
    flip(ori?: boolean): void;
    rotate(deg?: number | boolean): void;
    copyImg(): void;
    copyUrls(e?: Event | null): void;
    seekMediaBy(seconds: number, e?: Event): void;
    changeMediaVolume(delta: number): void;
    changeMediaSpeed(delta: number): void;
    stepMediaFrame(direction: number): void;
}

export interface ViewerModules {
    domShell: {
        create(): void;
        injectCss(text?: string, inHead?: boolean): void;
        injectJs(file: string): Promise<void>;
        transitionOnce(): void;
        showMsg(msg: string): void;
    };
    events: {
        methods: {
            onMouseOver(e: unknown): void;
            onMouseMove(e?: unknown, incrementalZoom?: boolean): void;
            mover(e: unknown): void;
            load(src?: unknown): void;
            isVideo(): boolean;
            isFullscreenVideo(): boolean;
            shouldScroll(e?: Event | null, target?: Element | null): 0 | 1 | 2;
            onPageScroll(e?: Event): void;
            onWinResize(): void;
            onWheel(e: WheelEvent): void;
            onMouseLeave(e?: MouseEvent): void;
            onVisibilityChange(e: Event): void;
            onBlur(): void;
        };
        releaseFreeze(e?: MouseEvent | Event): void;
        onMouseDown(e: MouseEvent & { fromIframe?: boolean }): void;
        onContextMenu(e: MouseEvent & { fromIframe?: boolean }): void;
        viewportDimensions(): void;
        resetWheelState(): void;
        getMdownstart(): number | boolean | null | undefined;
        setMdownstart(v: number | boolean | null): void;
        getWinSize(): [number, number];
    };
    mediaLoader: {
        set(src: unknown): void;
        hide(e?: { relatedTarget?: EventTarget | null } | boolean): void;
        reset(e?: boolean, keepAlbum?: Node | null, toFrame?: boolean): void;
        stopMedia(clearImage?: boolean): void;
        isActiveVideo(): boolean;
        content_onready(): void;
        content_onload(this: HTMLImageElement, e: Event): void;
        content_onerror(target: unknown, e: Event): void;
        isEnlargeable(img: unknown, src?: unknown, isContainer?: boolean): boolean;
    };
    caption: {
        createCAP(): void;
        prepareCaption(
            trg: HTMLElement,
            caption?: unknown,
            parsedExt?: ParsedExtensionCaption | null
        ): void;
        updateCaption(event?: Event | null, width?: number, height?: number): void;
        hideCaption(opts?: { resetBadge?: boolean; resetTime?: boolean }): void;
        getCapHeight(): number;
        cycleCaptionState(): boolean;
        toggleCaptionWrap(): void;
    };
    fullzoom: {
        fzEnable(
            e?: MouseEvent | KeyboardEvent | { shiftKey?: boolean } | null,
            mode?: string | null,
            noAnimation?: boolean
        ): void;
        fzDisable(): void;
        fzDragEnd(): void;
        resize(mode?: string | number | boolean | null, xy?: Array<number | boolean | null>): void;
        setResizeMode(mode: string, e?: Event | null): void;
        toggleFullscreen(): void;
    };
    gallery: {
        album(idx: string | number | boolean, manual?: boolean): void;
        gallery(state?: number): void;
        galleryClick(e: Event): void;
        switchToHiResInFZ(): boolean;
        hiResToggle(e?: { shiftKey?: boolean }): void;
    };
    video: {
        openVideojs(src: string, sources?: VideoSource[]): Promise<void> | void;
        setPlayerNaturalSize(w?: number, h?: number): void;
        popupRotation(): number;
    };
    cursor: {
        setCursor(cursor?: string): void;
        setCursorHint(show?: unknown, target?: Element | null, hint?: string): void;
        HD_cursor(reset?: boolean): void;
    };
    hoverMark: {
        showHVR(visible?: boolean, target?: Node | null): void;
    };
    preload: {
        _preload(src: unknown): void;
        preload(): void;
    };
    resolver: {
        find(
            trg: ResolverTarget,
            x?: number,
            y?: number,
            srcOnly?: boolean,
            loopDepth?: number
        ): unknown;
        resolve(url: string, rule: unknown, trg: ResolverTarget, nowait?: boolean): unknown;
        resetNode(node: HTMLElement | null | undefined, keepAlbum?: boolean): void;
        resetAllNodes(): void;
        attrObserver(target: HTMLElement, isStyle?: boolean, oldValue?: string | null): void;
        httpPrepend(url: string): string;
    };
    shortcuts: {
        key_action(e: KeyboardEvent | MouseEvent): void;
        keyup_freeze(e?: unknown): void;
        keyup_pause(e: unknown): void;
        keyup_modifierTap(e: unknown): void;
        runShortcutAction(action: string, e?: unknown): unknown;
        abortTransientListeners(): void;
        loadKeymap(): void;
    };
    extensionUi: {
        render(ext: ParsedExtensionCaption | null | undefined): void;
        reset(): void;
        positionSidebar(): void;
    };
}

export interface ViewerContext {
    cache: MediaCache;
    timers: TimerRegistry;
    scopes: ViewerScopes;
    actions: ViewerMediaActions;
    shortcutActions: Record<string, (e: ShortcutActionEvent) => boolean | void>;
    modules: ViewerModules;
    translate(msg: string): string;
    isDisabled(): boolean;
    enableUntilPageReload(): boolean;
    isUrlIgnored(url: unknown): boolean;
    isPopupNode(node: EventTarget | null | undefined): boolean;
    getElementFromPoint(x: number, y: number): Element | null;
    getElementsFromPoint(x: number, y: number, importantFirst?: boolean): Element[];
    checkIMG(el: Element): unknown;
    show(msg?: string | boolean | null): void;
    setState(state: number, force?: boolean): void;
    abortPopupListeners(): void;
    onMessage(msg: unknown): unknown;
    hostFind(trg: unknown, x?: number, y?: number, srcOnly?: boolean): unknown;
    hostSet(src: unknown): unknown;
    hostPreload(src: unknown): unknown;
    withRuleTarget<T>(target: HTMLElement | null, fn: () => T): T;
}
