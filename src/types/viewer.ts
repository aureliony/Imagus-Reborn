// Shared content-script viewer, cache, timer, and messaging types.
// Pure type definitions — erased at build time, zero runtime impact.

import type { Keymap } from "./config.ts";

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
    naturalWidth: number;
    naturalHeight: number;
    videoSize?: MediaSizeTuple;
    loaded?: boolean;
    filename?: string;
    curdeg?: number;
    scale?: number;
    opacity?: string;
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

export interface DomRefs {
    ROOT: HTMLElement | null;
    BOX: HTMLElement | null;
    DIV:
        | (HTMLElement & {
              curdeg?: number;
              scale?: number;
              opacity?: string;
              cursor_hide?: () => void;
          })
        | null;
    LDR: HTMLElement | null;
    HVR: (HTMLElement & { state?: number; TRG?: HTMLElement | null }) | null;
    CUR: HTMLElement | null;
    CNT: MediaElement | null;
    VID: HTMLVideoElement | null;
    VIDEOJS: MediaElement | null;
    IMG: MediaElement | null;
    CAP: (HTMLElement & { state?: number; overhead?: number }) | null;
    CAP_TIME: HTMLElement | null;
    GLR: (HTMLElement & { _width?: number; _height?: number }) | null;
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
    fireHide: boolean | number;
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
    TRG:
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
    lastTRGStyle: { cursor: string | null; outline?: string | null };
    lastEvent: Event | null;
    lastScrollTRG: HTMLElement | EventTarget | boolean | null;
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
    manualQualityBtn?: {
        setSources(list: VideoSource[], activeUrl: string | null): void;
        hide?: () => void;
    };
    playerIsPaused?: boolean;
    SRC?: unknown;
    EXTENSION: { IFRAME?: HTMLIFrameElement; [key: string]: unknown } | undefined;
}

export interface InputState {
    keymap: Keymap | null;
    pauseIsDown: number;
    pauseKey?: string;
    tappedModifier?: string | null;
    freeze?: boolean | number;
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
