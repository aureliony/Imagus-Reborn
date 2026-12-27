// Shared ambient globals and browser/extension augmentations for Imagus Reborn.
// Kept purely as type declarations so runtime sieve compatibility is unaffected.

interface Window {
    getMainWorldVar?: (path: string | Array<string | number>) => unknown;
    cfg?: import("./config.ts").AppConfig;
}

declare var cfg: import("./config.ts").AppConfig;
declare var getMainWorldVar: (path: string | Array<string | number>) => unknown;
declare const __IMAGUS_STYLES_CSS__: string | undefined;
declare const __IMAGUS_UBO_FILTERS__: readonly import("./config.ts").UboFilterRule[] | undefined;
declare const __IMAGUS_IFRAME_REWRITES__:
    | readonly import("./config.ts").IframeRewriteRule[]
    | undefined;
declare var __imagusVideojsCss: string | undefined;

interface HTMLElement {
    IMGS_?: boolean;
    IMGS_c?: boolean | string | string[];
    IMGS_c_resolved?: unknown;
    IMGS_album?: string;
    IMGS_album_idx?: number;
    IMGS_HD?: boolean;
    IMGS_HD_stack?: unknown;
    IMGS_SVG?: boolean;
    IMGS_caption?: string;
    IMGS_thumb?: string | boolean | null;
    IMGS_thumb_ok?: boolean;
    IMGS_filename?: string;
    IMGS_src?: string;
    IMGS_src_arr?: string[];
    IMGS_MEDIA?: boolean | { src?: string };
    IMGS_title?: string;
    IMGS_ext_data?: unknown;
    IMGS_fallback_zoom?: string;
    IMGS_nohistory?: boolean;
    IMGS_loop_count?: number;
    IMGS_TRG?: HTMLElement;
    curdeg?: number;
    scale?: number;
    loaded?: boolean;
    filename?: string;
    videoSize?: [number, number];
    naturalWidth?: number;
    naturalHeight?: number;
    player?: import("./viewer.ts").VideoJsPlayer;
}

declare const videojs: {
    (
        element: HTMLElement | string,
        options?: Record<string, unknown>,
        ready?: () => void
    ): import("./viewer.ts").VideoJsPlayer;
    getComponent(name: string): (new (...args: unknown[]) => unknown) | undefined;
    registerComponent(name: string, component: unknown): void;
    getPlayer(element: HTMLElement | string): import("./viewer.ts").VideoJsPlayer | undefined;
    log: { history: { disable(): void } };
};

type AceRequire = (id: string) => Record<string, unknown>;
type AceDefineFactory = (
    require: AceRequire,
    exports: Record<string, unknown>,
    module: unknown
) => void;

declare const ace: {
    edit(element: HTMLElement | string): {
        setTheme(theme: string): void;
        session: {
            setMode(mode: string | object): void;
            setValue(value: string): void;
            getValue(): string;
            on(event: string, cb: () => void): void;
        };
        setValue(value: string, cursorPos?: number): void;
        getValue(): string;
        setOptions(options: Record<string, unknown>): void;
        resize(): void;
        focus(): void;
        destroy(): void;
        on(event: string, cb: (...args: unknown[]) => void): void;
    };
    define(name: string, deps: string[], factory: AceDefineFactory): void;
    require(deps: string[]): void;
};

declare namespace chrome.runtime {
    const onUserScriptMessage: chrome.events.Event<
        (
            message: unknown,
            sender: chrome.runtime.MessageSender,
            sendResponse: (response?: unknown) => void
        ) => boolean | void
    >;
    const onUserScriptConnect: chrome.events.Event<(port: chrome.runtime.Port) => void>;
}

declare module "js-beautify" {
    export function js_beautify(source: string, options?: Record<string, unknown>): string;
}
