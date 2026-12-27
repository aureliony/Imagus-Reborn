import { createMediaCache } from "../../src/content/runtime/cache.ts";
import { createListenerScope } from "../../src/content/runtime/listener-scope.ts";
import { createTimerRegistry } from "../../src/content/runtime/timers.ts";
import type { ViewerContext, ViewerModules } from "../../src/content/viewer-context.ts";

const noop = () => {};

type DeepPartial<T> = {
    [K in keyof T]?: T[K] extends (...args: never[]) => unknown
        ? T[K]
        : T[K] extends object
          ? DeepPartial<T[K]>
          : T[K];
};

function mergeModule<T extends object>(base: T, overrides?: DeepPartial<T>): T {
    return overrides ? { ...base, ...(overrides as Partial<T>) } : base;
}

export function createTestViewerContext(overrides: DeepPartial<ViewerContext> = {}): ViewerContext {
    const baseModules: ViewerModules = {
        domShell: {
            create: noop,
            injectCss: noop,
            injectJs: async () => {},
            transitionOnce: noop,
            showMsg: noop
        },
        events: {
            methods: {
                onMouseOver: noop,
                onMouseMove: noop,
                mover: noop,
                load: noop,
                isVideo: () => false,
                isFullscreenVideo: () => false,
                shouldScroll: () => 0,
                onPageScroll: noop,
                onWinResize: noop,
                onWheel: noop,
                onMouseLeave: noop,
                onVisibilityChange: noop,
                onBlur: noop
            },
            releaseFreeze: noop,
            onMouseDown: noop,
            onContextMenu: noop,
            viewportDimensions: noop,
            resetWheelState: noop,
            getMdownstart: () => null,
            setMdownstart: noop,
            getWinSize: () => [1920, 1080]
        },
        mediaLoader: {
            set: noop,
            hide: noop,
            reset: noop,
            stopMedia: noop,
            isActiveVideo: () => false,
            content_onready: noop,
            content_onload: noop,
            content_onerror: noop,
            isEnlargeable: () => false
        },
        caption: {
            createCAP: noop,
            prepareCaption: noop,
            updateCaption: noop,
            hideCaption: noop,
            getCapHeight: () => 0,
            cycleCaptionState: () => false,
            toggleCaptionWrap: noop
        },
        fullzoom: {
            fzEnable: noop,
            fzDisable: noop,
            fzDragEnd: noop,
            resize: noop,
            setResizeMode: noop,
            toggleFullscreen: noop
        },
        gallery: {
            album: noop,
            gallery: noop,
            galleryClick: noop,
            switchToHiResInFZ: () => false,
            hiResToggle: noop
        },
        video: {
            openVideojs: noop,
            setPlayerNaturalSize: noop,
            popupRotation: () => 0
        },
        cursor: {
            setCursor: noop,
            setCursorHint: noop,
            HD_cursor: noop
        },
        hoverMark: {
            showHVR: noop
        },
        preload: {
            _preload: noop,
            preload: noop
        },
        resolver: {
            find: () => false,
            resolve: () => null,
            resetNode: noop,
            resetAllNodes: noop,
            attrObserver: noop,
            httpPrepend: (u: string) => u
        },
        shortcuts: {
            key_action: noop,
            keyup_freeze: noop,
            keyup_pause: noop,
            keyup_modifierTap: noop,
            runShortcutAction: noop,
            abortTransientListeners: noop,
            loadKeymap: noop
        },
        extensionUi: {
            render: noop,
            reset: noop,
            positionSidebar: noop
        }
    };

    const m = overrides.modules;
    const modules: ViewerModules = {
        domShell: mergeModule(baseModules.domShell, m?.domShell),
        events: {
            ...mergeModule(baseModules.events, m?.events),
            methods: mergeModule(baseModules.events.methods, m?.events?.methods)
        },
        mediaLoader: mergeModule(baseModules.mediaLoader, m?.mediaLoader),
        caption: mergeModule(baseModules.caption, m?.caption),
        fullzoom: mergeModule(baseModules.fullzoom, m?.fullzoom),
        gallery: mergeModule(baseModules.gallery, m?.gallery),
        video: mergeModule(baseModules.video, m?.video),
        cursor: mergeModule(baseModules.cursor, m?.cursor),
        hoverMark: mergeModule(baseModules.hoverMark, m?.hoverMark),
        preload: mergeModule(baseModules.preload, m?.preload),
        resolver: mergeModule(baseModules.resolver, m?.resolver),
        shortcuts: mergeModule(baseModules.shortcuts, m?.shortcuts),
        extensionUi: mergeModule(baseModules.extensionUi, m?.extensionUi)
    };

    const baseActions = {
        flip: noop,
        rotate: noop,
        copyImg: noop,
        copyUrls: noop,
        seekMediaBy: noop,
        changeMediaVolume: noop,
        changeMediaSpeed: noop,
        stepMediaFrame: noop
    };

    const baseScopes = {
        move: createListenerScope(),
        wheel: createListenerScope(),
        fullzoom: createListenerScope(),
        drag: createListenerScope(),
        pause: createListenerScope()
    };

    return {
        cache: (overrides.cache as ViewerContext["cache"]) ?? createMediaCache(),
        timers: (overrides.timers as ViewerContext["timers"]) ?? createTimerRegistry(),
        scopes: mergeModule(baseScopes, overrides.scopes),
        actions: mergeModule(baseActions, overrides.actions),
        shortcutActions: (overrides.shortcutActions as ViewerContext["shortcutActions"]) ?? {},
        modules,
        translate: overrides.translate ?? ((s: string) => s),
        isDisabled: overrides.isDisabled ?? (() => false),
        enableUntilPageReload: overrides.enableUntilPageReload ?? (() => false),
        isUrlIgnored: overrides.isUrlIgnored ?? (() => false),
        isPopupNode: overrides.isPopupNode ?? (() => false),
        getElementFromPoint: overrides.getElementFromPoint ?? (() => null),
        getElementsFromPoint: overrides.getElementsFromPoint ?? (() => []),
        checkIMG: overrides.checkIMG ?? (() => null),
        show: overrides.show ?? noop,
        setState: overrides.setState ?? noop,
        abortPopupListeners: overrides.abortPopupListeners ?? noop,
        onMessage: overrides.onMessage ?? noop,
        hostFind: overrides.hostFind ?? (() => false),
        hostSet: overrides.hostSet ?? noop,
        hostPreload: overrides.hostPreload ?? noop,
        withRuleTarget: overrides.withRuleTarget ?? ((_target, fn) => fn())
    };
}
