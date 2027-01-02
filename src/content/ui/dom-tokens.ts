"use strict";

/**
 * Single source of truth for Imagus UI element IDs and CSS class names.
 *
 * Every internal class is prefixed with `imagus-` so site-specific adblocker
 * cosmetic filters (e.g. `##.show`) cannot hide elements inside the shadow root.
 * Third-party Video.js classes (`video-js`, `vjs-*`) are intentionally excluded.
 */
export const DOM_IDS = {
    popup: "imagus-popup",
    img: "imagus-img",
    loader: "imagus-loader",
    cursor: "imagus-cursor",
    hover: "imagus-hover",
    caption: "imagus-caption",
    messageArea: "imagus-message-area",
    preview: "imagus-preview",
    postview: "imagus-postview",
    gallery: "imagus-gallery",
    videojs: "imagus-videojs",
    player: "imagus-player",
    extension: "imagus-extension",
    extensionCustomStyle: "imagus-extension-custom-style"
} as const;

export const CSS_CLASSES = {
    root: "imagus",
    show: "imagus-show",
    active: "imagus-active",
    album: "imagus-album",
    banner: "imagus-banner",
    bottom: "imagus-bottom",
    dragging: "imagus-dragging",
    fs: "imagus-fs",
    fz: "imagus-fz",
    fz1: "imagus-fz1",
    fz2: "imagus-fz2",
    hover: "imagus-hover",
    iframe: "imagus-iframe",
    iframeControl: "imagus-iframe-control",
    iframePassthrough: "imagus-iframe-passthrough",
    key: "imagus-key",
    light: "imagus-light",
    message: "imagus-message",
    mouse: "imagus-mouse",
    noAnimations: "imagus-no-animations",
    noMessages: "imagus-no-messages",
    outside: "imagus-outside",
    scroll: "imagus-scroll",
    scrollH: "imagus-scroll-h",
    scrolled: "imagus-scrolled",
    side: "imagus-side",
    sidebar: "imagus-sidebar",
    time: "imagus-time",
    transitionAll: "imagus-transition-all",
    vid: "imagus-vid",
    video1: "imagus-video1",
    video2: "imagus-video2",
    zoom: "imagus-zoom"
} as const;
