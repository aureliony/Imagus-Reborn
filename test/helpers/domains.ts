/**
 * Shared fictional RFC 2606 / `.example` origins and URLs for unit tests.
 */
export const TEST_DOMAINS = {
    SITE: "https://www.site-a.example",
    SITE_API: "https://api.site-a.example",
    ALT_SITE: "https://www.site-b.example",
    ALT_SITE_ROOT: "https://site-b.example",
    ALT_SITE_API: "https://api.site-b.example",
    ALT_SITE_VIDEO: "https://video.site-b.example",
    CDN: "https://cdn.example.com",
    HLS_URL:
        "https://hls.site-a.example/api/channel/hls/foo.m3u8?allow_source=true&copy=1&reg=2&sig=abc&token=xyz",
    VOD_URL: "https://video.site-b.example/vod/1/master.m3u8",
    PDF_VIEWER_URL:
        "https://viewer.site-a.example/res/misc/pdf-viewer/web/viewer.html?file=%2Fapi%2Ffile%2Fabc",
    EMBED_DOC_URL: "https://docs.site-b.example/file/d/abc/preview",
    GALLERY_URL: "https://www.gallery.example/title/item-1/mediaindex/",
    SHORT_VIDEO_URL: "https://v.media.example/sample123",
    DUMMY_PAGE_URL: "https://item.site-c.example/view.php?id=1",
    POST_ORIGIN: "https://site-c.example",
    POST_ENDPOINT: "https://site-c.example/action.php :act=show&al=1",
    COUNTRY_SITE_SUB: "https://sub.example.co.uk",
    COUNTRY_SITE_WWW: "https://www.example.co.uk",
    COUNTRY_SITE_ROOT: "https://example.co.uk",
    COUNTRY_EVIL: "https://evil.co.uk"
} as const;
