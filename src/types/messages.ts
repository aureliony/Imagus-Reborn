// Shared discriminated-union RPC protocol for background <-> content/options messaging.
// Pure type definitions — erased at build time, zero runtime impact.

import type { AppConfig, ResolveParams } from "./config.ts";

export interface ResolvedContentMessage {
    cmd: "resolved";
    id: number;
    m: unknown;
    cache?: boolean;
    return_url?: boolean;
    loop?: boolean;
    noloop?: boolean;
    idx?: number | string;
    params: ResolveParams;
}

export interface HelloContentMessage {
    cmd: "hello";
    isIframe: boolean;
    disabled: boolean;
    prefs: AppConfig;
}

export interface FromFrameMessage {
    cmd: "from_frame";
    frameId?: number;
    msg?: string | boolean;
    message?: string;
    src?: unknown;
    thumb?: unknown;
    album?: unknown;
    caption?: string;
    hide?: boolean;
    reset?: boolean;
    event?: Record<string, unknown>;
    x?: number;
    y?: number;
    x0?: number;
    y0?: number;
    tbox?: unknown;
    [key: string]: unknown;
}

export interface ToFrameMessage {
    cmd: "to_frame";
    frameId?: number;
    reset?: boolean;
    state?: number;
    fullZm?: boolean | number;
}

export type BackgroundRequest =
    | { cmd: "hello" }
    | { cmd: "get_status" }
    | { cmd: "deinit_tabs" }
    | { cmd: "cfg_get"; keys: string | string[] }
    | { cmd: "cfg_del"; keys: string | string[] }
    | { cmd: "getLocaleList" }
    | { cmd: "savePrefs"; prefs?: Record<string, unknown> }
    | { cmd: "update_sieve" }
    | { cmd: "loadScripts" }
    | { cmd: "history"; url: string }
    | { cmd: "get_file"; file: string }
    | { cmd: "transform_to_async"; code: string }
    | FromFrameMessage
    | ToFrameMessage
    | { cmd: "resolve"; url: string; params: ResolveParams; id: number };

export type BackgroundCommand = BackgroundRequest["cmd"];

export interface BackgroundReplyMap {
    hello: HelloContentMessage;
    get_status: { cmd: "disable" | "enable"; isIframe: boolean };
    cfg_get: { cfg: Record<string, unknown> };
    getLocaleList: string;
    savePrefs: void | { error: string };
    update_sieve: { updated_sieve?: Record<string, unknown>; error?: string };
    get_file: string | null;
    transform_to_async: { code?: string; error?: string };
    resolve: ResolvedContentMessage;
}

export type ReplyOf<K extends BackgroundCommand> = K extends keyof BackgroundReplyMap
    ? BackgroundReplyMap[K]
    : void;

export type TabPushMessage =
    | { cmd: "reinit" }
    | { cmd: "disable"; isIframe?: boolean }
    | { cmd: "enable"; isIframe?: boolean }
    | { cmd: "new_frame"; frameId?: number }
    | HelloContentMessage
    | FromFrameMessage
    | ToFrameMessage;

export type ContentMessage = TabPushMessage | ResolvedContentMessage;
