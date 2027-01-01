// Shared configuration, grant, sieve rule, and keybinding types.
// Pure type definitions — erased at build time, zero runtime impact.

export interface GrantRule {
    op: string;
    url: string | RegExp;
}

export interface KeybindingObjectEntry {
    key: string;
    when?: string;
    noteMessage?: string;
}

export type KeybindingEntry = string | KeybindingObjectEntry;

export interface NormalizedBinding {
    key: string;
    when: string;
}

export type KeybindingOverrides = Record<string, KeybindingEntry[]>;

export interface WhenContext {
    pending?: boolean;
    popup?: boolean;
    visible?: boolean;
    fullZm?: boolean;
    album?: boolean;
    video?: boolean;
    image?: boolean;
    singleArrowSeek?: boolean;
    [flag: string]: boolean | undefined;
}

export interface KeybindingGroup {
    id: string;
    labelMessage: string;
}

export interface KeybindingAction {
    id: string;
    group: string;
    labelMessage: string;
    labelSubstitutions?: string[];
    when?: string;
    priority?: number;
    inTextInput?: boolean;
    defaults: KeybindingEntry[];
}

export interface KeybindingEntryResolved {
    action: KeybindingAction;
    binding: NormalizedBinding;
    isActive: (context: WhenContext) => boolean;
}

export interface Keymap {
    bindingsFor(actionId: string): readonly NormalizedBinding[];
    entriesFor(chord: string): readonly KeybindingEntryResolved[];
    chords(): string[];
    usesKey(keyName: string): boolean;
    resolve(
        chord: string,
        context: WhenContext,
        options?: { inTextInput?: boolean }
    ): KeybindingEntryResolved | null;
}

export interface OverlapFinding {
    chord: string;
    actionId: string;
    binding?: NormalizedBinding;
    severity: "conflict" | "overlap";
    shadowedBy: string[];
    isActivationTrigger?: boolean;
}

export type SieveResFn = (this: Record<string, unknown>, $: ResolveParams) => unknown;

export interface RawSieveRule {
    id?: number | string;
    link?: string | RegExp;
    img?: string | RegExp;
    url?: string;
    to?: string | string[];
    res?: string | number | boolean | RegExp | RegExp[];
    note?: string;
    off?: number | boolean;
    dc?: number;
    loop?: number;
    useimg?: number;
    ci?: number;
    cred?: number | boolean;
    skip_resolve?: boolean;
    req_res?: boolean | string;
    [key: string]: unknown;
}

export interface CompiledSieveRule extends Omit<RawSieveRule, "link" | "img" | "url" | "res"> {
    id: number;
    link?: RegExp | string;
    img?: RegExp | string;
    url?: string | ((...args: unknown[]) => unknown);
    res?: boolean | number | SieveResFn | RegExp | RegExp[];
}

export interface ResolveParams {
    rule: {
        id: number;
        loop_param?: string;
        skip_resolve?: boolean;
        req_res?: unknown;
        req_res_async?: boolean;
    };
    $?: string[];
    _?: string;
    url?: string | string[];
    base?: string;
    length?: number;
    [key: string | number]: unknown;
}

export interface UboFilterRule {
    hosts: string[];
    css: string;
}

export interface IframeRewriteRule {
    hostPattern: string;
    idPattern: string;
    startPattern?: string;
    defaultStart?: string;
    embedTemplate: string;
    redirectVideojs?: boolean;
}

export interface HzConfig {
    deactivate?: number;
    actTrigger?: string;
    delay?: number;
    margin?: number;
    placement?: number;
    minPopupDistance?: number;
    hiRes?: boolean;
    hiResOnFZ?: number;
    preload?: number;
    waitHide?: boolean;
    history?: boolean;
    pileCycle?: boolean;
    capWH?: boolean;
    capText?: boolean;
    capPos?: number;
    capOver?: boolean;
    capStyle?: number;
    capWrapByDef?: boolean;
    capFlashCount?: number;
    markOnHovered?: string;
    cursorHints?: boolean;
    cursorHintsOnHovered?: boolean;
    debugRules?: boolean;
    asyncRules?: boolean;
    nativeUboFilters?: boolean;
    nativeSmhRules?: boolean;
    fzDefault?: boolean;
    fzMode?: number;
    fzOnPress?: number;
    resizeMode?: string;
    resizeModeType?: string;
    lockedZoom?: number;
    galleryGridSize?: number;
    grantUrlsEnabled?: boolean;
    autoplay?: boolean;
    hideControlsDelay?: number;
    hideIdleCursor?: number;
    mediaLoop?: string;
    mediaVolume?: number;
    mediaVolOrient?: string;
    singleArrowTimeJumpInAlbum?: boolean;
    scOffInInput?: boolean;
    scaleUp?: boolean;
    fullspace?: boolean;
    zoomresized?: number;
    scrollDelay?: number;
    invertWheel?: boolean;
    delayOnIdle?: boolean;
    move?: boolean;
    customCss?: string;
    customCssOptions?: string;
    [key: string]: unknown;
}

export interface TlsConfig {
    opzoom?: boolean;
    [key: string]: unknown;
}

export interface AppConfig {
    hz: HzConfig;
    tls: TlsConfig;
    sieve: CompiledSieveRule[] | Record<string, RawSieveRule>;
    keybindings?: KeybindingOverrides;
    keys?: Readonly<Record<string, string>>;
    grants?: GrantRule[];
    grantUrls?: GrantRule[];
    app?: { name: string; version: string };
    messages?: Record<string, string>;
    _freezeTriggerEventKey?: string;
    [key: string]: unknown;
}

export interface BuildNodeSpec {
    tag: string;
    attrs?: Record<string, string | number | boolean | undefined>;
    nodes?: Array<BuildNodeSpec | string | null | undefined | false>;
    text?: string;
}

export interface KeyboardLikeEvent {
    type?: string;
    which: number;
    keyCode?: number;
    key?: string;
    code?: string;
    charCode?: number;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
    button?: number;
    repeat?: boolean;
}
