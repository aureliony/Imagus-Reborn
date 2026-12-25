"use strict";

import { Port, cfg } from "../common/app.ts";
import { rgxHash, rgxIsSVG, shouldResetForStyleChange } from "./utils.ts";

/**
 * @param {object} viewer
 * @param {Window} win
 * @param {Document} doc
 * @param {{ cache: ReturnType<import("./cache.ts").createMediaCache>, timers: ReturnType<import("./timers.ts").createTimerRegistry>, ruleHost?: object, isDisabled: Function, isUrlIgnored: Function, getElementsFromPoint: Function, getTopWinSize: Function }} deps
 */
export function createResolverMethods(
    viewer: any,
    win: any,
    doc: Document,
    {
        cache,
        timers,
        ruleHost = viewer,
        isDisabled,
        isUrlIgnored,
        getElementsFromPoint,
        getTopWinSize
    }: any
) {
    return {
        attrObserver: function (target: any, isStyle?: boolean, oldValue?: any) {
            if (
                isStyle &&
                !shouldResetForStyleChange(
                    oldValue,
                    target.style.backgroundImage,
                    target.style.cssText
                )
            ) {
                return;
            }
            viewer.resetNode(target);
        },

        onAttrChange: function (e: any) {
            if (e.attrChange !== 1) return;
            var target = e.target;
            switch (e.attrName) {
                case "style":
                    var bgImg = target.style.backgroundImage;
                    if (
                        (!bgImg || e.prevValue.indexOf(bgImg.slice(5, -2)) !== -1) &&
                        e.prevValue.indexOf("opacity") === -1 &&
                        target.style.cssText.indexOf("opacity") === -1
                    )
                        return;
                // eslint-disable-next-line no-fallthrough
                case "href":
                case "src":
                case "title":
                case "alt":
                    if (target === viewer.TRG) viewer.nodeToReset = target;
                    else viewer.resetNode(target);
            }
            e.stopPropagation();
        },

        listen_attr_changes: function (node: any) {
            viewer.mutObserver?.observe(node, viewer.mutObserverConf);
        },

        resetAllNodes: function () {
            const nodes = doc.querySelectorAll(
                'a, img[src], :not(img)[style*="background-image"], a, b, i, u, strong, em, span, div, button'
            );
            nodes.forEach(function (el) {
                if (el.IMGS_c !== undefined || el.IMGS_c_resolved !== undefined) {
                    viewer.resetNode(el);
                }
            });
        },

        resetNode: function (node, keepAlbum) {
            delete node.IMGS_c;
            delete node.IMGS_c_resolved;
            delete node.IMGS_thumb;
            delete node.IMGS_thumb_ok;
            delete node.IMGS_SVG;
            delete node.IMGS_HD;
            delete node.IMGS_HD_stack;
            delete node.IMGS_fallback_zoom;
            delete node.IMGS_ext;
            if (!keepAlbum) delete node.IMGS_album;
            if (node.localName !== "a") return;
            var childNodes = node.querySelectorAll(
                'img[src], :not(img)[style*="background-image"], b, i, u, strong, em, span, div, button'
            );
            if (childNodes.length)
                [].forEach.call(childNodes, function (el) {
                    if (el.IMGS_c) viewer.resetNode(el);
                });
        },

        getImages: function (el) {
            var imgs, p;
            var isHTMLElement = el && el instanceof win.HTMLElement;
            if (isHTMLElement)
                if (el.childElementCount > 0 && el.childElementCount < 3) {
                    imgs = el.firstElementChild;
                    if (imgs.childElementCount && imgs.childElementCount < 4)
                        if (imgs.firstElementChild.localName === "img")
                            imgs = imgs.firstElementChild;
                        else if (imgs.lastElementChild.localName === "img")
                            imgs = imgs.lastElementChild;
                    if (
                        imgs.src &&
                        !/\S/.test(el.textContent) &&
                        el.offsetWidth - imgs.offsetWidth < 25 &&
                        el.offsetHeight - imgs.offsetHeight < 25
                    )
                        el = imgs;
                } else if (
                    !el.childElementCount &&
                    el.parentNode?.childElementCount <= 5 &&
                    (el.localName === "img"
                        ? el.src.lastIndexOf("data:", 0) === 0 ||
                          el.naturalWidth < 3 ||
                          el.naturalHeight < 3 ||
                          el.style.opacity === "0"
                        : !/\S/.test(el.textContent)) &&
                    !viewer.getBgUrl(el.style.backgroundImage)
                ) {
                    p = el.previousElementSibling;
                    [p && p.previousElementSibling, p, el.nextElementSibling].some(function (sib) {
                        if (
                            sib &&
                            sib.localName === "img" &&
                            sib.offsetParent === el.offsetParent &&
                            Math.abs(sib.offsetLeft - el.offsetLeft) <= 10 &&
                            Math.abs(sib.offsetTop - el.offsetTop) <= 10 &&
                            Math.abs(sib.clientWidth - el.clientWidth) <= 30 &&
                            Math.abs(sib.clientHeight - el.clientHeight) <= 30
                        ) {
                            el = sib;
                            return true;
                        }
                    });
                }
            const [topWinW, topWinH] = getTopWinSize();
            if (el.clientWidth > topWinW * 0.8 && el.clientHeight > topWinH * 0.8) return null;
            imgs = { imgSRC_o: el.currentSrc || el.src || el.data || null };
            if (!imgs.imgSRC_o && el.localName === "image") {
                imgs.imgSRC_o = el.getAttributeNS("http://www.w3.org/1999/xlink", "href");
                if (imgs.imgSRC_o) imgs.imgSRC_o = viewer.normalizeURL(imgs.imgSRC_o);
                else delete imgs.imgSRC_o;
            }
            if (imgs.imgSRC_o) {
                if (!isHTMLElement) imgs.imgSRC_o = viewer.normalizeURL(imgs.imgSRC_o);
                else if (
                    (el.naturalWidth > 0 && el.naturalWidth < 3) ||
                    (el.naturalHeight > 0 && el.naturalHeight < 3)
                )
                    imgs.imgSRC_o = null;
                if (imgs.imgSRC_o) imgs.imgSRC = imgs.imgSRC_o.replace(viewer.rgxHTTPs, "");
            }
            if (!isHTMLElement) return imgs.imgSRC ? imgs : null;
            imgs.imgBG_o = viewer.getBgUrl(el.style.backgroundImage);
            if (!imgs.imgBG_o && el.parentNode) {
                p = el.parentNode;
                const bgUrl = viewer.getBgUrl(p.style?.backgroundImage);
                if (
                    p.offsetParent === el.offsetParent &&
                    bgUrl &&
                    Math.abs(p.offsetLeft - el.offsetLeft) <= 10 &&
                    Math.abs(p.offsetTop - el.offsetTop) <= 10 &&
                    Math.abs(p.clientWidth - el.clientWidth) <= 30 &&
                    Math.abs(p.clientHeight - el.clientHeight) <= 30
                ) {
                    imgs.imgBG_o = bgUrl;
                }
            }
            if (!imgs.imgBG_o) return imgs.imgSRC ? imgs : null;
            imgs.imgBG_o = imgs.imgBG_o.match(
                /\burl\(([^'")][^)]*|"[^"\\]+(?:\\.[^"\\]*)*|'[^'\\]+(?:\\.[^'\\]*)*)(?=['"]?\))/g
            );
            if (!imgs.imgBG_o || imgs.imgBG_o.length !== 1) return imgs.imgSRC ? imgs : null;
            el = imgs.imgBG_o[0];
            imgs.imgBG_o = viewer.normalizeURL(el.slice(/'|"/.test(el[4]) ? 5 : 4));
            imgs.imgBG = imgs.imgBG_o.replace(viewer.rgxHTTPs, "");
            return imgs;
        },

        _replace: function (rule, addr, http, param, to, trg) {
            var ret, i;
            if (typeof to === "function") viewer.node = trg;
            var r = to ? addr.replace(rule[param], to) : addr;
            if (typeof to === "function") {
                if (r === "") return 2;
                else if (r === "null") return null;
                if (r.indexOf("\n", 7) > -1) {
                    var prefixSuffix = addr.replace(rule[param], "\r").split("\r");
                    r = r.trim().split(/[\n\r]+/g);
                    ret = [];
                    for (i = 0; i < r.length; ++i) {
                        if (i > 0) r[i] = prefixSuffix[0] + r[i];
                        if (i !== r.length - 1) r[i] += prefixSuffix[1];
                        r[i] = viewer._replace(rule, r[i], http, param, "", trg);
                        if (Array.isArray(r[i])) ret = ret.concat(r[i]);
                        else ret.push(r[i]);
                    }
                    return ret.length > 1 ? ret : ret[0];
                }
            }
            if (
                rule.dc &&
                ((param === "link" && rule.dc !== 2) || (param === "img" && rule.dc > 1))
            )
                r = decodeURIComponent(decodeURIComponent(r));
            if (to[0] === "#" && r[0] !== "#") r = "#" + r.replace("#", "");
            r = viewer.httpPrepend(r, http);
            ret = r.indexOf("#", 1);
            if (ret > 1 && (ret = [ret, r.indexOf("#", ret + 1)])[1] > 1) {
                ret = r.slice(ret[0], ret[1] + 1);
                r = r.split(ret).join("#");
                ret = ret.slice(1, -1).split(/ |%20/);
            } else ret = false;
            if (ret) {
                if (r[0] === "#") {
                    r = r.slice(1);
                    addr = "#";
                } else addr = "";
                for (i = 0; i < ret.length; ++i) ret[i] = addr + r.replace("#", ret[i]);
                r = ret.length > 1 ? ret : ret[0];
            }
            return r;
        },
        replace: function (rule, addr, http, param, trg) {
            var ret, i, j;
            if (viewer.toFunction(rule, "to") === false) return 1;
            if (trg.IMGS_TRG) trg = trg.IMGS_TRG;
            http = http.slice(0, http.length - addr.length);
            if (Array.isArray(rule.to)) {
                ret = [];
                for (i = 0; i < rule.to.length; ++i) {
                    j = viewer._replace(rule, addr, http, param, rule.to[i], trg);
                    if (Array.isArray(j)) ret = ret.concat(j);
                    else ret.push(j);
                }
            } else if (rule.to) ret = viewer._replace(rule, addr, http, param, rule.to, trg);
            else ret = viewer.httpPrepend(addr, http);
            return ret;
        },

        toFunction: function (rule, param, inline) {
            if (
                typeof rule[param] !== "function" &&
                (inline ? /^:\s*\S/ : /^:\n\s*\S/).test(rule[param])
            ) {
                try {
                    rule[param] = Function(
                        (cfg.hz.debugRules ? "debugger;\n" : "") +
                            "var $ = arguments; " +
                            (inline ? "return " : "") +
                            rule[param].slice(1)
                    ).bind(ruleHost);
                } catch (ex) {
                    console.error(cfg.app?.name + ": " + param + " - " + ex.message);
                    if (cfg.hz.debugRules) viewer.showMsg("❌ " + ex.message);
                    return false;
                }
            }
        },

        httpPrepend: function (url, preDomain) {
            if (preDomain)
                url = url.replace(/^(?!#?(?:https?:|\/\/|data:)|$)(#?)/, "$1" + preDomain);
            if (url[1] === "/")
                if (url[0] === "/") url = viewer.pageProtocol + url;
                else if (url[0] === "#" && url[2] === "/")
                    url = "#" + viewer.pageProtocol + url.slice(1);
            return url;
        },

        normalizeURL: function (url) {
            if (url[1] === "/" && url[0] === "/") url = viewer.pageProtocol + url;
            viewer.HLP.href = url;
            return viewer.HLP.href;
        },

        getBgUrl: function (str) {
            return /.*(url\(['"]?([^)]*?)['"]?\))/.exec(str)?.[1];
        },

        resolve: function (URL, rule, trg, nowait) {
            if (!trg || trg.IMGS_c) return false;
            if (trg.IMGS_c_resolved && typeof trg.IMGS_c_resolved.URL !== "string") return false;
            URL = URL.replace(rgxHash, "");
            if (cache.hasAlbum(URL)) {
                trg.IMGS_album = URL;
                URL = cache.getAlbum(URL);
                return URL[URL[0]][0];
            }
            var params, i;
            if (rule.rule) {
                params = rule;
                rule = params.rule;
            } else {
                params = {};
                i = 0;
                while (i < rule.$.length) params[i] = rule.$[i++];
                params.length = rule.$.length;
                delete rule.$;
                params.rule = rule;
            }
            if (cfg.sieve[rule.id].res === 1) rule.req_res = true;
            else if (rule.skip_resolve)
                if (typeof cfg.sieve[rule.id].res === "function") {
                    params.url = [URL];
                    viewer.onMessage({
                        cmd: "resolved",
                        id: viewer.resolving.push(trg) - 1,
                        m: false,
                        return_url: false,
                        params: params
                    });
                    return null;
                } else delete rule.skip_resolve;
            if (
                !cfg.hz.waitHide &&
                ((viewer.fireHide && viewer.state > 2) ||
                    viewer.state === 2 ||
                    (viewer.hideTime && Date.now() - viewer.hideTime < 200))
            )
                nowait = true;
            if (!viewer.resolve_delay) timers.clear("resolver");
            trg.IMGS_c_resolved = { URL: URL, params: params };
            timers.setTimeout(
                "resolver",
                function () {
                    Port.send({
                        cmd: "resolve",
                        url: URL,
                        params: params,
                        id: viewer.resolving.push(trg) - 1
                    });
                },
                viewer.resolve_delay || (nowait ? 50 : Math.max(50, cfg.hz.delay))
            );
            return null;
        },

        find: function (trg, x, y, srcOnly) {
            var i = 0,
                n = trg,
                ret = false,
                URL,
                rule,
                imgs,
                use_img,
                tmp_el,
                attrModNode;
            do {
                if (n.nodeType !== undefined) {
                    if (n.nodeType !== 1 || n === doc.body) break;
                    else if (n.localName !== "a") {
                        if (i < 4) continue;
                        else n = trg;
                    }
                }
                if (!n.href && n.localName === "a") {
                    if (n.href === "") viewer.listen_attr_changes(n);
                    break;
                }
                n.href ||= "";
                if (n instanceof win.HTMLElement) {
                    if (typeof x === "number" && typeof y === "number") {
                        tmp_el = getElementsFromPoint(x, y);
                        for (i = 0; i < 5; ++i) {
                            if (
                                !tmp_el[i] ||
                                tmp_el[i] === doc.body ||
                                /^(iframe|object|embed)$/i.test(tmp_el[i].localName)
                            )
                                break;

                            const src =
                                tmp_el[i].href ||
                                tmp_el[i].currentSrc ||
                                tmp_el[i].src ||
                                tmp_el[i].attributes?.src?.value ||
                                (tmp_el[i].style.backgroundImage.startsWith("url(") &&
                                    tmp_el[i].style.backgroundImage
                                        .slice(4, -1)
                                        .replace(/["']/g, ""));
                            if (!src) continue;
                            n.href ||= src;

                            var elRect = tmp_el[i].getBoundingClientRect();
                            if (
                                x >= elRect.left &&
                                x < elRect.right &&
                                y >= elRect.top &&
                                y < elRect.bottom
                            ) {
                                var trgRect = trg.getBoundingClientRect();
                                if (
                                    trgRect.left - 10 <= elRect.left &&
                                    trgRect.right + 10 >= elRect.right &&
                                    trgRect.top - 10 <= elRect.top &&
                                    trgRect.bottom + 10 >= elRect.bottom
                                )
                                    imgs = viewer.getImages(tmp_el[i], true);
                            }
                            if (viewer.TRG) viewer.TRG.IMGS_MEDIA = tmp_el[i];
                            break;
                        }
                    }
                    if (tmp_el) tmp_el = null;
                    attrModNode = n;
                } else {
                    if (n.getAttributeNS) {
                        tmp_el = n.getAttributeNS("http://www.w3.org/1999/xlink", "href");
                        if (!tmp_el) continue;
                        n = { href: tmp_el };
                    }
                    n.href = viewer.normalizeURL(n.href);
                }
                URL = n.href.replace(viewer.rgxHTTPs, "");
                if (imgs && (URL === imgs.imgSRC || URL === imgs.imgBG)) break;
                for (i = 0; (rule = cfg.sieve[i]); ++i) {
                    if (!(rule.link && rule.link.test(URL))) {
                        if (!rule.img) continue;
                        tmp_el = rule.img.test(URL);
                        if (tmp_el) use_img = true;
                        else continue;
                    }
                    if (rule.useimg && rule.img) {
                        if (!imgs) imgs = viewer.getImages(trg);
                        if (imgs) {
                            if (imgs.imgSRC && rule.img.test(imgs.imgSRC)) {
                                use_img = [i, false];
                                break;
                            }
                            if (imgs.imgBG) {
                                use_img = rule.img.test(imgs.imgBG);
                                if (use_img) {
                                    use_img = [i, use_img];
                                    break;
                                }
                            }
                        }
                    }

                    if (cfg.hz.debugRules) {
                        console.log(`Rule ${i} matched:`, {
                            url: URL,
                            element: trg,
                            image: imgs?.imgSRC || imgs?.imgBG
                        });
                    }

                    const urlToIgnore = URL || imgs?.imgSRC || imgs?.imgBG;
                    if (srcOnly) return urlToIgnore;
                    if (isUrlIgnored(urlToIgnore)) return false;

                    if (rule.res && (!tmp_el || (!rule.to && rule.url))) {
                        if (win.location.href.replace(rgxHash, "") === n.href.replace(rgxHash, ""))
                            break;
                        if (viewer.toFunction(rule, "url", true) === false) return 1;
                        if (typeof rule.url === "function") viewer.node = trg;
                        ret = rule.url ? URL.replace(rule[tmp_el ? "img" : "link"], rule.url) : URL;
                        ret = viewer.resolve(
                            viewer.httpPrepend(
                                ret || URL,
                                n.href.slice(0, n.href.length - URL.length)
                            ),
                            {
                                id: i,
                                $: [n.href].concat(
                                    (URL.match(rule[tmp_el ? "img" : "link"]) || []).slice(1)
                                ),
                                loop_param: tmp_el ? "img" : "link",
                                skip_resolve: ret === ""
                            },
                            trg.IMGS_TRG || trg
                        );
                    } else ret = viewer.replace(rule, URL, n.href, tmp_el ? "img" : "link", trg);
                    if (ret === 1) return 1;
                    else if (ret === 2) ret = false;
                    if (
                        typeof ret === "string" &&
                        n !== trg &&
                        /* access the attribute directly because src property could be missed in custom media elements (new reddit for example)
                        trg.hasAttribute("src") &&
                        trg.src.replace(/^https?:\/\//, "") === ret.replace(/^#?(https?:)?\/\//, "") */
                        trg.attributes?.src?.value?.replace(/^https?:\/\//, "") ===
                            ret.replace(/^#?(https?:)?\/\//, "")
                    )
                        ret = false;
                    break;
                }
                break;
            } while (++i < 5 && (n = n.parentNode));
            if (!ret && ret !== null) {
                imgs = viewer.getImages(trg) || imgs;
                if (imgs && (imgs.imgSRC || imgs.imgBG)) {
                    if (typeof use_img === "object") {
                        i = use_img[0];
                        use_img[0] = true;
                    } else {
                        i = 0;
                        use_img = [];
                    }
                    for (; (rule = cfg.sieve[i]); ++i) {
                        let mImg = "";
                        if (
                            use_img[0] ||
                            (rule.img &&
                                ((imgs.imgSRC &&
                                    rule.img.test(imgs.imgSRC) &&
                                    (mImg = imgs.imgSRC)) ||
                                    (imgs.imgBG &&
                                        (use_img[1] = rule.img.test(imgs.imgBG)) &&
                                        (mImg = imgs.imgBG))))
                        ) {
                            if (cfg.hz.debugRules) {
                                console.log(`Rule ${i} matched:`, { image: mImg, element: trg });
                            }
                            if (!use_img[1] && imgs.imgSRC) {
                                use_img = 1;
                                URL = imgs.imgSRC;
                                imgs = imgs.imgSRC_o;
                            } else {
                                use_img = 2;
                                URL = imgs.imgBG;
                                imgs = imgs.imgBG_o;
                            }
                            if (!rule.to && rule.res && rule.url) {
                                if (viewer.toFunction(rule, "url", true) === false) return 1;
                                if (typeof rule.url === "function") viewer.node = trg;
                                ret = URL.replace(rule.img, rule.url);
                                ret = viewer.resolve(
                                    viewer.httpPrepend(
                                        ret,
                                        imgs.slice(0, imgs.length - URL.length)
                                    ),
                                    {
                                        id: i,
                                        $: [imgs].concat((URL.match(rule.img) || []).slice(1)),
                                        loop_param: "img",
                                        skip_resolve: ret === ""
                                    },
                                    trg.IMGS_TRG || trg
                                );
                            } else ret = viewer.replace(rule, URL, imgs, "img", trg);
                            if (ret === 1) return 1;
                            else if (ret === 2) return false;
                            if (trg.nodeType === 1) {
                                attrModNode = trg;
                                if (cfg.hz.history) trg.IMGS_nohistory = true;
                            }
                            break;
                        }
                    }
                }
            }

            const urlToIgnore = URL || ret;
            if (srcOnly) return urlToIgnore;
            if (isUrlIgnored(urlToIgnore)) return false;

            if (rule && rule.loop && typeof ret === "string" && rule.loop & (use_img ? 2 : 1)) {
                if ((trg.nodeType !== 1 && ret === trg.href) || trg.IMGS_loop_count > 5)
                    return false;
                rule = ret;
                ret = viewer.find({
                    href: ret,
                    IMGS_TRG: trg.IMGS_TRG || trg,
                    IMGS_loop_count: 1 + (trg.IMGS_loop_count || 0)
                });
                if (ret) ret = Array.isArray(ret) ? ret.concat(rule) : [ret, rule];
                else if (ret !== null) ret = rule;
            }
            if (tmp_el === true) trg.IMGS_fallback_zoom = n.href;
            if (ret && (typeof ret === "string" || Array.isArray(ret))) {
                URL = /^https?:\/\//;
                URL = [
                    n && n.href && n.href.replace(URL, ""),
                    trg.nodeType === 1 &&
                        trg.src &&
                        trg.hasAttribute("src") &&
                        (trg.currentSrc || trg.src).replace(URL, "")
                ];
                if (typeof ret === "string") ret = [ret];
                for (i = 0; i < ret.length; ++i) {
                    var url = ret[i].replace(/^#?(https?:)?\/\//, "");
                    if (URL[1] === url) {
                        if (ret[i][0] === "#") {
                            use_img = ret = false;
                            break;
                        }
                    } else if (URL[0] === url) continue;
                    if (tmp_el === true) tmp_el = 1;
                    else if (tmp_el === 1) ret.splice(i--, 1);
                }
                if (!ret.length)
                    if (trg.IMGS_fallback_zoom) {
                        ret = trg.IMGS_fallback_zoom;
                        delete trg.IMGS_fallback_zoom;
                    } else ret = false;
                else if (ret.length === 1) ret = ret[0][0] === "#" ? ret[0].slice(1) : ret[0];
            }
            if (trg.nodeType !== 1) return ret;
            imgFallbackCheck: if (trg.localName === "img" && trg.hasAttribute("src")) {
                if (ret)
                    if (ret === (trg.currentSrc || trg.src) && (!n || !n.href || n !== trg))
                        use_img = ret = false;
                    else if (typeof use_img === "number") use_img = 3;
                if (rgxIsSVG.test(trg.currentSrc || trg.src)) break imgFallbackCheck;
                if (trg.parentNode.localName === "picture")
                    tmp_el = trg.parentNode.querySelectorAll("[srcset]");
                else if (trg.hasAttribute("srcset")) tmp_el = [trg];
                else tmp_el = [];
                rule = {
                    naturalWidth: trg.naturalWidth,
                    naturalHeight: trg.naturalHeight,
                    src: null
                };
                for (i = 0; i < tmp_el.length; ++i) {
                    URL = tmp_el[i]
                        .getAttribute("srcset")
                        .trim()
                        // split with ", ", to avoid issues with URIs containing commas
                        // .split(/\s*,\s*/);
                        .split(/,\s+/);
                    var j = URL.length;
                    while (j--) {
                        var srcItem = URL[j].trim().split(/\s+/);
                        if (srcItem.length !== 2) continue;
                        var descriptor = srcItem[1].slice(-1);
                        if (descriptor === "x")
                            srcItem[1] = trg.naturalWidth * srcItem[1].slice(0, -1);
                        else if (descriptor === "w") srcItem[1] = parseInt(srcItem[1], 10);
                        else continue;
                        if (srcItem[1] > rule.naturalWidth) {
                            rule.naturalWidth = srcItem[1];
                            viewer.HLP.href = srcItem[0];
                            rule.src = viewer.HLP.href;
                        }
                    }
                }
                if (rule.src && trg.naturalWidth > 0)
                    rule.naturalHeight *= rule.naturalWidth / trg.naturalWidth;
                if (rule.src && viewer.isEnlargeable(trg, rule)) rule = rule.src;
                else if (viewer.isEnlargeable(trg)) rule = trg.currentSrc || trg.src;
                else rule = null;
                var oParent = trg;
                i = 0;
                do {
                    if (oParent === doc.body || oParent.nodeType !== 1) break;
                    tmp_el = win.getComputedStyle(oParent);
                    if (tmp_el.position === "fixed") break;
                    if (i === 0) continue;
                    if (tmp_el.overflowY === "visible" && tmp_el.overflowX === "visible") continue;
                    switch (tmp_el.display) {
                        case "block":
                        case "inline-block":
                        case "flex":
                        case "inline-flex":
                        case "list-item":
                        case "table-caption":
                            break;
                        default:
                            continue;
                    }
                    if (rule) {
                        if (typeof rule !== "string") rule = null;
                        trg.IMGS_overflowParent = oParent;
                        break;
                    }
                    if (oParent.offsetWidth <= 32 || oParent.offsetHeight <= 32) continue;
                    if (!viewer.isEnlargeable(oParent, trg, true)) continue;
                    rule = trg.currentSrc || trg.src;
                    trg.IMGS_fallback_zoom = trg.IMGS_fallback_zoom
                        ? [trg.IMGS_fallback_zoom, rule]
                        : rule;
                    break;
                } while (++i < 5 && (oParent = oParent.parentNode));
                if (!rule) break imgFallbackCheck;
                attrModNode = trg;
                if (typeof ret === "object") {
                    if (trg.IMGS_fallback_zoom !== rule)
                        trg.IMGS_fallback_zoom = trg.IMGS_fallback_zoom
                            ? [trg.IMGS_fallback_zoom, rule]
                            : rule;
                } else if (ret) {
                    if (ret !== rule) ret = [ret, rule];
                } else {
                    ret = rule;
                    if (cfg.hz.history) trg.IMGS_nohistory = true;
                }
            }
            if (!ret && ret !== null) {
                if (attrModNode) viewer.listen_attr_changes(attrModNode);
                return ret;
            }
            if (use_img && imgs) {
                if (use_img === 2) trg.IMGS_thumb_ok = true;
                trg.IMGS_thumb = imgs;
            } else if (use_img === 3) trg.IMGS_thumb = true;
            tmp_el = n && n.href && n.localName === "a" ? (n.textContent || "").trim() : null;
            if (n && tmp_el === n.href) tmp_el = null;
            i = 0;
            n = trg;
            do {
                if (
                    n.IMGS_caption ||
                    (n.title && (!trg.hasAttribute("src") || trg.src !== n.title))
                )
                    trg.IMGS_caption = n.IMGS_caption || n.title;
                if (i === 0 && (isDisabled() || cfg.hz.actTrigger === "0")) trg.title = "";
                if (trg.IMGS_caption) break;
            } while (++i <= 5 && (n = n.parentNode) && n.nodeType === 1);
            if (!trg.IMGS_caption)
                if (trg.alt && trg.alt !== trg.src && trg.alt !== imgs) trg.IMGS_caption = trg.alt;
                else if (tmp_el /* && cfg.hz.capLinkText */) trg.IMGS_caption = tmp_el;
            if (trg.IMGS_caption)
                if (
                    /* (!cfg.hz.capLinkText && trg.IMGS_caption === tmp_el) || */ trg.IMGS_caption ===
                    trg.href
                )
                    delete trg.IMGS_caption;
                else viewer.prepareCaption(trg, trg.IMGS_caption);
            if (attrModNode) viewer.listen_attr_changes(attrModNode);
            return ret;
        }
    };
}
