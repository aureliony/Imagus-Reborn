// Shared content-script viewer, cache, timer, and messaging types.
// Pure type definitions — erased at build time, zero runtime impact.

import type { Keymap, ResolveParams } from "./config.ts";

export interface DBoxMetrics {
    mt?: number;
    mr?: number;
    mb?: number;
    ml?: number;
    tp?: number;
    bp?: number;
    tbm?: number;
    bbm?: number;
    wm: number;
    hm: number;
    wpb: number;
    hpb: number;
    [key: string]: number | undefined;
}

export interface AnimMetrics {
    maxDelay: number;
    css?: string;
    left?: number;
    top?: number;
    width?: number;
    height?: number;
    opacity?: number;
    [key: string]: number | string | undefined;
}

export interface LoaderMetrics {
    ldrW: number;
    ldrH: number;
    curW: number;
    curH: number;
}

export interface TargetBox {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
}

export interface VideoSource {
    raw: string;
    url: string;
    label: string;
}

export interface VideoSourceObject {
    src?: string;
    url?: string;
    videoUrl?: string;
    label?: string | number | null;
    quality?: string | number | null;
}

export type VideoSourceInput = string | VideoSourceObject;

export type AlbumEntry = [string | string[], string?, string?];
export type AlbumList = [number, ...AlbumEntry[]];

export type MediaSizeTuple = [number, number];

export interface TimerRegistry {
    setTimeout(
        name: string,
        fn: (...args: unknown[]) => void,
        delay?: number,
        ...args: unknown[]
    ): number;
    setInterval(
        name: string,
        fn: (...args: unknown[]) => void,
        delay?: number,
        ...args: unknown[]
    ): number;
    requestFrame(name: string, fn: () => void, raf?: (cb: FrameRequestCallback) => number): number;
    clear(name: string): void;
    clearAll(): void;
    has(name: string): boolean;
}

export interface MediaCache {
    albums: Map<string, AlbumList>;
    svgSizes: Map<string, MediaSizeTuple>;
    loaded: Map<string, boolean | 1>;
    getAlbum(id?: string): AlbumList | undefined;
    setAlbum(id: string, list: AlbumList): void;
    hasAlbum(id?: string): boolean;
    getSvgSize(src?: string): MediaSizeTuple | undefined;
    setSvgSize(src: string, size: MediaSizeTuple): void;
    hasLoaded(src?: string): boolean;
    isFullyLoaded(src?: string): boolean;
    markSeen(src: string): void;
    markLoaded(src: string): void;
    clear(): void;
    asLegacyStack(): Record<string, unknown>;
}

export interface MediaElement extends HTMLElement {
    src?: string;
    naturalWidth: number;
    naturalHeight: number;
    videoSize?: MediaSizeTuple;
    loaded?: boolean;
    filename?: string;
    curdeg?: number;
    scale?: number;
    state?: number;
    overhead?: number;
    TRG?: HTMLElement | null;
    IMGS_src?: string;
    _width?: number;
    _height?: number;
    cursor_hide?: () => void;
}

export interface VideoJsPlayer {
    src(source?: string | { src: string; type?: string }): unknown;
    poster(url?: string): void;
    play(): Promise<void> | void;
    pause(): void;
    paused(): boolean;
    volume(v?: number): number;
    muted(m?: boolean): boolean;
    playbackRate(r?: number): number;
    currentTime(t?: number): number;
    duration(): number;
    userActive(active?: boolean): void;
    videoWidth(): number;
    videoHeight(): number;
    width(w?: number): number;
    height(h?: number): number;
    qualityLevels(): VideoJsQualityLevels;
    maxQualitySelector(options: Record<string, unknown>): VideoJsQualitySelector;
    on(event: string, cb: (...args: unknown[]) => void): void;
    controls(enabled?: boolean): boolean;
    options(opts: Record<string, unknown>): void;
    _qualitySwitch?: unknown;
    _manualSources?: VideoSource[];
    _remain?: number;
    _isAudio?: boolean;
    tech_?: { src(): string };
}

export interface VideoJsQualityLevel {
    height?: number;
    width?: number;
    enabled: boolean;
}

export interface VideoJsQualityLevels {
    length: number;
    selectedIndex: number;
    [index: number]: VideoJsQualityLevel;
    on(event: string, cb: () => void): void;
}

export interface VideoJsQualitySelector {
    selectedIndex: number;
    selectedIndexPrevious?: number;
    options: { disableAuto?: boolean; [key: string]: unknown };
    changeLevel(index: number): void;
}

export interface ResolvedMessage {
    cmd: "resolved";
    id: number;
    m: unknown;
    cache?: boolean;
    return_url?: boolean;
    loop?: boolean;
    noloop?: boolean;
    idx?: number;
    params: ResolveParams;
}

export interface DomRefs {
    ROOT: HTMLElement | null;
    BOX: HTMLElement | null;
    DIV: MediaElement | null;
    LDR: HTMLElement | null;
    HVR: MediaElement | null;
    CUR: HTMLElement | null;
    CNT: MediaElement | null;
    VID: MediaElement | null;
    VIDEOJS: MediaElement | null;
    IMG: MediaElement | null;
    CAP: MediaElement | null;
    CAP_TIME: HTMLElement | null;
    GLR: MediaElement | null;
    TBAR: HTMLElement | null;
    PREVIEW: HTMLElement | null;
    POSTVIEW: HTMLElement | null;
    HLP: HTMLAnchorElement | null;
    MSG: HTMLElement | null;
}

export interface PopupState {
    state: number;
    fullZm: number | boolean;
    galleryState: number;
    iFrame: boolean | undefined;
    fireHide: boolean;
    hideTime: number | null;
    x: number;
    y: number;
    x0: number;
    y0: number;
    DBOX: DBoxMetrics | undefined;
    TBOX:
        | (DOMRect & { Left?: number; Right?: number; Top?: number; Bottom?: number })
        | TargetBox
        | null;
    anim: AnimMetrics;
    wh: LoaderMetrics;
    resizeMode: string;
    fzDefaultSuspended: boolean;
    LDR_msg: string | null;
    palette: Record<string, string>;
}

export interface HoverState {
    TRG: HTMLElement | null;
    node: HTMLElement | null;
    nodeToReset: HTMLElement | null;
    resolving: Array<HTMLElement | null>;
    lastTRGStyle: { cursor: string | null; outline?: string | null };
    lastEvent: Event | null;
    lastScrollTRG: HTMLElement | null;
    lastScrollTime?: number;
    resolve_delay: number;
    preloading?: HTMLElement[];
    mutObserver?: MutationObserver | null;
    mutObserverConf?: MutationObserverInit;
    domParser?: DOMParser;
    pileflicker: number | null;
    rgxHTTPs: RegExp;
    pageProtocol: string;
}

export interface MediaPlaybackState {
    PLAYER: VideoJsPlayer | null;
    videojsLoading: boolean;
    onVideojsReady: (() => void) | null;
    manualQualityBtn?: { setSources(list: VideoSource[], activeUrl: string | null): void };
    playerIsPaused?: boolean;
    SRC?: unknown;
    EXTENSION: { IFRAME?: HTMLIFrameElement; [key: string]: unknown } | undefined;
}

export interface InputState {
    keymap: Keymap | null;
    pauseIsDown: number;
    pauseKey?: string;
    tappedModifier?: string | null;
    freeze?: boolean;
    keyup_freeze_on?: boolean;
    md_x: number;
    md_y: number;
    contextEvent: MouseEvent | null;
    capturedMoveEvent?: MouseEvent | null;
}

export interface ViewerSlices {
    dom: DomRefs;
    popup: PopupState;
    hover: HoverState;
    media: MediaPlaybackState;
    input: InputState;
}

// Transitional flat shape for Phase 1; removed in Phase 2 once all factories accept slices.
export interface ViewerState
    extends DomRefs, PopupState, HoverState, MediaPlaybackState, InputState {
    cache: MediaCache;
}
