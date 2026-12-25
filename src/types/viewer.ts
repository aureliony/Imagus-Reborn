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

export interface ViewerState {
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
    TRG: HTMLElement | null;
    HLP: HTMLElement | null;
    PLAYER: VideoJsPlayer | null;
    DBOX: DBoxMetrics | undefined;
    TBOX: TargetBox | null;
    anim: AnimMetrics;
    wh: LoaderMetrics;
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
    resizeMode: string;
    fzDefaultSuspended: boolean;
    pauseIsDown: number;
    videojsLoading: boolean;
    onVideojsReady: (() => void) | null;
    keymap: Keymap | null;
    cache: MediaCache;
    resolving: Array<HTMLElement | null>;
    lastTRGStyle: { cursor: string | null; outline?: string | null };
    lastEvent: Event | null;
    lastScrollTRG: HTMLElement | null;
    node: HTMLElement | null;
    nodeToReset: HTMLElement | null;
    LDR_msg: string | null;
    EXTENSION: { IFRAME?: HTMLIFrameElement; [key: string]: unknown } | undefined;
    manualQualityBtn?: { setSources(list: VideoSource[], activeUrl: string | null): void };
    palette: Record<string, string>;
    preloading?: HTMLElement[];
    resolve_delay: number;
    pileflicker: number | null;
    domParser?: DOMParser;
    mutObserver?: MutationObserver | null;
    mutObserverConf?: MutationObserverInit;
    tappedModifier?: string | null;
    freeze?: boolean;
    rgxHTTPs: RegExp;
    pageProtocol: string;
    // Viewer methods attached across factories:
    [key: string]: unknown;
}
