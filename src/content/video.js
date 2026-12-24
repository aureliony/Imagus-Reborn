"use strict";

export function isVideoUrl(src) {
    return (
        /^[^?#]+\.(?:m(?:4[abprv]|p[34])|og[agv]|flac|webm|mov|mk[av]|f4v|mpd|m3u8)(?:$|[?#])/i.test(src) ||
        /#(mp[34]|og[gv]|webm|video)$/i.test(src)
    );
}

export function getVideoMimeType(src) {
    return /(#mp4|\.(f4v|mka|mp4)($|\?))/i.test(src) ? "video/mp4" :
        /(#mp3|\.(wav))$/i.test(src) ? "audio/mp3" :
        undefined;
}

export function inferVideoQualityLabel(url, fallbackIndex) {
    if (typeof url === "string") {
        const match = url.match(/(?:^|[^\d])(2160|1440|1080|720|540|480|360|240|144)p(?:[^a-z0-9]|$)/i);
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
            label: entry.label || inferVideoQualityLabel(url, result.length),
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
                const current = this.sources.find(s => s.url === activeUrl) || this.sources[0];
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
                        selected: source.url === this.activeUrl,
                    });
                    item.on("click", () => {
                        if (source.url === this.activeUrl) return;
                        this.player_._qualitySwitch = {
                            time: this.player_.currentTime() || 0,
                            paused: this.player_.paused(),
                            rate: this.player_.playbackRate() || 1,
                            muted: this.player_.muted(),
                        };
                        onSourceSelected?.(source);
                        this.player_.src({
                            src: source.url,
                            type: getVideoMimeType(source.raw),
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
