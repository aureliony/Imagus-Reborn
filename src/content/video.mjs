"use strict";

import { cfg } from "../common/app.mjs";

export function isVideoUrl(src) {
    return (
        /^[^?#]+\.(?:m(?:4[abprv]|p[34])|og[agv]|flac|webm|mov|mk[av]|f4v|mpd|m3u8)(?:$|[?#])/i.test(
            src
        ) || /#(mp[34]|og[gv]|webm|video)$/i.test(src)
    );
}

export function getVideoMimeType(src) {
    return /(#mp4|\.(f4v|mka|mp4)($|\?))/i.test(src)
        ? "video/mp4"
        : /(#mp3|\.(wav))$/i.test(src)
          ? "audio/mp3"
          : undefined;
}

function inferVideoQualityLabel(url, fallbackIndex) {
    if (typeof url === "string") {
        const match = url.match(
            /(?:^|[^\d])(2160|1440|1080|720|540|480|360|240|144)p(?:[^a-z0-9]|$)/i
        );
        if (match) return `${match[1]}p`;
        if (/(?:^|[^a-z0-9])(4k|uhd)(?:[^a-z0-9]|$)/i.test(url)) return "4K";
    }
    return `Q${fallbackIndex + 1}`;
}

export function normalizeVideoSourceEntry(entry) {
    if (!entry) return null;
    if (typeof entry === "string") {
        return { raw: entry, label: null };
    }
    if (typeof entry === "object") {
        const raw = entry.src || entry.url || entry.videoUrl;
        if (typeof raw !== "string" || !raw) return null;
        let label = entry.label ?? entry.quality;
        if (label !== undefined && label !== null) {
            label = String(label).trim();
            if (/^\d+$/.test(label)) label += "p";
        } else {
            label = null;
        }
        return { raw, label: label || null };
    }
    return null;
}

export function buildVideoSources(entries, httpPrepend) {
    const seen = new Set();
    const result = [];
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

export function seekMediaBy(player, seconds, e) {
    const time = player.currentTime() + seconds;
    player.currentTime(Math.max(0, time));
    player.userActive(true);
    e.preventDefault?.();
}

export function changeMediaVolume(player, delta) {
    player.volume(Math.max(0, Math.min(1, player.volume() + delta)));
    player.userActive(true);
    if (delta > 0) {
        player.muted(false);
    }
}

export function changeMediaSpeed(player, delta) {
    const rate = Math.round((player.playbackRate() + delta) * 100) / 100;
    player.playbackRate(rate);
}

export function stepMediaFrame(player, isAudio, direction) {
    if (isAudio) {
        player.currentTime(player.currentTime() + direction * 4);
    } else {
        player.pause();
        player.currentTime(player.currentTime() + direction / 30);
    }
}

export function registerManualQualityButton(vjs, qLevels, onSourceSelected) {
    const MenuButton = vjs.getComponent("MenuButton");
    const Menu = vjs.getComponent("Menu");
    const MenuItem = vjs.getComponent("MenuItem");
    if (!MenuButton || !Menu || !MenuItem) return null;

    if (!vjs.getComponent("ManualQualityButton")) {
        class ManualQualityButton extends MenuButton {
            constructor(player, options) {
                super(player, options);
                this.sources = [];
                this.activeUrl = null;
                this.addClass("vjs-max-quality-selector-button");
                this.addClass("vjs-manual-quality-button");
                this.hide();
            }
            setSources(list, activeUrl) {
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
                const menu = new Menu(this.player_, { menuButton: this });
                const list = Array.isArray(this.sources) ? this.sources : [];
                for (const source of list) {
                    const item = new MenuItem(this.player_, {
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
                            type: getVideoMimeType(source.raw)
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

export function createVideoMethods(PVI, { injectCss, injectJs }) {
    return {
        openVideojs: async function (src, sources = []) {
            // if called multiple times while Videojs still loading then only the newest `src` will be opened
            PVI.onVideojsReady = () => {
                PVI.onVideojsReady = null;
                PVI.CNT = PVI.VIDEOJS;
                PVI.VIDEOJS.IMGS_src = src;
                const cleanUrl = src.split("#")[0];
                PVI.PLAYER._qualitySwitch = null;
                PVI.PLAYER._manualSources = sources;
                PVI.PLAYER.src({
                    src: cleanUrl,
                    type: getVideoMimeType(src)
                });
                PVI.manualQualityBtn?.setSources(sources, cleanUrl);
            };

            if (PVI.VIDEOJS) {
                PVI.onVideojsReady?.();
                return;
            }

            if (PVI.videojsLoading) {
                return;
            }
            PVI.videojsLoading = true;

            PVI.VID.style.display = "";
            injectCss("lib/videojs_mod.css");
            try {
                await injectJs("lib/videojs_mod.js");
            } catch (err) {
                PVI.videojsLoading = false;
                throw err;
            }
            const playerOptions = {
                autoplay: cfg.hz.autoplay ? "any" : false,
                muted: false,
                controls: cfg.hz.hideControlsDelay >= 0,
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
            videojs(PVI.VID, playerOptions, () => {
                PVI.VIDEOJS = PVI.VID.parentElement;
                PVI.PLAYER = videojs.getPlayer(PVI.VID) || PVI.VIDEOJS.player;
                PVI.setPlayerSize(400, 300);
                const qLevels = PVI.PLAYER.qualityLevels();
                const mqSelector = PVI.PLAYER.maxQualitySelector({
                    autoLabel: "Auto ",
                    disableAuto: true,
                    displayMode: 1,
                    defaultQuality: 0,
                    filterDuplicateHeights: false,
                    filterDuplicates: false,
                    showBitrates: true
                });

                const qualityBtnName = registerManualQualityButton(videojs, qLevels, (source) => {
                    PVI.VIDEOJS.IMGS_src = source.raw;
                });
                if (qualityBtnName) {
                    const insertIdx = Math.max(0, PVI.PLAYER.controlBar.children().length - 1);
                    PVI.manualQualityBtn = PVI.PLAYER.controlBar.addChild(
                        qualityBtnName,
                        {},
                        insertIdx
                    );
                }

                const setSize = (width, height) => {
                    if (!PVI.PLAYER.isFullscreen() && width && height) {
                        PVI.setPlayerSize(width, height);
                    }
                };

                PVI.PLAYER.on("loadstart", () => {
                    PVI.show(true);
                    if (!PVI.PLAYER._qualitySwitch) {
                        PVI.PLAYER.muted(false);
                    }
                });

                PVI.PLAYER.on("loadedmetadata", (e) => {
                    // select original audio
                    for (let aud of PVI.PLAYER.audioTracks()?.tracks_ || []) {
                        if (aud?.id?.toLowerCase().includes("original")) {
                            aud.enabled = true;
                            break;
                        }
                    }

                    const sw = PVI.PLAYER._qualitySwitch;
                    if (sw) {
                        PVI.PLAYER._qualitySwitch = null;
                        PVI.PLAYER.muted(sw.muted);
                        PVI.PLAYER.playbackRate(sw.rate);
                        if (sw.time > 0) PVI.PLAYER.currentTime(sw.time);
                        if (sw.paused) PVI.PLAYER.pause();
                        else PVI.PLAYER.play()?.catch?.(() => {});
                    } else {
                        if (cfg.hz.mediaLoop === "default") {
                            PVI.PLAYER.loop(PVI.PLAYER.duration() < 60);
                        }

                        const vid =
                            PVI.TRG?.IMGS_MEDIA?.nodeName === "VIDEO"
                                ? PVI.TRG.IMGS_MEDIA
                                : PVI.TRG?.nodeName === "VIDEO"
                                  ? PVI.TRG
                                  : null;
                        if (vid) {
                            // pause the hovered video if it is not muted
                            if (!(vid.attributes?.muted || vid.muted || vid.volume === 0)) {
                                vid.pause();
                            }
                            const totalTime = vid.duration || 0;
                            let curTime = vid.currentTime || 0;
                            curTime = curTime < totalTime * 0.9 ? curTime : 0;
                            PVI.PLAYER.currentTime(curTime);
                        }
                    }

                    PVI.content_onready(e);
                    PVI.updateCaption(e);

                    PVI.PLAYER._isAudio = PVI.PLAYER.videoHeight() === 0;
                    PVI.PLAYER.audioPosterMode(PVI.PLAYER._isAudio);
                    PVI.PLAYER.poster(
                        !PVI.PLAYER._isAudio
                            ? ""
                            : `data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgMTAwIDc1IiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxyZWN0IHdpZHRoPSIxMDAiIGhlaWdodD0iNzUiIGZpbGw9IiNmZmYiLz48cGF0aCBkPSJtMjkuNzYgMThoMi41MTg2djAuODE1MDNjNi4zMDI1IDEuMzkzOCA3LjAyMjcgNC4zMzExIDMuMzY4OSA4LjkzNzggMC4zODY1My00LjU3OTEtMC4wODk1MS01LjU1OTUtMy4zNjg5LTUuNzcyMnYxMS41NzZhMS40NzI5IDEuNDI1MyAwIDAgMSAwIDAuMTg1MDZjMCAxLjUwNDEtMS42Mjc1IDIuOTk2My0zLjY0MTYgMy4zMzQ5cy0zLjYzNzUtMC42MTAyOS0zLjYzNzUtMi4xMTgzYzAtMi4wNTE0IDIuOTEzMi0zLjgzNSA0Ljc2MDUtMy4yMDV6bTM3LjE0OCAwaDIuNTE4NnYwLjgxNTAzYzYuMjk4NSAxLjM5MzggNy4wMTg2IDQuMzMxMSAzLjM2NDkgOC45Mzc4IDAuNDA2ODgtNC41NzkxLTAuMDg5NTEtNS41NTk1LTMuMzY0OS01Ljc3MjJ2MTEuNTc2IDAuMTg1MDZjMCAxLjUwNDEtMS42Mjc1IDIuOTk2My0zLjY2MTkgMy4zMzQ5LTIuMDM0NCAwLjMzODYxLTMuNjYxOS0wLjYxMDI5LTMuNjYxOS0yLjExODMgMC0yLjA1MTQgMi45MTMyLTMuODM1IDQuNzYwNS0zLjIwNXYtMTMuNzUzem0tMTMuMjE5IDI3LjAyNmE0LjU4MTQgNC40MzM1IDAgMCAxIDEuODMwOSAwLjAzMTV2LTEyLjQzOGwtMTMuNjAyIDMuNzc1OXEwIDcuMzQ3MSAwIDE0LjY4NmMwIDIuMjkxNS0yLjYxMjIgMy45NjEtNC43MDc2IDQuMzMxMS0yLjU5OTkgMC40MzMxMS00LjcxMTYtMC43ODc0Ny00LjcxMTYtMi43NTYyczIuMTIzOS0zLjg3NDQgNC43MDc2LTQuMzA3NWE1LjI4OTQgNS4xMTg2IDAgMCAxIDIuNjQwNiAwLjE2NTM3di0xNy43ODFsMTcuNzE1LTMuOTAxOXYyMC4wMzNjMC4xOTUzIDIuMTI2Mi0yLjAzNDQgMy43MzY2LTMuODg5NyA0LjA0NzYtMi4xNzI3IDAuMzYyMjQtMy45MzA0LTAuNjYxNDgtMy45MzA0LTIuMjg3NiAwLTEuNjI2MSAxLjc1NzctMy4yMzY1IDMuOTMwNC0zLjU5ODd6Ii8+PC9zdmc+`
                    );
                    const controlsTimeout = PVI.PLAYER._isAudio ? 0 : cfg.hz.hideControlsDelay;
                    PVI.PLAYER.controls(PVI.PLAYER._isAudio || cfg.hz.hideControlsDelay >= 0);
                    PVI.PLAYER.options({
                        inactivityTimeout: controlsTimeout
                    });
                    PVI.PLAYER.cache_.inactivityTimeout = controlsTimeout;
                    PVI.PLAYER.userActive(false);
                });

                PVI.PLAYER.on("error", PVI.content_onerror);

                qLevels.on("change", () => {
                    if (qLevels.length > 0) PVI.manualQualityBtn?.hide();
                    const level = qLevels[qLevels.selectedIndex];
                    if (level) setSize(level.width, level.height);
                });

                PVI.PLAYER.on("playing", () => {
                    PVI.PLAYER.controls(PVI.PLAYER._isAudio || cfg.hz.hideControlsDelay >= 0);
                    PVI.PLAYER.options({
                        inactivityTimeout: PVI.PLAYER._isAudio ? 0 : cfg.hz.hideControlsDelay
                    });
                    PVI.PLAYER.userActive(true);
                });

                PVI.PLAYER.on("pause", () => {
                    PVI.PLAYER.controls(true);
                });

                PVI.PLAYER.on("resize", () => {
                    const vWidth = PVI.PLAYER.videoWidth();
                    const vHeight = PVI.PLAYER.videoHeight();
                    PVI.PLAYER.width(vWidth);
                    PVI.PLAYER.height(vHeight);
                    setSize(vWidth, vHeight);
                });
                PVI.PLAYER.on("fullscreenchange", () => {
                    if (mqSelector.selectedIndexPrevious === undefined) {
                        mqSelector.selectedIndexPrevious = mqSelector.selectedIndex;
                        mqSelector.options.disableAuto = false;
                        mqSelector.changeLevel(-1); // auto
                    } else {
                        mqSelector.changeLevel(mqSelector.selectedIndexPrevious);
                        delete mqSelector.selectedIndexPrevious;
                    }
                });
                PVI.PLAYER.on("timeupdate", PVI.updateCaption);

                PVI.PLAYER.volume(cfg.hz.mediaVolume / 100);

                PVI.videojsLoading = false;
                PVI.onVideojsReady?.();
            });
        },

        setPlayerSize: function (width, height) {
            PVI.setPlayerNaturalSize(
                width || PVI.PLAYER.videoWidth(),
                height || PVI.PLAYER.videoHeight()
            );
            PVI.onWinResize();
        },

        // Gives the player the video's size for layout, turned with the video, so the pop-up takes
        // the shape of the picture as shown.  Without a size, it reuses the last one.
        setPlayerNaturalSize: function (width, height) {
            if (width && height) PVI.VIDEOJS.videoSize = [width, height];
            const [videoWidth, videoHeight] = PVI.VIDEOJS.videoSize ?? [
                PVI.VIDEOJS.naturalWidth,
                PVI.VIDEOJS.naturalHeight
            ];
            const isQuarterTurn = PVI.DIV.curdeg % 180 !== 0;
            PVI.VIDEOJS.naturalWidth = isQuarterTurn ? videoHeight : videoWidth;
            PVI.VIDEOJS.naturalHeight = isQuarterTurn ? videoWidth : videoHeight;
        },

        // How far the pop-up itself is turned: a video turns inside its player instead.
        popupRotation: function () {
            return PVI.VIDEOJS && PVI.CNT === PVI.VIDEOJS ? 0 : PVI.DIV.curdeg;
        }
    };
}
