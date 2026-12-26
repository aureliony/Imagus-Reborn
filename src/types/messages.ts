// Shared discriminated-union RPC protocol for background <-> content/options messaging.
// Pure type definitions — erased at build time, zero runtime impact.

import type { AppConfig, ResolveParams } from "./config.ts";

export interface ResolveCommandRule {
    id: string | number;
    skip_resolve?: boolean;
    req_res?: unknown;
    loop_param?: string;
}

export interface ResolveCommandParams extends Omit<ResolveParams, "rule" | "url"> {
    rule: ResolveCommandRule;
    url?: string[] | string;
    length?: number;
    _?: string;
    base?: string;
    [key: string]: unknown;
}

export interface ResolvedContentMessage {
    cmd: "resolved";
    id: number;
    m: unknown;
    cache?: boolean;
    return_url?: boolean;
    loop?: boolean;
    noloop?: boolean;
    idx?: number | string;
    params: ResolveCommandParams;
}

export interface DownloadCommandMessage {
    cmd: "download";
    url?: string;
    priorityExt?: string;
    ext?: string;
    filename?: string;
    pageDomain?: string;
    linkDomain?: string;
    fileDomain?: string;
    alterDownload?: boolean;
    urlName?: string;
    blob?: Blob;
    tabId?: number;
    [key: string]: unknown;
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
    | { cmd: "toggle" }
    | { cmd: "get_status" }
    | { cmd: "ignore_url"; grantString?: string }
    | { cmd: "deinit_tabs" }
    | { cmd: "cfg_get"; keys: string | string[] }
    | { cmd: "cfg_del"; keys: string | string[] }
    | { cmd: "getLocaleList" }
    | { cmd: "savePrefs"; prefs?: Record<string, unknown> }
    | { cmd: "update_sieve"; local?: boolean }
    | { cmd: "loadScripts" }
    | DownloadCommandMessage
    | { cmd: "history"; url: string; manual?: boolean }
    | { cmd: "options" }
    | { cmd: "edit_site_rule" }
    | { cmd: "get_file"; file: string }
    | { cmd: "transform_to_async"; code: string }
    | FromFrameMessage
    | ToFrameMessage
    | {
          cmd: "open";
          url?: string | string[];
          active?: boolean;
          nf?: boolean;
          inWindow?: boolean;
          width?: number;
          height?: number;
          top?: number;
          left?: number;
      }
    | { cmd: "resolve"; url: string; params: ResolveCommandParams; id: number };

export type BackgroundCommand = BackgroundRequest["cmd"];

export interface BackgroundResponseMap {
    hello: HelloContentMessage;
    toggle: void;
    get_status: { cmd: "disable" | "enable"; isIframe: boolean };
    ignore_url: void;
    deinit_tabs: void;
    cfg_get: { cfg: Record<string, unknown> };
    cfg_del: void;
    getLocaleList: string;
    savePrefs: void | { error: string };
    update_sieve: { updated_sieve?: Record<string, unknown>; error?: string };
    loadScripts: void;
    download: { cmd: "download_done" | "download_failed" } | DownloadCommandMessage;
    history: void;
    options: void;
    edit_site_rule: void;
    get_file: string | null;
    transform_to_async: { code?: string; error?: string };
    from_frame: void;
    to_frame: void;
    open: void;
    resolve: ResolvedContentMessage;
}

export type ContentMessage =
    | ResolvedContentMessage
    | { cmd: "ignore_element" }
    | { cmd: "reinit" }
    | HelloContentMessage
    | { cmd: "disable"; isIframe?: boolean }
    | { cmd: "enable"; isIframe?: boolean }
    | DownloadCommandMessage
    | { cmd: "download_done" }
    | { cmd: "download_failed" }
    | { cmd: "new_frame"; frameId?: number }
    | FromFrameMessage
    | ToFrameMessage;
