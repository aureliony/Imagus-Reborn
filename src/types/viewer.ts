// Shared content-script viewer, cache, timer, and messaging types.
// Pure type definitions — erased at build time, zero runtime impact.

import type { Keymap } from "./config.ts";

export interface DBoxMetrics {
    marginTop?: number;
    marginRight?: number;
    marginBottom?: number;
    marginLeft?: number;
    paddingTop?: number;
    paddingBottom?: number;
    topInset?: number;
    bottomInset?: number;
    marginX: number;
    marginY: number;
    paddingBorderX: number;
    paddingBorderY: number;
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
    loaderWidth: number;
    loaderHeight: number;
    cursorWidth: number;
    cursorHeight: number;
}

export interface TargetBox {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
    Left?: number;
    Right?: number;
    Top?: number;
    Bottom?: number;
}

export interface VideoSource {
    raw: string;
    url: string;
    label: string;
}

export interface NormalizedVideoSource {
    raw: string;
    label: string | null;
}

export interface LabeledMediaSource {
    src: string;
    label?: string | null;
}

export type MediaSourceEntry = string | LabeledMediaSource;

export type AlbumEntry = [MediaSourceEntry | MediaSourceEntry[], string?, string?];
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
    getAlbum(id?: string): AlbumList | undefined;
    setAlbum(id: string, list: AlbumList): void;
    hasAlbum(id?: string): boolean;
    hasLoaded(src?: string): boolean;
    isFullyLoaded(src?: string): boolean;
    markSeen(src: string): void;
    markLoaded(src: string): void;
    clear(): void;
    asLegacyStack(): Record<string, unknown>;
}

export interface MediaElement extends HTMLElement {
    src?: string;
    referrerPolicy?: string;
    naturalWidth: number;
    naturalHeight: number;
    videoSize?: MediaSizeTuple;
    loaded?: boolean;
    filename?: string;
    rotationDeg?: number;
    flip?: { h: number; v: number };
    opacity?: string;
    state?: number;
    overhead?: number;
    target?: HTMLElement | null;
    player?: VideoJsPlayer;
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
    loop(value?: boolean): boolean;
    isFullscreen(): boolean;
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
    controlBar: {
        children(): unknown[];
        addChild(
            name: string,
            opts: Record<string, unknown>,
            index: number
        ): MediaPlaybackState["manualQualityBtn"];
    };
    audioTracks(): { tracks_?: Array<{ id?: string; enabled?: boolean }> } | undefined;
    audioPosterMode(value: boolean): void;
    on(event: string, cb: (...args: Event[]) => void): void;
    controls(enabled?: boolean): boolean;
    options(opts: Record<string, unknown>): void;
    cache_: { inactivityTimeout?: number };
    _qualitySwitch?: {
        time: number;
        paused: boolean;
        rate: number;
        muted: boolean;
    } | null;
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

export interface DomRefs {
    root: HTMLElement | null;
    box: HTMLElement | null;
    popup:
        | (HTMLElement & {
              rotationDeg?: number;
              scale?: number;
              opacity?: string;
              cursor_hide?: () => void;
          })
        | null;
    loader: HTMLElement | null;
    hoverMark: (HTMLElement & { state?: number; target?: HTMLElement | null }) | null;
    cursorIndicator: HTMLElement | null;
    media: MediaElement | null;
    video: (HTMLVideoElement & { flip?: { h: number; v: number }; filename?: string }) | null;
    videojs: MediaElement | null;
    image: MediaElement | null;
    caption: (HTMLElement & { state?: number; overhead?: number }) | null;
    captionTime: HTMLElement | null;
    gallery: (HTMLElement & { _width?: number; _height?: number }) | null;
    preview: HTMLElement | null;
    postview: HTMLElement | null;
    helperLink: HTMLAnchorElement | null;
    message: HTMLElement | null;
}

export type FullZoomMode = "off" | "follow" | "pan";

export interface PopupState {
    state: number;
    fullZoomMode: FullZoomMode;
    isFullZoomDragging: boolean;
    galleryState: number;
    iFrame: boolean | undefined;
    hidePending: boolean;
    immediateReload: boolean;
    hideTime: number | null;
    x: number;
    y: number;
    x0: number;
    y0: number;
    boxMetrics: DBoxMetrics | undefined;
    targetRect:
        | (DOMRect & { Left?: number; Right?: number; Top?: number; Bottom?: number })
        | TargetBox
        | null;
    anim: AnimMetrics;
    loaderSize: LoaderMetrics;
    resizeMode: string;
    fullZoomDefaultSuspended: boolean;
    loaderMessage: string | null;
    palette: Record<string, string>;
}

export interface HoverState {
    target:
        | (HTMLElement & {
              muted?: boolean;
              volume?: number;
              duration?: number;
              currentTime?: number;
              pause?: () => void;
          })
        | null;
    node: HTMLElement | null;
    nodeToReset: HTMLElement | null;
    resolving: Array<HTMLElement | null>;
    lastTargetStyle: { cursor: string | null; outline?: string | null };
    lastEvent: Event | null;
    lastScrollTarget: HTMLElement | EventTarget | null;
    multiScrollTarget: boolean;
    lastScrollTime?: number;
    resolveDelay: number;
    preloading?: HTMLElement[];
    mutObserver?: MutationObserver | null;
    mutObserverConf?: MutationObserverInit;
    domParser?: DOMParser;
    pileFlickerTimer: number | null;
    httpsRe: RegExp;
    pageProtocol: string;
    savedTitle?: string;
    isHd?: boolean;
    hdToggleSources?: unknown;
    isSvg?: boolean;
}

export interface MediaPlaybackState {
    player: VideoJsPlayer | null;
    videojsLoading: boolean;
    onVideojsReady: (() => void) | null;
    videojsSrc?: string;
    videojsSources?: VideoSource[];
    manualQualityBtn?: {
        setSources(list: VideoSource[], activeUrl: string | null): void;
        hide?: () => void;
    };
    playerIsPaused?: boolean;
    source?: unknown;
    altM2?: unknown;
    extension: { iframe?: HTMLIFrameElement; [key: string]: unknown } | undefined;
}

export interface InputState {
    keymap: Keymap | null;
    pauseIsDown: number;
    pauseKey?: string;
    tappedModifier?: string | null;
    freeze?: boolean;
    tempFreeze?: boolean;
    freezeOnKeyUp?: boolean;
    mouseDownX: number;
    mouseDownY: number;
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
