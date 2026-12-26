"use strict";

import { cfg } from "../common/app.ts";
import type { VideoJsPlayer, VideoSource } from "../types/viewer.ts";

export function isVideoUrl(src: string): boolean {
    return (
        /^[^?#]+\.(?:m(?:4[abprv]|p[34])|og[agv]|flac|webm|mov|mk[av]|f4v|mpd|m3u8)(?:$|[?#])/i.test(
            src
        ) || /#(mp[34]|og[gv]|webm|video)$/i.test(src)
    );
}

export function getVideoMimeType(src: string): string | undefined {
    return /(#mp4|\.(f4v|mka|mp4)($|\?))/i.test(src)
        ? "video/mp4"
        : /(#mp3|\.(wav))$/i.test(src)
          ? "audio/mp3"
          : undefined;
}

function inferVideoQualityLabel(url: string, fallbackIndex: number): string {
    if (typeof url === "string") {
        const match = url.match(
            /(?:^|[^\d])(2160|1440|1080|720|540|480|360|240|144)p(?:[^a-z0-9]|$)/i
        );
        if (match) return `${match[1]}p`;
        if (/(?:^|[^a-z0-9])(4k|uhd)(?:[^a-z0-9]|$)/i.test(url)) return "4K";
    }
    return `Q${fallbackIndex + 1}`;
}

export function normalizeVideoSourceEntry(
    entry: unknown
): { raw: string; label: string | null } | null {
    if (!entry) return null;
    if (typeof entry === "string") {
        return { raw: entry, label: null };
    }
    if (typeof entry === "object") {
        const obj = entry as {
            src?: unknown;
            url?: unknown;
            videoUrl?: unknown;
            label?: unknown;
            quality?: unknown;
        };
        const raw = obj.src || obj.url || obj.videoUrl;
        if (typeof raw !== "string" || !raw) return null;
        let label: unknown = obj.label ?? obj.quality;
        if (label !== undefined && label !== null) {
            label = String(label).trim();
            if (/^\d+$/.test(label as string)) label = (label as string) + "p";
        } else {
            label = null;
        }
        return { raw, label: typeof label === "string" && label ? label : null };
    }
    return null;
}

export function buildVideoSources(
    entries: Array<{ raw: string; label: string | null } | null>,
    httpPrepend: (u: string) => string
): VideoSource[] {
    const seen = new Set<string>();
    const result: VideoSource[] = [];
    for (const entry of entries) {
        if (!entry || !entry.raw) continue;
        let raw = entry.raw[0] === "#" ? entry.raw.slice(1) : entry.raw;
        if (raw[1] === "/") raw = httpPrepend(raw);
        if (raw.includes("&amp;")) raw = raw.replace(/&amp;/g, "&");
        if (!isVideoUrl(raw)) continue;
        const url = raw.split("#")[0];
        if (!url || seen.has(url)) continue;
        seen.add(url);
        result.push({
            raw,
            url,
            label: entry.label || inferVideoQualityLabel(url, result.length)
        });
    }
    return result;
}

export function seekMediaBy(player: VideoJsPlayer, seconds: number, e?: Event) {
    const time = player.currentTime() + seconds;
    player.currentTime(Math.max(0, time));
    player.userActive(true);
    e?.preventDefault?.();
}

export function changeMediaVolume(player: VideoJsPlayer, delta: number) {
    player.volume(Math.max(0, Math.min(1, player.volume() + delta)));
    player.userActive(true);
    if (delta > 0) {
        player.muted(false);
    }
}

export function changeMediaSpeed(player: VideoJsPlayer, delta: number) {
    const rate = Math.round((player.playbackRate() + delta) * 100) / 100;
    player.playbackRate(rate);
}

export function stepMediaFrame(player: VideoJsPlayer, isAudio: boolean, direction: number) {
    if (isAudio) {
        player.currentTime(player.currentTime() + direction * 4);
    } else {
        player.pause();
        player.currentTime(player.currentTime() + direction / 30);
    }
}

interface VideoSourceItem {
    url: string;
    label: string;
    raw: string;
}

interface VideoJsComponentInstance {
    player_: {
        _qualitySwitch?: {
            time: number;
            paused: boolean;
            rate: number;
            muted: boolean;
        } | null;
        currentTime(): number;
        paused(): boolean;
        playbackRate(): number;
        muted(): boolean;
        src(source: { src: string; type: string }): void;
    };
    addClass(cls: string): void;
    hide(): void;
    show(): void;
    update(): void;
    $(selector: string): Element | null;
}

type VideoJsComponentCtor = new (player: unknown, options: unknown) => VideoJsComponentInstance;

interface VideoJsMenuInstance {
    addItem(item: unknown): void;
}

type VideoJsMenuCtor = new (player: unknown, options: unknown) => VideoJsMenuInstance;

interface VideoJsMenuItemInstance {
    on(event: string, cb: () => void): void;
}

type VideoJsMenuItemCtor = new (player: unknown, options: unknown) => VideoJsMenuItemInstance;

interface VideoJsStatic {
    getComponent(name: string): unknown;
    registerComponent(name: string, ctor: unknown): void;
}

export function registerManualQualityButton(
    vjs: VideoJsStatic,
    qLevels: ArrayLike<unknown>,
    onSourceSelected?: (source: VideoSourceItem) => void
) {
    const MenuButton = vjs.getComponent("MenuButton") as VideoJsComponentCtor | undefined;
    const Menu = vjs.getComponent("Menu") as VideoJsMenuCtor | undefined;
    const MenuItem = vjs.getComponent("MenuItem") as VideoJsMenuItemCtor | undefined;
    if (!MenuButton || !Menu || !MenuItem) return null;

    if (!vjs.getComponent("ManualQualityButton")) {
        class ManualQualityButton extends MenuButton {
            sources: VideoSourceItem[];
            activeUrl: string | null;
            constructor(player: unknown, options: unknown) {
                super(player, options);
                this.sources = [];
                this.activeUrl = null;
                this.addClass("vjs-max-quality-selector-button");
                this.addClass("vjs-manual-quality-button");
                this.hide();
            }
            setSources(list: VideoSourceItem[], activeUrl: string | null) {
                this.sources = Array.isArray(list) ? list : [];
                this.activeUrl = activeUrl;
                if (this.sources.length < 2 || qLevels.length > 0) {
                    this.hide();
                    return;
                }
                const current = this.sources.find((s) => s.url === activeUrl) || this.sources[0];
                const btn = this.$(".vjs-button");
                if (btn) btn.textContent = current.label;
                this.update();
                this.show();
            }
            createMenu() {
                const menu = new Menu!(this.player_, { menuButton: this });
                const list = Array.isArray(this.sources) ? this.sources : [];
                for (const source of list) {
                    const item = new MenuItem!(this.player_, {
                        label: source.label,
                        selectable: true,
                        selected: source.url === this.activeUrl
                    });
                    item.on("click", () => {
                        if (source.url === this.activeUrl) return;
                        this.player_._qualitySwitch = {
                            time: this.player_.currentTime() || 0,
                            paused: this.player_.paused(),
                            rate: this.player_.playbackRate() || 1,
                            muted: this.player_.muted()
                        };
                        onSourceSelected?.(source);
                        this.player_.src({
                            src: source.url,
                            type: getVideoMimeType(source.raw) || ""
                        });
                        this.setSources(this.sources, source.url);
                    });
                    menu.addItem(item);
                }
                return menu;
            }
        }
        vjs.registerComponent("ManualQualityButton", ManualQualityButton);
    }
    return "ManualQualityButton";
}

interface VideoViewer {
    dom: {
        CNT: HTMLElement | null;
        VIDEOJS:
            | (HTMLElement & {
                  IMGS_src?: string;
                  player?: VideoJsPlayer | VideoJsLikePlayer;
                  videoSize?: [number, number];
                  naturalWidth: number;
                  naturalHeight: number;
              })
            | null;
        VID: HTMLElement | null;
        DIV: (HTMLElement & { curdeg?: number }) | null;
    };
    hover: {
        TRG:
            | (HTMLElement & {
                  IMGS_MEDIA?: boolean | { src?: string } | HTMLVideoElement;
                  muted?: boolean;
                  volume?: number;
                  duration?: number;
                  currentTime?: number;
                  pause?: () => void;
              })
            | null;
    };
    media: {
        onVideojsReady: (() => void) | null;
        PLAYER: VideoJsPlayer | VideoJsLikePlayer | null;
        manualQualityBtn?: {
            setSources: (sources: VideoSource[], url: string | null) => void;
            hide?: () => void;
        };
        videojsLoading: boolean;
    };
}

interface VideoJsLikePlayer {
    _qualitySwitch?: {
        time: number;
        paused: boolean;
        rate: number;
        muted: boolean;
    } | null;
    _manualSources?: VideoSource[];
    _isAudio?: boolean;
    cache_: { inactivityTimeout?: number };
    src: (arg: { src: string; type?: string }) => void;
    qualityLevels: () => {
        length: number;
        selectedIndex: number;
        [index: number]: { width: number; height: number } | undefined;
        on: (event: string, cb: () => void) => void;
    };
    maxQualitySelector: (opts: Record<string, unknown>) => {
        selectedIndex: number;
        selectedIndexPrevious?: number;
        options: { disableAuto?: boolean };
        changeLevel: (idx: number) => void;
    };
    controlBar: {
        children: () => unknown[];
        addChild: (
            name: string,
            opts: Record<string, unknown>,
            index: number
        ) => VideoViewer["media"]["manualQualityBtn"];
    };
    isFullscreen: () => boolean;
    on: (event: string, cb: (e: Event) => void) => void;
    muted: (value?: boolean) => boolean;
    playbackRate: (value?: number) => number;
    currentTime: (value?: number) => number;
    paused: () => boolean;
    pause: () => void;
    play: () => Promise<void> | undefined;
    loop: (value?: boolean) => boolean;
    duration: () => number;
    audioTracks: () => { tracks_?: Array<{ id?: string; enabled?: boolean }> } | undefined;
    audioPosterMode: (value: boolean) => void;
    poster: (url: string) => void;
    controls: (value: boolean) => void;
    options: (opts: Record<string, unknown>) => void;
    userActive: (value: boolean) => void;
    videoWidth: () => number;
    videoHeight: () => number;
    width: (value?: number) => number;
    height: (value?: number) => number;
    volume: (value?: number) => number;
}

export function createVideoMethods(
    slices: VideoViewer,
    {
        injectCss,
        injectJs,
        onWinResize,
        show,
        content_onready,
        content_onerror,
        updateCaption
    }: {
        injectCss: (file?: string, text?: string, inHead?: boolean) => Promise<void>;
        injectJs: (file: string) => Promise<void>;
        onWinResize: () => void;
        show: (flag?: boolean) => void;
        content_onready: (e?: Event) => void;
        content_onerror: (e?: Event) => void;
        updateCaption: (e?: Event) => void;
    }
) {
    const videoMethods = {
        openVideojs: async function (src: string, sources: VideoSource[] = []) {
            // if called multiple times while Videojs still loading then only the newest `src` will be opened
            slices.media.onVideojsReady = () => {
                slices.media.onVideojsReady = null;
                if (!slices.dom.VIDEOJS || !slices.media.PLAYER) return;
                slices.dom.CNT = slices.dom.VIDEOJS;
                slices.dom.VIDEOJS.IMGS_src = src;
                const cleanUrl = src.split("#")[0];
                slices.media.PLAYER._qualitySwitch = null;
                slices.media.PLAYER._manualSources = sources;
                slices.media.PLAYER.src({
                    src: cleanUrl,
                    type: getVideoMimeType(src)
                });
                slices.media.manualQualityBtn?.setSources(sources, cleanUrl);
            };

            if (slices.dom.VIDEOJS) {
                slices.media.onVideojsReady?.();
                return;
            }

            if (slices.media.videojsLoading) {
                return;
            }
            slices.media.videojsLoading = true;

            if (slices.dom.VID) slices.dom.VID.style.display = "";
            injectCss("lib/videojs_mod.css");
            try {
                await injectJs("lib/videojs_mod.js");
            } catch (err) {
                slices.media.videojsLoading = false;
                throw err;
            }
            if (!slices.dom.VID || !slices.dom.DIV) {
                slices.media.videojsLoading = false;
                return;
            }
            const playerOptions = {
                autoplay: cfg.hz.autoplay ? "any" : false,
                muted: false,
                controls: (cfg.hz.hideControlsDelay ?? 0) >= 0,
                experimentalSvgIcons: true,
                liveui: true,
                playbackRates: [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2],
                loop: cfg.hz.mediaLoop === "always" || cfg.hz.mediaLoop === "default",
                preload: "auto",
                inactivityTimeout: cfg.hz.hideControlsDelay,
                plugins: {},
                // volume slider orientation, set by the "Volume control orientation" option
                controlBar: {
                    volumePanel: {
                        inline: cfg.hz.mediaVolOrient === "horizontal"
                    }
                },
                html5: {
                    vhs: {
                        // VideoJs will select an optimal quality for the given dimensions
                        bandwidth: 100 * 1024 * 1024, // 100 Mbps
                        useDevicePixelRatio: true,
                        overrideNative: true,
                        enableLowInitialPlaylist: false,
                        useNetworkInformationApi: false,
                        limitRenditionByPlayerDimensions: false
                    },
                    nativeAudioTracks: false,
                    nativeVideoTracks: false
                }
            };

            // videojs.log.level('all');
            videojs.log.history.disable();
            videojs(slices.dom.VID, playerOptions, () => {
                const videojsEl = slices.dom.VID?.parentElement as VideoViewer["dom"]["VIDEOJS"];
                const player = (videojs.getPlayer(slices.dom.VID!) ||
                    videojsEl?.player) as unknown as VideoJsLikePlayer;
                slices.dom.VIDEOJS = videojsEl;
                slices.media.PLAYER = player;
                videoMethods.setPlayerSize(400, 300);
                const qLevels = player.qualityLevels();
                const mqSelector = player.maxQualitySelector({
                    autoLabel: "Auto ",
                    disableAuto: true,
                    displayMode: 1,
                    defaultQuality: 0,
                    filterDuplicateHeights: false,
                    filterDuplicates: false,
                    showBitrates: true
                });

                const qualityBtnName = registerManualQualityButton(
                    videojs,
                    qLevels,
                    (source: VideoSource) => {
                        if (videojsEl) videojsEl.IMGS_src = source.raw;
                    }
                );
                if (qualityBtnName) {
                    const insertIdx = Math.max(0, player.controlBar.children().length - 1);
                    slices.media.manualQualityBtn = player.controlBar.addChild(
                        qualityBtnName,
                        {},
                        insertIdx
                    );
                }

                const setSize = (width: number, height: number) => {
                    if (!player.isFullscreen() && width && height) {
                        videoMethods.setPlayerSize(width, height);
                    }
                };

                player.on("loadstart", () => {
                    show(true);
                    if (!player._qualitySwitch) {
                        player.muted(false);
                    }
                });

                player.on("loadedmetadata", (e: Event) => {
                    // select original audio
                    for (let aud of player.audioTracks()?.tracks_ || []) {
                        if (aud?.id?.toLowerCase().includes("original")) {
                            aud.enabled = true;
                            break;
                        }
                    }

                    const sw = player._qualitySwitch;
                    if (sw) {
                        player._qualitySwitch = null;
                        player.muted(sw.muted);
                        player.playbackRate(sw.rate);
                        if (sw.time > 0) player.currentTime(sw.time);
                        if (sw.paused) player.pause();
                        else player.play()?.catch?.(() => {});
                    } else {
                        if (cfg.hz.mediaLoop === "default") {
                            player.loop(player.duration() < 60);
                        }

                        const imgsMedia =
                            slices.hover.TRG?.IMGS_MEDIA &&
                            typeof slices.hover.TRG.IMGS_MEDIA === "object"
                                ? (slices.hover.TRG.IMGS_MEDIA as HTMLVideoElement)
                                : null;
                        const vid =
                            imgsMedia?.nodeName === "VIDEO"
                                ? imgsMedia
                                : slices.hover.TRG?.nodeName === "VIDEO"
                                  ? slices.hover.TRG
                                  : null;
                        if (vid) {
                            // pause the hovered video if it is not muted
                            if (!(vid.hasAttribute?.("muted") || vid.muted || vid.volume === 0)) {
                                vid.pause?.();
                            }
                            const totalTime = vid.duration || 0;
                            let curTime = vid.currentTime || 0;
                            curTime = curTime < totalTime * 0.9 ? curTime : 0;
                            player.currentTime(curTime);
                        }
                    }

                    content_onready(e);
                    updateCaption(e);

                    player._isAudio = player.videoHeight() === 0;
                    player.audioPosterMode(player._isAudio);
                    player.poster(
                        !player._isAudio
                            ? ""
                            : `data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgMTAwIDc1IiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxyZWN0IHdpZHRoPSIxMDAiIGhlaWdodD0iNzUiIGZpbGw9IiNmZmYiLz48cGF0aCBkPSJtMjkuNzYgMThoMi41MTg2djAuODE1MDNjNi4zMDI1IDEuMzkzOCA3LjAyMjcgNC4zMzExIDMuMzY4OSA4LjkzNzggMC4zODY1My00LjU3OTEtMC4wODk1MS01LjU1OTUtMy4zNjg5LTUuNzcyMnYxMS41NzZhMS40NzI5IDEuNDI1MyAwIDAgMSAwIDAuMTg1MDZjMCAxLjUwNDEtMS42Mjc1IDIuOTk2My0zLjY0MTYgMy4zMzQ5cy0zLjYzNzUtMC42MTAyOS0zLjYzNzUtMi4xMTgzYzAtMi4wNTE0IDIuOTEzMi0zLjgzNSA0Ljc2MDUtMy4yMDV6bTM3LjE0OCAwaDIuNTE4NnYwLjgxNTAzYzYuMjk4NSAxLjM5MzggNy4wMTg2IDQuMzMxMSAzLjM2NDkgOC45Mzc4IDAuNDA2ODgtNC41NzkxLTAuMDg5NTEtNS41NTk1LTMuMzY0OS01Ljc3MjJ2MTEuNTc2IDAuMTg1MDZjMCAxLjUwNDEtMS42Mjc1IDIuOTk2My0zLjY2MTkgMy4zMzQ5LTIuMDM0NCAwLjMzODYxLTMuNjYxOS0wLjYxMDI5LTMuNjYxOS0yLjExODMgMC0yLjA1MTQgMi45MTMyLTMuODM1IDQuNzYwNS0zLjIwNXYtMTMuNzUzem0tMTMuMjE5IDI3LjAyNmE0LjU4MTQgNC40MzM1IDAgMCAxIDEuODMwOSAwLjAzMTV2LTEyLjQzOGwtMTMuNjAyIDMuNzc1OXEwIDcuMzQ3MSAwIDE0LjY4NmMwIDIuMjkxNS0yLjYxMjIgMy45NjEtNC43MDc2IDQuMzMxMS0yLjU5OTkgMC40MzMxMS00LjcxMTYtMC43ODc0Ny00LjcxMTYtMi43NTYyczIuMTIzOS0zLjg3NDQgNC43MDc2LTQuMzA3NWE1LjI4OTQgNS4xMTg2IDAgMCAxIDIuNjQwNiAwLjE2NTM3di0xNy43ODFsMTcuNzE1LTMuOTAxOXYyMC4wMzNjMC4xOTUzIDIuMTI2Mi0yLjAzNDQgMy43MzY2LTMuODg5NyA0LjA0NzYtMi4xNzI3IDAuMzYyMjQtMy45MzA0LTAuNjYxNDgtMy45MzA0LTIuMjg3NiAwLTEuNjI2MSAxLjc1NzctMy4yMzY1IDMuOTMwNC0zLjU5ODd6Ii8+PC9zdmc+`
                    );
                    const controlsTimeout = player._isAudio ? 0 : (cfg.hz.hideControlsDelay ?? 0);
                    player.controls(player._isAudio || (cfg.hz.hideControlsDelay ?? 0) >= 0);
                    player.options({
                        inactivityTimeout: controlsTimeout
                    });
                    player.cache_.inactivityTimeout = controlsTimeout;
                    player.userActive(false);
                });

                player.on("error", content_onerror);

                qLevels.on("change", () => {
                    if (qLevels.length > 0) slices.media.manualQualityBtn?.hide?.();
                    const level = qLevels[qLevels.selectedIndex];
                    if (level) setSize(level.width, level.height);
                });

                player.on("playing", () => {
                    player.controls(player._isAudio || (cfg.hz.hideControlsDelay ?? 0) >= 0);
                    player.options({
                        inactivityTimeout: player._isAudio ? 0 : (cfg.hz.hideControlsDelay ?? 0)
                    });
                    player.userActive(true);
                });

                player.on("pause", () => {
                    player.controls(true);
                });

                player.on("resize", () => {
                    const vWidth = player.videoWidth();
                    const vHeight = player.videoHeight();
                    player.width(vWidth);
                    player.height(vHeight);
                    setSize(vWidth, vHeight);
                });
                player.on("fullscreenchange", () => {
                    if (mqSelector.selectedIndexPrevious === undefined) {
                        mqSelector.selectedIndexPrevious = mqSelector.selectedIndex;
                        mqSelector.options.disableAuto = false;
                        mqSelector.changeLevel(-1); // auto
                    } else {
                        mqSelector.changeLevel(mqSelector.selectedIndexPrevious);
                        delete mqSelector.selectedIndexPrevious;
                    }
                });
                player.on("timeupdate", updateCaption);

                player.volume((cfg.hz.mediaVolume ?? 100) / 100);

                slices.media.videojsLoading = false;
                slices.media.onVideojsReady?.();
            });
        },

        setPlayerSize: function (width?: number, height?: number) {
            if (!slices.media.PLAYER) return;
            videoMethods.setPlayerNaturalSize(
                width || slices.media.PLAYER.videoWidth(),
                height || slices.media.PLAYER.videoHeight()
            );
            onWinResize();
        },

        // Gives the player the video's size for layout, turned with the video, so the pop-up takes
        // the shape of the picture as shown.  Without a size, it reuses the last one.
        setPlayerNaturalSize: function (width?: number, height?: number) {
            const videojsEl = slices.dom.VIDEOJS;
            if (!videojsEl) return;
            if (width && height) videojsEl.videoSize = [width, height];
            const [videoWidth, videoHeight] = videojsEl.videoSize ?? [
                videojsEl.naturalWidth,
                videojsEl.naturalHeight
            ];
            const isQuarterTurn = (slices.dom.DIV?.curdeg ?? 0) % 180 !== 0;
            videojsEl.naturalWidth = isQuarterTurn ? videoHeight : videoWidth;
            videojsEl.naturalHeight = isQuarterTurn ? videoWidth : videoHeight;
        },

        // How far the pop-up itself is turned: a video turns inside its player instead.
        popupRotation: function () {
            return slices.dom.VIDEOJS && slices.dom.CNT === slices.dom.VIDEOJS
                ? 0
                : (slices.dom.DIV?.curdeg ?? 0);
        }
    };
    return videoMethods;
}
