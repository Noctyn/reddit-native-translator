// ==UserScript==
// @name         Reddit 原生翻译 (官方移动端接口 · 悬停 / 自动翻译)
// @name:en      Reddit Native Translator (Official Mobile API · Hover / Auto)
// @namespace    https://github.com/Noctyn/reddit-native-translator
// @homepageURL  https://github.com/Noctyn/reddit-native-translator
// @supportURL   https://github.com/Noctyn/reddit-native-translator/issues
// @updateURL    https://raw.githubusercontent.com/Noctyn/reddit-native-translator/main/reddit-mobile-translate.user.js
// @downloadURL  https://raw.githubusercontent.com/Noctyn/reddit-native-translator/main/reddit-mobile-translate.user.js
// @version      2.1.0
// @description  使用 Reddit 官方移动端 GraphQL 翻译接口（gql-fed.reddit.com）为网页版 Reddit（Shreddit & Old Reddit）提供帖子标题、正文与评论的悬停/自动翻译；默认双语对照、Reddit 原生融入排版、标题与图注分离渲染、本地持久化缓存，零第三方 API Key。
// @description:en Translate Reddit web posts and comments using Reddit's official Android GraphQL translation API (gql-fed.reddit.com). Hover or auto-translate with native/card/quote styles, bilingual/replace/original modes, and persistent LRU cache.
// @author       Noctyn
// @license      MIT
// @match        https://www.reddit.com/*
// @match        https://old.reddit.com/*
// @match        https://sh.reddit.com/*
// @match        https://new.reddit.com/*
// @exclude      https://www.reddit.com/auth/*
// @exclude      https://www.reddit.com/login*
// @exclude      https://www.reddit.com/register*
// @exclude      https://www.reddit.com/account/*
// @icon         https://www.redditstatic.com/desktop2x/img/favicon/favicon-32x32.png
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_addValueChangeListener
// @grant        window.onurlchange
// @connect      www.reddit.com
// @connect      gql-fed.reddit.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(() => {
  // src/constants.js
  var VERSION = typeof GM_info !== "undefined" && GM_info?.script?.version || (true ? "2.1.0" : "2.0.0");
  var rootEl = typeof document !== "undefined" ? document.documentElement : null;
  var API_CONFIG = Object.freeze({
    TOKEN_URL: "https://www.reddit.com/auth/v2/oauth/access-token/loid",
    GQL_URL: "https://gql-fed.reddit.com/",
    // 官方 Android 客户端公开 OAuth Client ID（无密钥的 Installed App Public Client）
    MOBILE_CLIENT_ID: "ohXpoqrZYub1kg",
    MOBILE_USER_AGENT: "Reddit/Version 2026.50.0/Build 2650001/Android 15",
    TOKEN_SCOPES: ["*", "email", "pii", "adsread", "adsedit"],
    PERSISTED_QUERIES: {
      TranslationsPosts: "d3bcb8b440dc70f88959ec19d8ff26921e1a1a18d8faab8f4e2a6b063c8ddd68",
      TranslationsComments: "d73e4cd30883f72d857e15eb38ee36dfe01d24cc2133a3a0173630508ff55ff5"
    },
    BATCH_DELAY_MS: 120,
    MAX_POSTS_PER_BATCH: 12,
    MAX_COMMENTS_PER_BATCH: 20,
    REQUEST_TIMEOUT_MS: 2e4
  });
  var SHREDDIT_POST_SEL = 'shreddit-post[id^="t3_"]';
  var SHREDDIT_COMMENT_SEL = 'shreddit-comment[thingid^="t1_"]';
  var OLD_POST_SEL = 'div.thing.link[data-fullname^="t3_"]';
  var OLD_COMMENT_SEL = 'div.thing.comment[data-fullname^="t1_"]';
  var OWN_SEL = ".rt-box, .rt-overlay, .rt-toast-host, .rt-expand-btn, .rt-inline-btn-wrap";
  var EASE = "cubic-bezier(.22, 1, .36, 1)";
  var CLAMP_HEIGHT = 260;
  var CFG_KEY = "rt_config_v2";
  var CACHE_KEY = "rt_cache_v2";
  var TOKEN_KEY = "rt_loid_token_v2";
  var DEVICE_ID_KEY = "rt_mobile_device_id_v2";
  var MODES = ["replace", "bilingual", "original"];
  var MODE_TO_VIEW = { replace: "translation", bilingual: "bilingual", original: "original" };
  var MOTION_LEVELS = ["off", "medium", "full"];
  var DEFAULTS = Object.freeze({
    style: "native",
    // 'native' 原生融入 | 'card' 柔和卡片 | 'quote' 引用线框
    postMode: "bilingual",
    // 帖子默认显示：'replace' 译文 | 'bilingual' 对照 | 'original' 原文
    commentMode: "bilingual",
    // 评论默认显示：'replace' 译文 | 'bilingual' 对照 | 'original' 原文
    delay: 200,
    // 悬停触发延迟 (ms)
    targetLang: "auto",
    // 'auto' = 跟随浏览器语言，否则指定官方支持的语种代码
    triggerKey: "none",
    // 'none' 直接悬停 | 'alt' | 'ctrl' | 'shift'
    skipSame: true,
    // 跳过已是目标语言的内容
    autoTranslate: false,
    // 自动翻译：滚动浏览时自动翻译视野内停留的帖子与评论
    autoScope: "all",
    // 'all' 信息流与详情页 | 'detail' 仅帖子详情页
    translateComments: true,
    // 是否翻译评论
    showInlineButton: false,
    // 是否在每条帖子/评论旁额外挂载轻量行内「译」按钮
    persistCache: true,
    // 持久化译文缓存 (最多 1000 条，有效期 3 天)
    compactHeader: false,
    // 紧凑顶栏：未悬停时淡化来源并隐藏视图切换控件
    motion: "full"
    // 动效档位：'off' 无动画 | 'medium' 中等 | 'full' 全动画
  });
  var BOOL_KEYS = [
    "skipSame",
    "autoTranslate",
    "translateComments",
    "showInlineButton",
    "persistCache",
    "compactHeader"
  ];
  var STYLE_OPTIONS = [
    ["native", "原生融入"],
    ["card", "柔和卡片"],
    ["quote", "引用线框"]
  ];
  var MODE_OPTIONS = [
    ["replace", "译文"],
    ["bilingual", "对照"],
    ["original", "原文"]
  ];
  var MOTION_OPTIONS = [
    ["off", "无动画"],
    ["medium", "中等"],
    ["full", "全动画"]
  ];
  var MOTION_LABELS = {
    off: "无动画",
    medium: "中等动画",
    full: "全动画"
  };
  var LANG_OPTIONS = [
    ["auto", "跟随浏览器语言"],
    ["zh-CN", "简体中文"],
    ["zh-TW", "繁體中文"],
    ["en", "English"],
    ["ja", "日本語"],
    ["fr", "Français"],
    ["de", "Deutsch"],
    ["es", "Español"],
    ["pt-BR", "Português (BR)"],
    ["it", "Italiano"],
    ["nl", "Nederlands"],
    ["pl", "Polski"],
    ["th", "ไทย"],
    ["hi", "हिन्दी"]
  ];
  var TRIGGER_OPTIONS = [
    ["none", "鼠标直接悬停"],
    ["alt", "按住 Alt + 悬停"],
    ["ctrl", "按住 Ctrl + 悬停"],
    ["shift", "按住 Shift + 悬停"]
  ];
  var AUTO_SCOPE_OPTIONS = [
    ["all", "信息流与详情页"],
    ["detail", "仅帖子详情页"]
  ];

  // src/config.js
  function readStore(key, fallback) {
    try {
      if (typeof GM_getValue === "function") return GM_getValue(key, fallback);
    } catch (_) {
    }
    try {
      const v = localStorage.getItem(key);
      return v !== null ? JSON.parse(v) : fallback;
    } catch (_) {
      return fallback;
    }
  }
  function writeStore(key, value) {
    try {
      if (typeof GM_setValue === "function") {
        GM_setValue(key, value);
        return;
      }
    } catch (_) {
    }
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
    }
  }
  function removeStore(key) {
    try {
      if (typeof GM_deleteValue === "function") {
        GM_deleteValue(key);
        return;
      }
    } catch (_) {
    }
    try {
      localStorage.removeItem(key);
    } catch (_) {
    }
  }
  var oneOf = (v, list, fallback) => list.includes(v) ? v : fallback;
  function normalizeMotion(v, fallback) {
    if (v === true) return "full";
    if (v === false) return "off";
    return oneOf(v, MOTION_LEVELS, fallback);
  }
  function sanitize(input) {
    const raw = {};
    if (input && typeof input === "object") {
      for (const [k, v] of Object.entries(input)) {
        if (v !== void 0 && v !== null) raw[k] = v;
      }
    }
    const c = { ...DEFAULTS, ...raw };
    const normalizedStyle = c.style === "minimal" ? "native" : c.style;
    c.style = oneOf(normalizedStyle, STYLE_OPTIONS.map((o) => o[0]), DEFAULTS.style);
    const legacyMode = oneOf(raw.mode, MODES, null);
    c.postMode = oneOf(raw.postMode, MODES, legacyMode || DEFAULTS.postMode);
    c.commentMode = oneOf(raw.commentMode, MODES, legacyMode || DEFAULTS.commentMode);
    const d = Number(c.delay);
    c.delay = Number.isFinite(d) ? Math.min(1e3, Math.max(0, Math.round(d))) : DEFAULTS.delay;
    c.targetLang = oneOf(c.targetLang, LANG_OPTIONS.map((o) => o[0]), DEFAULTS.targetLang);
    c.triggerKey = oneOf(c.triggerKey, TRIGGER_OPTIONS.map((o) => o[0]), DEFAULTS.triggerKey);
    c.autoScope = oneOf(c.autoScope, AUTO_SCOPE_OPTIONS.map((o) => o[0]), DEFAULTS.autoScope);
    c.motion = normalizeMotion(c.motion, DEFAULTS.motion);
    for (const k of BOOL_KEYS) c[k] = !!c[k];
    return c;
  }
  function loadConfig() {
    const saved = readStore(CFG_KEY, null);
    if (saved && typeof saved === "object") return sanitize(saved);
    const legacyLang = readStore("rt_target_lang", void 0);
    const legacyMode = readStore("rt_display_mode", void 0);
    const legacyAuto = readStore("rt_auto_translate", void 0);
    if (legacyLang !== void 0 || legacyMode !== void 0 || legacyAuto !== void 0) {
      return sanitize({
        targetLang: legacyLang,
        mode: legacyMode,
        autoTranslate: legacyAuto
      });
    }
    return sanitize(null);
  }
  var config = loadConfig();
  var saveConfig = () => writeStore(CFG_KEY, config);

  // src/dom.js
  var stopEvt = (e) => e.stopPropagation();
  var debounce = (fn, ms, maxWait) => {
    let t = 0;
    let lastCall = 0;
    return (...args) => {
      const now = Date.now();
      if (!lastCall) lastCall = now;
      clearTimeout(t);
      if (maxWait && now - lastCall >= maxWait) {
        lastCall = now;
        fn(...args);
      } else {
        t = setTimeout(() => {
          lastCall = 0;
          fn(...args);
        }, ms);
      }
    };
  };
  var isEditable = (t) => !!t && (t.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (/^on[A-Z]/.test(k)) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(typeof c === "object" && c.nodeType ? c : String(c));
    }
    return el;
  }
  var SVG_NS = "http://www.w3.org/2000/svg";
  var ICONS = {
    reddit: {
      viewBox: "0 0 24 24",
      filled: true,
      nodes: [
        ["path", {
          d: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm5.8 11.33c.02.16.03.33.03.5 0 2.55-2.97 4.62-6.63 4.62-3.66 0-6.63-2.07-6.63-4.62 0-.17.01-.34.03-.5a1.55 1.55 0 0 1-.82-1.36 1.56 1.56 0 0 1 2.66-1.1 7.6 7.6 0 0 1 4.18-1.31l.79-3.73a.35.35 0 0 1 .41-.27l2.63.56a1.1 1.1 0 1 1-.14.68l-2.31-.49-.68 3.24a7.56 7.56 0 0 1 4.07 1.32 1.56 1.56 0 1 1 1.41 2.46zM9.2 12.2a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2zm5.6 0a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2zm-5.26 3.57c.68.68 1.98.73 2.46.73.48 0 1.78-.05 2.46-.73a.34.34 0 0 0-.48-.48c-.44.44-1.38.59-1.98.59-.6 0-1.54-.15-1.98-.59a.34.34 0 1 0-.48.48z"
        }]
      ]
    },
    translate: {
      nodes: [
        ["path", { d: "m5 8 6 6" }],
        ["path", { d: "m4 14 6-6 2-3" }],
        ["path", { d: "M2 5h12" }],
        ["path", { d: "M7 2h1" }],
        ["path", { d: "m22 22-5-10-5 10" }],
        ["path", { d: "M14 18h6" }]
      ]
    },
    copy: {
      nodes: [
        ["rect", { width: 14, height: 14, x: 8, y: 8, rx: 2, ry: 2 }],
        ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }]
      ]
    },
    check: { nodes: [["path", { d: "M20 6 9 17l-5-5" }]] },
    refresh: {
      nodes: [
        ["path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" }],
        ["path", { d: "M21 3v5h-5" }],
        ["path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" }],
        ["path", { d: "M8 16H3v5" }]
      ]
    },
    settings: {
      nodes: [
        ["circle", { cx: 12, cy: 12, r: 3 }],
        ["path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" }]
      ]
    },
    close: { nodes: [["path", { d: "M18 6 6 18" }], ["path", { d: "m6 6 12 12" }]] },
    alert: {
      nodes: [
        ["circle", { cx: 12, cy: 12, r: 10 }],
        ["line", { x1: 12, x2: 12, y1: 8, y2: 12 }],
        ["line", { x1: 12, x2: 12.01, y1: 16, y2: 16 }]
      ]
    },
    zap: { nodes: [["polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" }]] },
    pause: {
      nodes: [
        ["rect", { x: 6, y: 4, width: 4, height: 16, rx: 1 }],
        ["rect", { x: 14, y: 4, width: 4, height: 16, rx: 1 }]
      ]
    }
  };
  function icon(name, size = 14) {
    const def = ICONS[name] || ICONS.translate;
    const svg = document.createElementNS(SVG_NS, "svg");
    const attrs = def.filled ? {
      viewBox: def.viewBox || "0 0 24 24",
      width: size,
      height: size,
      fill: "currentColor",
      "aria-hidden": "true",
      class: "rt-icon"
    } : {
      viewBox: def.viewBox || "0 0 24 24",
      width: size,
      height: size,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.9,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      class: "rt-icon"
    };
    for (const k in attrs) svg.setAttribute(k, attrs[k]);
    for (const [tag, a] of def.nodes) {
      const n = document.createElementNS(SVG_NS, tag);
      for (const k in a) n.setAttribute(k, a[k]);
      svg.appendChild(n);
    }
    return svg;
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
    }
    try {
      const ta = h("textarea", { style: "position:fixed;top:0;left:0;opacity:0" });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }
  function inViewport(el) {
    if (!el || typeof el.getBoundingClientRect !== "function") return false;
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
  }
  var isOldReddit = () => typeof location !== "undefined" && location.hostname === "old.reddit.com";
  var isDetailPage = () => typeof location !== "undefined" && /\/comments\/[a-z0-9]+/i.test(location.pathname);
  function copySlotAttribute(sourceEl, targetEl) {
    if (!sourceEl || !targetEl) return;
    const slotName = sourceEl.getAttribute?.("slot");
    if (slotName) targetEl.setAttribute("slot", slotName);
  }
  function generateUuidV4() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      const v = c === "x" ? r : r & 3 | 8;
      return v.toString(16);
    });
  }

  // src/theme.js
  var REDDIT_BLUE_LIGHT = { r: 0, g: 69, b: 172 };
  var REDDIT_BLUE_DARK = { r: 100, g: 162, b: 255 };
  var lastThemeAt = 0;
  var reducedMQ = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var motionLevel = () => reducedMQ.matches ? "off" : config.motion;
  var motionOn = () => motionLevel() !== "off";
  var motionFull = () => motionLevel() === "full";
  function parseRGB(str) {
    const m = (str || "").match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+%?))?/);
    if (!m) return null;
    let a = 1;
    if (m[4] !== void 0) a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  }
  function computeAccentContrast(r, g, b, theme) {
    const rgb = `${r}, ${g}, ${b}`;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const onAccent = lum > 0.68 ? "#0f1a1c" : "#ffffff";
    const inkRgb = theme === "light" && lum > 0.62 ? `${Math.round(r * 0.68)}, ${Math.round(g * 0.65)}, ${Math.round(b * 0.55)}` : rgb;
    return { rgb, onAccent, inkRgb };
  }
  function syncRootAttrs() {
    if (!rootEl) return;
    const set = (k, v) => {
      if (rootEl.dataset[k] !== v) rootEl.dataset[k] = v;
    };
    set("rtStyle", config.style);
    set("rtMotion", motionLevel());
    set("rtCompact", config.compactHeader ? "on" : "off");
    set("rtInlineBtn", config.showInlineButton ? "on" : "off");
  }
  function setRootVar(name, value) {
    if (rootEl && rootEl.style.getPropertyValue(name) !== value) {
      rootEl.style.setProperty(name, value);
    }
  }
  function detectTheme() {
    if (rootEl) {
      const cls = `${rootEl.className || ""} ${document.body?.className || ""}`;
      if (/\btheme-dark\b|\bdark-theme\b|\bdark\b/.test(cls)) return "dark";
      if (/\btheme-light\b|\blight-theme\b/.test(cls)) return "light";
    }
    if (document.body && typeof getComputedStyle === "function") {
      const bg = parseRGB(getComputedStyle(document.body).backgroundColor);
      if (bg && bg.a > 0) {
        const sum = bg.r + bg.g + bg.b;
        return sum > 380 ? "light" : sum < 42 ? "dark" : "dim";
      }
    }
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function refreshTheme(force = true) {
    if (!document.body || !rootEl) return;
    const now = Date.now();
    if (!force && now - lastThemeAt < 15e3) return;
    lastThemeAt = now;
    const theme = detectTheme();
    if (rootEl.dataset.rtTheme !== theme) rootEl.dataset.rtTheme = theme;
    syncRootAttrs();
    const base = theme === "light" ? REDDIT_BLUE_LIGHT : REDDIT_BLUE_DARK;
    const { rgb, onAccent, inkRgb } = computeAccentContrast(base.r, base.g, base.b, theme);
    setRootVar("--rt-accent-rgb", rgb);
    setRootVar("--rt-on-accent", onAccent);
    setRootVar("--rt-accent-ink-rgb", inkRgb);
  }
  function observeTheme() {
    const run = debounce(() => requestAnimationFrame(() => refreshTheme(true)), 120);
    if (rootEl) {
      new MutationObserver(run).observe(rootEl, { attributes: true, attributeFilter: ["class", "style"] });
    }
    if (document.body) {
      new MutationObserver(run).observe(document.body, { attributes: true, attributeFilter: ["class", "style"] });
    }
    try {
      reducedMQ.addEventListener?.("change", () => refreshTheme(true));
    } catch (_) {
    }
  }

  // src/styles/box.css
  var box_default = `:root {
    /* Reddit RPL 交互蓝（主交互）与品牌橙红（仅作点缀） */
    --rt-accent-rgb: 0, 69, 172;
    --rt-accent-ink-rgb: 0, 69, 172;
    --rt-on-accent: #ffffff;
    --rt-brand-orange: #ff4500;

    /* 中性色基础三元组（Old Reddit 及透明度计算兜底） */
    --rt-fg-rgb: 15, 26, 28;
    --rt-muted-rgb: 87, 111, 118;
    --rt-border-rgb: 229, 235, 238;
    --rt-line-rgb: 204, 214, 221;
    --rt-surface-rgb: 255, 255, 255;
    --rt-sub-surface-rgb: 246, 248, 249;
    --rt-danger-rgb: 217, 48, 37;
    --rt-success-rgb: 1, 135, 95;

    /* 语义色：优先复用 Shreddit 原生 CSS 变量，自动贴合 Reddit 当前皮肤 */
    --rt-fg: var(--color-neutral-content-strong, rgb(var(--rt-fg-rgb)));
    --rt-body-fg: var(--color-neutral-content, rgb(var(--rt-fg-rgb)));
    --rt-muted: var(--color-neutral-content-weak, rgb(var(--rt-muted-rgb)));
    --rt-surface: var(--color-neutral-background, rgb(var(--rt-surface-rgb)));
    --rt-surface-sub: var(--color-neutral-background-weak, rgb(var(--rt-sub-surface-rgb)));
    --rt-border: var(--color-neutral-border-weak, rgb(var(--rt-border-rgb)));
    --rt-hairline: rgba(var(--rt-fg-rgb), .09);
    --rt-hover-bg: var(--color-neutral-background-hover, rgba(var(--rt-fg-rgb), .06));
    --rt-pill-bg: var(--color-secondary-background, rgba(var(--rt-fg-rgb), .06));
    --rt-pill-hover: var(--color-secondary-background-hover, rgba(var(--rt-fg-rgb), .11));
    --rt-pill-active: rgb(var(--rt-surface-rgb));
    --rt-pill-shadow: 0 1px 2px rgba(15, 26, 28, .12), 0 0 0 1px rgba(15, 26, 28, .05);
    --rt-quote-line: rgba(var(--rt-muted-rgb), .42);
    --rt-quote-bg: rgba(var(--rt-fg-rgb), .028);

    --rt-backdrop: rgba(0, 0, 0, .48);
    --rt-dialog-shadow: 0 12px 32px rgba(15, 26, 28, .20), 0 0 0 1px rgba(15, 26, 28, .08);
    --rt-toast-bg: #131f23;
    --rt-toast-fg: #ffffff;
    --rt-toast-border: rgba(255, 255, 255, .10);

    --rt-font: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    --rt-ease: cubic-bezier(.22, 1, .36, 1);
    --rt-spring: cubic-bezier(.28, 1.28, .58, 1);
}

:root[data-rt-theme="dim"] {
    --rt-fg-rgb: 238, 241, 243;
    --rt-muted-rgb: 155, 168, 176;
    --rt-border-rgb: 46, 56, 62;
    --rt-line-rgb: 66, 78, 86;
    --rt-surface-rgb: 20, 26, 30;
    --rt-sub-surface-rgb: 28, 36, 41;
    --rt-danger-rgb: 255, 92, 92;
    --rt-success-rgb: 46, 204, 143;

    --rt-hairline: rgba(238, 241, 243, .10);
    --rt-pill-bg: rgba(238, 241, 243, .08);
    --rt-pill-hover: rgba(238, 241, 243, .14);
    --rt-pill-active: rgb(42, 52, 58);
    --rt-pill-shadow: 0 1px 2px rgba(0, 0, 0, .35);
    --rt-quote-line: rgba(155, 168, 176, .45);
    --rt-quote-bg: rgba(238, 241, 243, .035);

    --rt-backdrop: rgba(0, 0, 0, .58);
    --rt-dialog-shadow: 0 14px 36px rgba(0, 0, 0, .55), 0 0 0 1px rgba(255, 255, 255, .09);
    --rt-toast-bg: #223237;
    --rt-toast-fg: #eef1f3;
    --rt-toast-border: rgba(255, 255, 255, .12);
}

:root[data-rt-theme="dark"] {
    --rt-fg-rgb: 238, 241, 243;
    --rt-muted-rgb: 139, 162, 173;
    --rt-border-rgb: 38, 44, 48;
    --rt-line-rgb: 56, 65, 72;
    --rt-surface-rgb: 14, 17, 19;
    --rt-sub-surface-rgb: 24, 28, 31;
    --rt-danger-rgb: 255, 92, 92;
    --rt-success-rgb: 46, 204, 143;

    --rt-hairline: rgba(238, 241, 243, .10);
    --rt-pill-bg: rgba(238, 241, 243, .08);
    --rt-pill-hover: rgba(238, 241, 243, .14);
    --rt-pill-active: rgb(38, 45, 50);
    --rt-pill-shadow: 0 1px 2px rgba(0, 0, 0, .45);
    --rt-quote-line: rgba(139, 162, 173, .45);
    --rt-quote-bg: rgba(238, 241, 243, .035);

    --rt-backdrop: rgba(0, 0, 0, .66);
    --rt-dialog-shadow: 0 16px 40px rgba(0, 0, 0, .68), 0 0 0 1px rgba(255, 255, 255, .10);
    --rt-toast-bg: #1e2a30;
    --rt-toast-fg: #eef1f3;
    --rt-toast-border: rgba(255, 255, 255, .12);
}

/* 替换模式下隐藏原文节点 */
[data-rt-view="translation"],
.rt-preview-orig[data-rt-view="translation"] {
    display: none !important;
}

/* 可选行内「翻译」按钮：未开启时完全隐藏 */
:root[data-rt-inline-btn="off"] .rt-inline-btn-wrap {
    display: none !important;
}

.rt-inline-btn-wrap-post {
    position: relative;
    z-index: 3;
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    margin-left: 6px;
}

.rt-inline-btn-wrap-comment {
    position: relative;
    z-index: 3;
    display: flex;
    align-items: center;
    margin: 4px 0 2px;
}

.rt-old-li {
    display: inline-block;
}

/* Reddit button-plain 风格行内按钮 */
.rt-inline-btn {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px;
    border-radius: 9999px;
    background: var(--rt-pill-bg);
    color: var(--rt-muted);
    font: 600 12px/16px var(--rt-font);
    cursor: pointer;
    user-select: none;
    transition: background-color .15s ease, color .15s ease;
}

.rt-inline-btn:hover {
    background: var(--rt-pill-hover);
    color: var(--rt-fg);
}

/* 长译文折叠与渐变遮罩 */
.rt-clamped {
    max-height: 260px !important;
    overflow: hidden !important;
    position: relative !important;
    -webkit-mask-image: linear-gradient(180deg, #000 72%, transparent 100%) !important;
    mask-image: linear-gradient(180deg, #000 72%, transparent 100%) !important;
}

.rt-expand-btn {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
    font-size: 12px;
    line-height: 16px;
    font-weight: 600;
    color: var(--rt-muted);
    padding: 4px 10px;
    margin: 4px 0 2px;
    border-radius: 9999px;
    background: var(--rt-pill-bg);
    user-select: none;
    transition: background-color .15s ease, color .15s ease;
}

.rt-expand-btn:hover {
    background: var(--rt-pill-hover);
    color: var(--rt-fg);
}

.rt-box[data-view="original"] .rt-trans-expand-btn {
    display: none;
}

/* =====================================================================
 * 译文容器（z-index 确保盖过 Shreddit 信息流整卡覆盖链接）
 * ===================================================================== */
.rt-box {
    display: block;
    position: relative;
    z-index: 3;
    isolation: isolate;
    box-sizing: border-box;
    margin: 6px 0 4px;
    border: 1px solid transparent;
    background-color: transparent;
    contain: layout style;
    color: var(--rt-body-fg);
    font-family: var(--rt-ff, var(--rt-font));
    text-align: left;
    transition: background-color .22s var(--rt-ease), border-color .22s var(--rt-ease),
        padding .22s var(--rt-ease), margin .22s var(--rt-ease);
}

.rt-box[data-view="translation"] {
    margin-top: 2px;
}

/* 评论内容器更紧凑贴合 Reddit 回复流 */
.rt-box-comment {
    margin: 6px 0 2px;
}

/* 帖子正文/图注分离译文框：紧跟原正文下方，无冗余顶栏 */
.rt-box-body {
    margin: 6px 0 4px;
}
.rt-box-body .rt-body-wrap {
    margin-top: 0;
}
.rt-box-body[data-view="original"] {
    display: none !important;
}

/* ---------------------------------------------------------------------
 * 外观 1（默认）：原生融入（native）
 * 无左侧竖条，避免与 Reddit 评论折叠引导线冲突；纯靠字号层次与极淡分割线区分
 * --------------------------------------------------------------------- */
:root:not([data-rt-style]) .rt-box,
:root[data-rt-style="native"] .rt-box {
    padding: 6px 0 2px;
    border-radius: 0;
    border-top: 1px solid var(--rt-hairline);
}

:root:not([data-rt-style]) .rt-box[data-view="translation"],
:root[data-rt-style="native"] .rt-box[data-view="translation"] {
    padding-top: 2px;
    border-top-color: transparent;
}

:root:not([data-rt-style]) .rt-box[data-view="original"],
:root[data-rt-style="native"] .rt-box[data-view="original"] {
    padding: 3px 0 1px;
    border-top-color: transparent;
}

:root:not([data-rt-style]) .rt-box-body,
:root[data-rt-style="native"] .rt-box-body {
    padding: 6px 0 2px;
    border-top: 1px dashed var(--rt-hairline);
}

:root:not([data-rt-style]) .rt-box-body[data-view="translation"],
:root[data-rt-style="native"] .rt-box-body[data-view="translation"] {
    padding-top: 0;
    border-top-color: transparent;
}

/* ---------------------------------------------------------------------
 * 外观 2：柔和卡片（card）
 * 贴合 Reddit 次级表面卡片（12px 圆角、柔和灰底与极细描边）
 * --------------------------------------------------------------------- */
:root[data-rt-style="card"] .rt-box {
    padding: 8px 12px 10px;
    border-radius: 12px;
    border-color: var(--rt-border);
    background-color: var(--rt-surface-sub);
}

:root[data-rt-style="card"] .rt-box:hover {
    border-color: rgba(var(--rt-fg-rgb), .18);
}

:root[data-rt-style="card"] .rt-box[data-state="loading"] {
    overflow: hidden;
}

:root[data-rt-style="card"] .rt-box[data-state="loading"]::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 1;
    pointer-events: none;
    background: linear-gradient(105deg, transparent 25%, rgba(var(--rt-fg-rgb), .045) 50%, transparent 75%);
    transform: translateX(-100%);
    animation: rt-card-sheen 1.8s var(--rt-ease) infinite;
}

:root[data-rt-style="card"] .rt-box[data-view="original"] {
    padding: 5px 10px;
    background-color: transparent;
    border-color: var(--rt-hairline);
}

/* ---------------------------------------------------------------------
 * 外观 3：引用线框（quote）
 * 贴合 Reddit Markdown 引用风格：中性石板灰细线 + 极轻底衬
 * --------------------------------------------------------------------- */
:root[data-rt-style="quote"] .rt-box {
    padding: 6px 10px 7px 12px;
    border-radius: 0 8px 8px 0;
    border-left: 2.5px solid var(--rt-quote-line);
    background-color: var(--rt-quote-bg);
}

:root[data-rt-style="quote"] .rt-box:hover {
    border-left-color: rgba(var(--rt-accent-rgb), .65);
}

:root[data-rt-style="quote"] .rt-box[data-state="loading"] {
    animation: rt-quote-pulse 1.5s ease-in-out infinite;
}

:root[data-rt-style="quote"] .rt-box[data-view="original"] {
    padding: 3px 8px 3px 10px;
    background-color: transparent;
}

/* 状态反馈色 */
.rt-box[data-state="error"] {
    animation: rt-shake .36s ease;
}
:root[data-rt-style="card"] .rt-box[data-state="error"] {
    border-color: rgba(var(--rt-danger-rgb), .42);
}
:root[data-rt-style="quote"] .rt-box[data-state="error"] {
    border-left-color: rgb(var(--rt-danger-rgb));
}
:root[data-rt-style="card"] .rt-box[data-state="same"] {
    border-color: rgba(var(--rt-success-rgb), .38);
}
:root[data-rt-style="quote"] .rt-box[data-state="same"] {
    border-left-color: rgb(var(--rt-success-rgb));
}

/* =====================================================================
 * 顶栏（低调克制的 Reddit 原生元信息栏）
 * ===================================================================== */
.rt-head {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    justify-content: space-between;
    gap: 6px;
    min-height: 22px;
    font-family: var(--rt-font);
    font-size: 12px;
    line-height: 16px;
    color: var(--rt-muted);
    user-select: none;
}

.rt-brand {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    color: var(--rt-muted);
}

.rt-brand .rt-icon {
    flex: none;
    color: var(--rt-muted);
    opacity: .88;
}

.rt-brand-name {
    font-weight: 500;
    white-space: nowrap;
    color: var(--rt-muted);
}

.rt-lang {
    flex: 0 1 auto;
    min-width: 0;
    font-size: 12px;
    font-weight: 400;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--rt-muted);
    opacity: .85;
}

.rt-box[data-state="loading"] .rt-brand .rt-icon {
    animation: rt-pulse 1.2s ease-in-out infinite;
}
.rt-box[data-state="error"] .rt-brand,
.rt-box[data-state="error"] .rt-brand .rt-icon {
    color: rgb(var(--rt-danger-rgb));
    opacity: 1;
}
.rt-box[data-state="same"] .rt-brand .rt-icon {
    color: rgb(var(--rt-success-rgb));
    opacity: 1;
}
.rt-box[data-state="same"] .rt-brand .rt-icon path {
    animation: rt-draw .45s .08s var(--rt-ease) both;
}
.rt-grow { flex: 1 1 auto; }

/* 悬停快捷工具（Reddit 中性圆形 plain 按钮） */
.rt-tools {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex: 0 0 auto;
    max-width: 0;
    overflow: hidden;
    margin-right: 0;
    pointer-events: none;
    transition: max-width .22s var(--rt-ease), margin-right .22s var(--rt-ease);
}

.rt-box:hover .rt-tools,
.rt-box:focus-within .rt-tools {
    max-width: 82px;
    margin-right: 2px;
    pointer-events: auto;
}

.rt-ibtn {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 9999px;
    cursor: pointer;
    color: var(--rt-muted);
}

.rt-tools .rt-ibtn {
    opacity: 0;
    transform: translateX(4px);
    transition: opacity .18s ease, transform .22s var(--rt-ease), background-color .14s ease, color .14s ease;
}

.rt-box:hover .rt-tools .rt-ibtn,
.rt-box:focus-within .rt-tools .rt-ibtn { opacity: 1; transform: none; }
.rt-box:hover .rt-tools .rt-ibtn:nth-child(2),
.rt-box:focus-within .rt-tools .rt-ibtn:nth-child(2) { transition-delay: .03s, .03s, 0s, 0s; }
.rt-box:hover .rt-tools .rt-ibtn:nth-child(3),
.rt-box:focus-within .rt-tools .rt-ibtn:nth-child(3) { transition-delay: .06s, .06s, 0s, 0s; }

@media (hover: none) {
    .rt-tools { max-width: 82px; margin-right: 2px; pointer-events: auto; }
    .rt-tools .rt-ibtn { opacity: .85; transform: none; }
}

.rt-ibtn:hover {
    background-color: var(--rt-hover-bg);
    color: var(--rt-fg);
}
.rt-ibtn:active { transform: scale(.92); }
.rt-ibtn .rt-icon { transition: transform .35s var(--rt-ease); }
.rt-ibtn[data-act="refresh"]:hover .rt-icon { transform: rotate(180deg); }
.rt-ibtn[data-act="cfg"]:hover .rt-icon { transform: rotate(45deg); }
.rt-ibtn.rt-ok { color: rgb(var(--rt-success-rgb)) !important; animation: rt-pop .36s var(--rt-spring); }

/* 译文 / 对照 / 原文 柔和中性分段切换（贴合 Reddit 按钮质感） */
.rt-tabs {
    position: relative;
    display: inline-grid;
    grid-template-columns: repeat(3, 34px);
    padding: 2px;
    border-radius: 9999px;
    background: var(--rt-pill-bg);
    flex: 0 0 auto;
    margin-left: auto;
}

.rt-tab-ind {
    position: absolute;
    top: 2px;
    bottom: 2px;
    left: 2px;
    width: 34px;
    border-radius: 9999px;
    background: var(--rt-pill-active);
    box-shadow: var(--rt-pill-shadow);
    transform: translateX(calc(var(--rt-i, 0) * 34px));
    transition: transform .26s var(--rt-ease);
}

.rt-tab {
    all: unset;
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    cursor: pointer;
    text-align: center;
    padding: 1px 0;
    border-radius: 9999px;
    font-size: 11px;
    line-height: 16px;
    font-weight: 500;
    color: var(--rt-muted);
    transition: color .16s ease;
}

.rt-tab:hover { color: var(--rt-fg); }
.rt-tab[aria-pressed="true"] {
    color: var(--rt-fg);
    font-weight: 600;
}

.rt-retry-link {
    all: unset;
    cursor: pointer;
    font-size: 12px;
    font-weight: 600;
    padding: 2px 10px;
    border-radius: 9999px;
    color: var(--rt-fg);
    background: var(--rt-pill-bg);
    transition: background-color .15s ease;
}
.rt-retry-link:hover { background: var(--rt-pill-hover); }
.rt-retry-link:active { transform: scale(.96); }

/* 紧凑控制栏模式 */
:root[data-rt-compact="on"] .rt-box[data-state="done"]:not([data-view="original"]) .rt-head {
    min-height: 18px;
}
:root[data-rt-compact="on"] .rt-box[data-state="done"]:not([data-view="original"]) .rt-brand {
    opacity: .58;
    transition: opacity .18s ease;
}
:root[data-rt-compact="on"] .rt-box[data-state="done"]:not([data-view="original"]) .rt-tabs {
    opacity: 0;
    pointer-events: none;
    transition: opacity .18s ease;
}
:root[data-rt-compact="on"] .rt-box[data-state="done"]:hover .rt-brand,
:root[data-rt-compact="on"] .rt-box[data-state="done"]:focus-within .rt-brand,
:root[data-rt-compact="on"] .rt-box[data-state="done"]:hover .rt-tabs,
:root[data-rt-compact="on"] .rt-box[data-state="done"]:focus-within .rt-tabs {
    opacity: 1;
    pointer-events: auto;
}
@media (hover: none) {
    :root[data-rt-compact="on"] .rt-box[data-state="done"]:not([data-view="original"]) .rt-tabs {
        opacity: .9;
        pointer-events: auto;
    }
}

/* =====================================================================
 * 译文正文与 Markdown 排版（贴合 Reddit Shreddit 字体层次）
 * ===================================================================== */
.rt-body-wrap {
    display: grid;
    grid-template-rows: 1fr;
    margin-top: 4px;
    transition: grid-template-rows .26s var(--rt-ease), opacity .2s ease, margin .26s var(--rt-ease);
}

.rt-body-clip { min-height: 0; overflow: hidden; }
.rt-box[data-view="original"] .rt-body-wrap { grid-template-rows: 0fr; opacity: 0; margin-top: 0; }
.rt-box[data-view="original"] .rt-body-clip { visibility: hidden; transition: visibility 0s .26s; }

.rt-body {
    font-size: var(--rt-fs, 14px);
    line-height: 1.54;
    color: var(--rt-body-fg);
    overflow-wrap: anywhere;
    word-break: break-word;
    user-select: text;
    -webkit-user-select: text;
    cursor: auto;
    animation: rt-text-in .3s var(--rt-ease) both;
}

.rt-trans-title {
    font-size: var(--rt-title-fs, 18px);
    line-height: 1.34;
    font-weight: 600;
    color: var(--rt-fg);
    margin-bottom: 4px;
    letter-spacing: -.005em;
}

.rt-trans-title:last-child { margin-bottom: 0; }

.rt-trans-title-link {
    color: inherit !important;
    text-decoration: none;
}

.rt-trans-title-link:hover { text-decoration: underline; }

.rt-trans-md { margin-top: 4px; }
.rt-box-body .rt-trans-md { margin-top: 0; }
.rt-paragraph { margin: 0 0 8px; }
.rt-paragraph:last-child { margin-bottom: 0; }

.rt-heading {
    margin: 10px 0 6px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--rt-fg);
}

.rt-blockquote {
    margin: 6px 0;
    padding: 2px 10px;
    border-left: 2px solid var(--rt-quote-line);
    color: var(--rt-muted);
}

.rt-list {
    margin: 5px 0 8px 20px;
    padding: 0;
}

.rt-code-block {
    margin: 6px 0;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--rt-pill-bg);
    overflow-x: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12.5px;
    line-height: 1.5;
}

.rt-inline-code {
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--rt-pill-bg);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: .9em;
}

.rt-entity {
    color: rgb(var(--rt-accent-ink-rgb, var(--rt-accent-rgb)));
    text-decoration: none;
}
.rt-entity:hover { text-decoration: underline; }

.rt-spoiler {
    background: currentColor;
    border-radius: 3px;
    padding: 0 4px;
    cursor: pointer;
    user-select: none;
}
.rt-spoiler-revealed {
    background: var(--rt-pill-bg);
    user-select: text;
}

.rt-hr {
    border: none;
    border-top: 1px solid var(--rt-border);
    margin: 10px 0;
}

/* =====================================================================
 * Reddit 原生 Snackbar 风格 Toast 通知
 * ===================================================================== */
.rt-toast-host {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    z-index: 2147483001;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
}

@media (max-width: 700px) {
    .rt-toast-host { bottom: calc(72px + env(safe-area-inset-bottom, 0px)); }
}

.rt-toast {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: min(92vw, 500px);
    padding: 10px 16px;
    border-radius: 12px;
    background: var(--rt-toast-bg);
    color: var(--rt-toast-fg);
    border: 1px solid var(--rt-toast-border);
    font: 600 13.5px/18px var(--rt-font);
    box-shadow: 0 8px 24px rgba(0, 0, 0, .28);
    animation: rt-toast-in .3s var(--rt-ease);
}

.rt-toast .rt-icon { flex: none; color: var(--rt-brand-orange); }
.rt-toast[data-kind="off"] .rt-icon { color: #8ba2ad; }
.rt-toast[data-kind="warn"] .rt-icon { color: #ff6b6b; }
.rt-toast.rt-out { animation: rt-toast-out .22s ease-in forwards; }
`;

  // src/styles/loading.css
  var loading_default = '/* 加载中三点渐隐 + Reddit 原生中性骨架屏 */\n.rt-dots { display: inline-flex; gap: 3px; margin-left: 2px; }\n.rt-dots i {\n    width: 3px;\n    height: 3px;\n    border-radius: 50%;\n    background: var(--rt-muted);\n    animation: rt-dot-fade 1.2s ease-in-out infinite;\n}\n.rt-dots i:nth-child(2) { animation-delay: .18s; }\n.rt-dots i:nth-child(3) { animation-delay: .36s; }\n\n.rt-skel { display: grid; gap: 7px; margin: 7px 0 3px; }\n.rt-skel i {\n    position: relative;\n    display: block;\n    height: 10px;\n    width: 100%;\n    overflow: hidden;\n    border-radius: 5px;\n    background: rgba(var(--rt-fg-rgb), .07);\n}\n.rt-skel i::after {\n    content: "";\n    position: absolute;\n    inset: 0;\n    background: linear-gradient(90deg, transparent 0%, rgba(var(--rt-fg-rgb), .10) 50%, transparent 100%);\n    transform: translateX(-100%);\n    animation: rt-shimmer 1.5s ease-in-out infinite;\n}\n.rt-skel i:nth-child(2n):not(:last-child) { width: 88%; }\n.rt-skel i:last-child:not(:first-child) { width: 54%; }\n\n/* 外观 1（默认）：原生融入 —— 轻薄克制的骨架线条 */\n:root:not([data-rt-style]) .rt-skel,\n:root[data-rt-style="native"] .rt-skel {\n    gap: 8px;\n    margin: 6px 0 2px;\n}\n:root:not([data-rt-style]) .rt-skel i,\n:root[data-rt-style="native"] .rt-skel i {\n    height: 9px;\n    width: 94%;\n    border-radius: 4px;\n    background: rgba(var(--rt-fg-rgb), .065);\n}\n:root:not([data-rt-style]) .rt-skel i:nth-child(2n):not(:last-child),\n:root[data-rt-style="native"] .rt-skel i:nth-child(2n):not(:last-child) { width: 80%; }\n:root:not([data-rt-style]) .rt-skel i:last-child:not(:first-child),\n:root[data-rt-style="native"] .rt-skel i:last-child:not(:first-child) { width: 48%; }\n:root:not([data-rt-style]) .rt-skel i:nth-child(2)::after,\n:root[data-rt-style="native"] .rt-skel i:nth-child(2)::after { animation-delay: .10s; }\n:root:not([data-rt-style]) .rt-skel i:nth-child(3)::after,\n:root[data-rt-style="native"] .rt-skel i:nth-child(3)::after { animation-delay: .20s; }\n\n/* 外观 2：柔和卡片 */\n:root[data-rt-style="card"] .rt-skel { gap: 8px; margin: 8px 0 2px; }\n:root[data-rt-style="card"] .rt-skel i {\n    height: 11px;\n    border-radius: 6px;\n    background: rgba(var(--rt-fg-rgb), .075);\n}\n:root[data-rt-style="card"] .rt-skel i::after { animation-duration: 1.55s; }\n:root[data-rt-style="card"] .rt-skel i:nth-child(2)::after { animation-delay: .09s; }\n:root[data-rt-style="card"] .rt-skel i:nth-child(3)::after { animation-delay: .18s; }\n\n/* 外观 3：引用线框 */\n:root[data-rt-style="quote"] .rt-skel i {\n    height: 9px;\n    border-radius: 4px;\n    background: rgba(var(--rt-fg-rgb), .07);\n}\n:root[data-rt-style="quote"] .rt-skel i:nth-child(2)::after { animation-delay: .08s; }\n:root[data-rt-style="quote"] .rt-skel i:nth-child(3)::after { animation-delay: .16s; }\n';

  // src/styles/panel.css
  var panel_default = `/* =====================================================================
 * Reddit 原生弹窗风格设置面板（仿 <rpl-modal-card> + 胶囊标签页）
 * ===================================================================== */
.rt-overlay {
    position: fixed;
    inset: 0;
    z-index: 2147483000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--rt-backdrop);
    animation: rt-fade .18s ease-out;
}

.rt-overlay.rt-closing { animation: rt-fade-out .16s ease-in forwards; }

.rt-panel {
    box-sizing: border-box;
    width: min(520px, 100%);
    height: min(86vh, 680px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: 16px;
    background: var(--rt-surface);
    color: var(--rt-fg);
    color-scheme: light;
    font-family: var(--rt-font);
    font-size: 14px;
    line-height: 20px;
    box-shadow: var(--rt-dialog-shadow);
    animation: rt-panel-in .26s var(--rt-ease);
}

.rt-overlay.rt-closing .rt-panel { animation: rt-panel-out .16s ease-in forwards; }
:root[data-rt-theme="dim"] .rt-panel,
:root[data-rt-theme="dark"] .rt-panel { color-scheme: dark; }
.rt-panel *, .rt-panel *::before, .rt-panel *::after { box-sizing: border-box; }

/* 顶栏：标题居左，圆形关闭按钮居右 */
.rt-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 16px 10px 20px;
    flex: none;
}

.rt-panel-head-left {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
}

.rt-panel-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: 9999px;
    background: rgba(255, 69, 0, .12);
    color: var(--rt-brand-orange);
    flex: none;
}

.rt-panel-title {
    font-size: 18px;
    line-height: 24px;
    font-weight: 700;
    color: var(--rt-fg);
    letter-spacing: -.01em;
}

.rt-close-btn {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 9999px;
    cursor: pointer;
    background: var(--rt-pill-bg);
    color: var(--rt-fg);
    transition: background-color .15s ease;
}
.rt-close-btn:hover { background: var(--rt-pill-hover); }
.rt-close-btn:active { transform: scale(.94); }

/* Reddit 风格胶囊分页标签栏 */
.rt-ptabs {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 20px 12px;
    flex: none;
    border-bottom: 1px solid var(--rt-border);
    transition: box-shadow .2s ease;
}
.rt-ptabs.rt-scrolled {
    box-shadow: 0 6px 12px -10px rgba(0, 0, 0, .35);
}

.rt-ptab {
    all: unset;
    box-sizing: border-box;
    cursor: pointer;
    padding: 6px 14px;
    border-radius: 9999px;
    font-size: 13.5px;
    line-height: 18px;
    font-weight: 600;
    color: var(--rt-muted);
    transition: background-color .15s ease, color .15s ease;
}
.rt-ptab:hover {
    background: var(--rt-hover-bg);
    color: var(--rt-fg);
}
.rt-ptab[aria-selected="true"] {
    background: var(--rt-pill-hover);
    color: var(--rt-fg);
    font-weight: 700;
}

.rt-panel-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 4px 0 8px;
    scrollbar-width: thin;
    scrollbar-color: rgba(var(--rt-muted-rgb), .42) transparent;
}
.rt-page[hidden] { display: none; }
.rt-page > * {
    animation: rt-row-in .24s var(--rt-ease) both;
    animation-delay: calc(var(--rt-d, 0) * 18ms);
}

/* Reddit 设置页分组小标题（简洁无装饰圆点） */
.rt-sec {
    padding: 14px 20px 4px;
    font-size: 12px;
    line-height: 16px;
    font-weight: 700;
    letter-spacing: .04em;
    color: var(--rt-muted);
}

/* 模拟 Reddit 帖子实时预览框 */
.rt-preview {
    margin: 12px 20px 4px;
    padding: 12px 14px;
    border-radius: 12px;
    border: 1px solid var(--rt-border);
    background: var(--rt-surface);
}
.rt-preview-label {
    margin-bottom: 6px;
    font-size: 11px;
    line-height: 14px;
    font-weight: 700;
    letter-spacing: .04em;
    color: var(--rt-muted);
}
.rt-preview-meta {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-bottom: 4px;
    font-size: 12px;
    line-height: 16px;
    color: var(--rt-muted);
}
.rt-preview-sub {
    font-weight: 700;
    color: var(--rt-fg);
}
.rt-preview-orig {
    font-size: 16px;
    line-height: 22px;
    font-weight: 600;
    color: var(--rt-fg);
}
.rt-preview .rt-trans-title {
    font-size: 16px;
}

.rt-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 20px;
    transition: background-color .14s ease, opacity .2s ease;
}
.rt-row:hover { background-color: var(--rt-hover-bg); }
.rt-row[data-disabled="true"] { opacity: .42; pointer-events: none; }
.rt-divider { height: 1px; background-color: var(--rt-border); margin: 6px 20px 2px; }
.rt-row-info { min-width: 0; flex: 1 1 auto; }
.rt-row-title { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--rt-fg); }
.rt-row-desc { font-size: 12.5px; line-height: 17px; color: var(--rt-muted); margin-top: 2px; }

/* 快捷键速查 */
.rt-keys { display: grid; gap: 8px; padding: 6px 20px 10px; }
.rt-keys > div {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13.5px;
    color: var(--rt-fg);
}
.rt-kbd {
    display: inline-block;
    min-width: 22px;
    padding: 1px 6px;
    margin-left: 4px;
    border: 1px solid var(--rt-border);
    border-bottom-width: 2px;
    border-radius: 6px;
    background: var(--rt-surface-sub);
    color: var(--rt-fg);
    font: 600 11.5px/17px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    text-align: center;
}

.rt-panel-foot {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    padding: 12px 20px;
    border-top: 1px solid var(--rt-border);
    font-size: 12.5px;
    color: var(--rt-muted);
}
.rt-foot-actions { display: inline-flex; flex-wrap: wrap; gap: 8px; }

/* 中性悬浮滑块分段控件 */
.rt-seg {
    position: relative;
    display: inline-grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    flex: none;
    padding: 2px;
    border-radius: 9999px;
    background: var(--rt-pill-bg);
}
.rt-seg-thumb {
    position: absolute;
    top: 2px;
    bottom: 2px;
    left: 2px;
    width: calc((100% - 4px) / var(--n, 2));
    border-radius: 9999px;
    background: var(--rt-pill-active);
    box-shadow: var(--rt-pill-shadow);
    transform: translateX(calc(var(--i, 0) * 100%));
    transition: transform .26s var(--rt-ease);
}
.rt-seg button {
    all: unset;
    position: relative;
    z-index: 1;
    cursor: pointer;
    text-align: center;
    padding: 4px 11px;
    border-radius: 9999px;
    font-size: 12.5px;
    line-height: 16px;
    font-weight: 500;
    white-space: nowrap;
    color: var(--rt-muted);
    transition: color .16s ease;
}
.rt-seg button:hover { color: var(--rt-fg); }
.rt-seg button[aria-pressed="true"] {
    color: var(--rt-fg);
    font-weight: 600;
}

.rt-select {
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
    min-width: 152px;
    padding: 6px 28px 6px 12px;
    border: 1px solid var(--rt-border);
    border-radius: 10px;
    background: var(--rt-surface-sub) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23576f76' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 8px center;
    color: var(--rt-fg);
    font: inherit;
    font-size: 13.5px;
    transition: border-color .15s ease, background-color .15s ease;
}
.rt-select:hover { border-color: rgba(var(--rt-fg-rgb), .28); }
.rt-select:focus-visible { outline: 2px solid rgb(var(--rt-accent-rgb)); outline-offset: -1px; }

.rt-range-wrap { display: flex; align-items: center; gap: 8px; }
.rt-range { width: 110px; accent-color: rgb(var(--rt-accent-rgb)); cursor: pointer; }
.rt-range-val {
    min-width: 46px;
    text-align: right;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    color: var(--rt-muted);
}

/* Reddit RPL 蓝色切换开关 */
.rt-switch {
    all: unset;
    box-sizing: border-box;
    position: relative;
    flex: none;
    width: 40px;
    height: 24px;
    border-radius: 9999px;
    cursor: pointer;
    background-color: rgba(var(--rt-muted-rgb), .42);
    transition: background-color .2s ease;
}
.rt-switch::after {
    content: "";
    position: absolute;
    top: 3px;
    left: 3px;
    width: 18px;
    height: 18px;
    border-radius: 9999px;
    background: #ffffff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, .28);
    transition: transform .24s var(--rt-ease), width .16s ease;
}
.rt-switch:active::after { width: 22px; }
.rt-switch[aria-checked="true"] { background-color: rgb(var(--rt-accent-rgb)); }
.rt-switch[aria-checked="true"]::after { transform: translateX(16px); }
.rt-switch[aria-checked="true"]:active::after { transform: translateX(12px); }

/* Reddit 次级胶囊按钮 */
.rt-pill-btn {
    all: unset;
    cursor: pointer;
    padding: 6px 14px;
    border-radius: 9999px;
    background: var(--rt-pill-bg);
    font-size: 12.5px;
    line-height: 16px;
    font-weight: 600;
    color: var(--rt-fg);
    transition: background-color .15s ease, color .15s ease;
}
.rt-pill-btn:hover { background: var(--rt-pill-hover); }
.rt-pill-btn:active { transform: scale(.96); }
.rt-pill-btn[data-danger="true"] {
    color: rgb(var(--rt-danger-rgb));
    background: rgba(var(--rt-danger-rgb), .09);
}
.rt-pill-btn[data-danger="true"]:hover {
    background: rgba(var(--rt-danger-rgb), .16);
}

.rt-tab:focus-visible, .rt-ibtn:focus-visible, .rt-close-btn:focus-visible, .rt-retry-link:focus-visible,
.rt-switch:focus-visible, .rt-pill-btn:focus-visible, .rt-seg button:focus-visible, .rt-ptab:focus-visible,
.rt-expand-btn:focus-visible, .rt-inline-btn:focus-visible {
    outline: 2px solid rgb(var(--rt-accent-rgb));
    outline-offset: 2px;
}

@media (max-width: 480px) { .rt-row { flex-wrap: wrap; } }

/* 窄屏底部抽屉 */
@media (max-width: 520px) {
    .rt-overlay { align-items: flex-end; padding: 0; }
    .rt-panel {
        width: 100%;
        height: min(88vh, 720px);
        border-radius: 20px 20px 0 0;
        animation-name: rt-sheet-in;
        animation-timing-function: var(--rt-ease);
    }
    .rt-overlay.rt-closing .rt-panel { animation-name: rt-sheet-out; animation-timing-function: ease-in; }
    .rt-panel-foot { padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }
}
`;

  // src/styles/motion.css
  var motion_default = '/* ---------- 关键帧 ---------- */\n@keyframes rt-card-sheen { to { transform: translateX(100%); } }\n@keyframes rt-quote-pulse { 0%, 100% { border-left-color: var(--rt-quote-line); } 50% { border-left-color: rgba(var(--rt-accent-rgb), .65); } }\n@keyframes rt-dot-fade { 0%, 80%, 100% { opacity: .24; } 40% { opacity: .95; } }\n@keyframes rt-shimmer { to { transform: translateX(100%); } }\n@keyframes rt-soft-pulse { 0%, 100% { opacity: .55; } 50% { opacity: 1; } }\n@keyframes rt-text-in { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: none; } }\n@keyframes rt-shake { 0%, 100% { transform: translateX(0); } 25% { transform: translateX(-3px); } 50% { transform: translateX(3px); } 75% { transform: translateX(-2px); } }\n@keyframes rt-draw { from { stroke-dasharray: 24; stroke-dashoffset: 24; } to { stroke-dasharray: 24; stroke-dashoffset: 0; } }\n@keyframes rt-pop { 0% { transform: scale(.7); } 60% { transform: scale(1.16); } 100% { transform: scale(1); } }\n@keyframes rt-pulse { 0%, 100% { opacity: .45; } 50% { opacity: 1; } }\n@keyframes rt-fade { from { opacity: 0; } to { opacity: 1; } }\n@keyframes rt-fade-out { to { opacity: 0; } }\n@keyframes rt-panel-in { from { opacity: 0; transform: translateY(10px) scale(.97); } to { opacity: 1; transform: none; } }\n@keyframes rt-panel-out { to { opacity: 0; transform: translateY(6px) scale(.98); } }\n@keyframes rt-sheet-in { from { transform: translateY(100%); } to { transform: none; } }\n@keyframes rt-sheet-out { to { transform: translateY(100%); } }\n@keyframes rt-row-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }\n@keyframes rt-toast-in { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }\n@keyframes rt-toast-out { to { opacity: 0; transform: translateY(8px); } }\n\n/* ---------- 动效档位：中等 ---------- */\n:root[data-rt-motion="medium"] { --rt-spring: var(--rt-ease); }\n:root[data-rt-motion="medium"] .rt-box { transition: background-color .18s ease, border-color .18s ease; }\n:root[data-rt-motion="medium"] .rt-box[data-state="error"],\n:root[data-rt-motion="medium"] .rt-box[data-state="loading"],\n:root[data-rt-motion="medium"] .rt-box[data-state="same"] .rt-brand .rt-icon path { animation: none; }\n:root[data-rt-motion="medium"][data-rt-style="card"] .rt-box[data-state="loading"]::after { display: none; }\n\n:root[data-rt-motion="medium"] .rt-box[data-state="loading"] .rt-brand .rt-icon { animation: none; }\n:root[data-rt-motion="medium"] .rt-box[data-state="loading"] .rt-dots i { animation: none; opacity: .75; }\n:root[data-rt-motion="medium"] .rt-skel i::after { display: none; animation: none; }\n:root[data-rt-motion="medium"] .rt-skel { animation: rt-soft-pulse 1.4s ease-in-out infinite; }\n\n:root[data-rt-motion="medium"] .rt-body { animation: rt-fade .18s ease both; }\n:root[data-rt-motion="medium"] .rt-body-wrap,\n:root[data-rt-motion="medium"] .rt-box[data-view="original"] .rt-body-clip { transition: none; }\n\n:root[data-rt-motion="medium"] .rt-tools { transition: none; }\n:root[data-rt-motion="medium"] .rt-tools .rt-ibtn {\n    transform: none;\n    transition: opacity .15s ease, background-color .14s ease, color .14s ease;\n    transition-delay: 0s !important;\n}\n:root[data-rt-motion="medium"] .rt-ibtn .rt-icon { transition: none; transform: none !important; }\n:root[data-rt-motion="medium"] .rt-ibtn.rt-ok { animation: none; }\n\n:root[data-rt-motion="medium"] :is(.rt-tab-ind, .rt-seg-thumb) { transition-duration: .18s; }\n:root[data-rt-motion="medium"] .rt-switch::after { transition: transform .18s var(--rt-ease); }\n:root[data-rt-motion="medium"] .rt-page > * { animation: none; }\n:root[data-rt-motion="medium"] .rt-page { animation: rt-fade .18s ease both; }\n:root[data-rt-motion="medium"] .rt-toast { animation: rt-fade .18s ease; }\n:root[data-rt-motion="medium"] .rt-toast.rt-out { animation: rt-fade-out .16s ease-in forwards; }\n\n/* ---------- 动效档位：无动画 / 系统「减少动态效果」 ---------- */\n:root[data-rt-motion="off"][data-rt-style="card"] .rt-box[data-state="loading"]::after { display: none; }\n:root[data-rt-motion="off"] :is(.rt-box, .rt-overlay, .rt-toast-host, .rt-expand-btn, .rt-inline-btn),\n:root[data-rt-motion="off"] :is(.rt-box, .rt-overlay, .rt-toast-host, .rt-expand-btn, .rt-inline-btn) *,\n:root[data-rt-motion="off"] :is(.rt-box, .rt-overlay, .rt-toast-host, .rt-expand-btn, .rt-inline-btn)::before,\n:root[data-rt-motion="off"] :is(.rt-box, .rt-overlay, .rt-toast-host, .rt-expand-btn, .rt-inline-btn)::after,\n:root[data-rt-motion="off"] :is(.rt-box, .rt-overlay, .rt-toast-host, .rt-expand-btn, .rt-inline-btn) *::before,\n:root[data-rt-motion="off"] :is(.rt-box, .rt-overlay, .rt-toast-host, .rt-expand-btn, .rt-inline-btn) *::after {\n    animation: none !important;\n    transition: none !important;\n}\n';

  // src/styles/index.js
  var STYLE_ID = "reddit-mobile-translator-style";
  var FULL_CSS = [box_default, loading_default, panel_default, motion_default].join("\n");
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = FULL_CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  // src/toast.js
  var toastHost = null;
  var toastTimer = 0;
  function showToast(text, kind = "ok") {
    if (!document.body) return;
    if (!toastHost || !toastHost.isConnected) {
      toastHost = h("div", { class: "rt-toast-host", role: "status", "aria-live": "polite" });
      document.body.appendChild(toastHost);
    }
    clearTimeout(toastTimer);
    toastHost.replaceChildren();
    const ico = kind === "warn" ? "alert" : kind === "off" ? "pause" : "zap";
    const toast = h("div", { class: "rt-toast", "data-kind": kind }, icon(ico, 16), text);
    toastHost.appendChild(toast);
    toastTimer = setTimeout(() => {
      toast.classList.add("rt-out");
      setTimeout(() => toast.remove(), motionOn() ? 280 : 0);
    }, kind === "warn" ? 3200 : 2200);
  }

  // src/cache.js
  var CACHE_LIMIT = 1e3;
  var CACHE_TTL = 3 * 24 * 3600 * 1e3;
  var cache = /* @__PURE__ */ new Map();
  var inflight = /* @__PURE__ */ new Map();
  var cacheDirty = false;
  function unpackCacheVal(raw) {
    if (!raw) return null;
    if (typeof raw === "object" && !Array.isArray(raw)) return raw;
    if (Array.isArray(raw)) {
      return {
        title: raw[0] || "",
        markdown: raw[1] || "",
        isTranslated: Boolean(raw[2]),
        t: raw[3] || 0,
        translatedLanguage: raw[4] || ""
      };
    }
    return null;
  }
  function packCacheVal(v) {
    if (!v) return null;
    return [
      v.title || "",
      v.markdown || "",
      v.isTranslated ? 1 : 0,
      v.t || Date.now(),
      v.translatedLanguage || ""
    ];
  }
  var validCacheItem = (item, now) => {
    if (!Array.isArray(item) || typeof item[0] !== "string" || !item[1]) return false;
    const t = Array.isArray(item[1]) ? item[1][3] || 0 : item[1].t || 0;
    return now - t < CACHE_TTL;
  };
  function loadPersistedCache() {
    if (!config.persistCache) return;
    const arr = readStore(CACHE_KEY, null);
    if (!Array.isArray(arr)) return;
    const now = Date.now();
    for (const item of arr) {
      if (validCacheItem(item, now)) {
        const val = unpackCacheVal(item[1]);
        if (val) cache.set(item[0], val);
      }
    }
  }
  var flushCache = () => {
    if (!config.persistCache || !cacheDirty) return;
    cacheDirty = false;
    const now = Date.now();
    const merged = /* @__PURE__ */ new Map();
    const stored = readStore(CACHE_KEY, null);
    if (Array.isArray(stored)) {
      for (const item of stored) if (validCacheItem(item, now)) merged.set(item[0], item[1]);
    }
    for (const [k, v] of cache) {
      merged.delete(k);
      merged.set(k, packCacheVal(v));
    }
    writeStore(CACHE_KEY, Array.from(merged.entries()).slice(-CACHE_LIMIT));
  };
  var flushCacheIdle = () => {
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(() => flushCache(), { timeout: 2e3 });
    } else {
      flushCache();
    }
  };
  var persistCacheSoon = debounce(flushCacheIdle, 1e4, 3e4);
  function cacheGet(key) {
    const v = cache.get(key);
    if (!v) return null;
    cache.delete(key);
    cache.set(key, v);
    return v;
  }
  function cacheSet(key, value) {
    const stored = { ...value, t: Date.now() };
    cache.delete(key);
    cache.set(key, stored);
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cacheDirty = true;
    persistCacheSoon();
  }
  function clearCaches() {
    cache.clear();
    cacheDirty = false;
    writeStore(CACHE_KEY, []);
  }
  function dedupe(key, factory) {
    if (inflight.has(key)) return inflight.get(key);
    const p = Promise.resolve().then(factory).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  // src/markdown.js
  function decodeHtmlEntities(str) {
    if (!str || str.indexOf("&") === -1) return str || "";
    return str.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }).replace(/&#(\d+);/g, (m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    });
  }
  function isSafeUrl(url) {
    if (!url || typeof url !== "string") return false;
    const trimmed = url.trim();
    if (/^\/(?:r|u|user)\//.test(trimmed)) return true;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch (_) {
      return false;
    }
  }
  var TRAIL_PUNCT_RE = /[.,;:!?)\]}>，。；：！？）》】]+$/;
  function createLink(href, label) {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.className = "rt-entity";
    a.textContent = label;
    a.addEventListener("click", stopEvt);
    return a;
  }
  function appendInlineMarkdown(parent, text) {
    const tokenRe = new RegExp("(`[^`]+`)|(\\[([^\\]]+)\\]\\(([^)\\s]+)\\))|(\\*\\*([^*]+)\\*\\*|__([^_]+)__)|(\\*([^*]+)\\*|_([^_]+)_)|(~~([^~]+)~~)|(>!([^!]+)!<)|(https?:\\/\\/[^\\s<>\"')]+)|((?<![\\w/])\\/?[ru]\\/[A-Za-z0-9_-]{2,32}\\b)", "g");
    let lastIndex = 0;
    let match;
    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      if (match[1]) {
        const code = document.createElement("code");
        code.className = "rt-inline-code";
        code.textContent = match[1].slice(1, -1);
        parent.appendChild(code);
      } else if (match[2]) {
        const label = match[3];
        const href = match[4];
        if (isSafeUrl(href)) {
          parent.appendChild(createLink(href, label));
        } else {
          parent.appendChild(document.createTextNode(label));
        }
      } else if (match[5]) {
        const strong = document.createElement("strong");
        appendInlineMarkdown(strong, match[6] || match[7] || "");
        parent.appendChild(strong);
      } else if (match[8]) {
        const em = document.createElement("em");
        appendInlineMarkdown(em, match[9] || match[10] || "");
        parent.appendChild(em);
      } else if (match[11]) {
        const del = document.createElement("del");
        appendInlineMarkdown(del, match[12] || "");
        parent.appendChild(del);
      } else if (match[13]) {
        const spoiler = document.createElement("span");
        spoiler.className = "rt-spoiler";
        spoiler.title = "点击查看剧透内容";
        spoiler.textContent = match[14] || "";
        spoiler.addEventListener("click", (e) => {
          e.stopPropagation();
          spoiler.classList.toggle("rt-spoiler-revealed");
        });
        parent.appendChild(spoiler);
      } else if (match[15]) {
        let href = match[15];
        let suffix = "";
        const pm = href.match(TRAIL_PUNCT_RE);
        if (pm) {
          suffix = pm[0];
          href = href.slice(0, -suffix.length);
        }
        if (isSafeUrl(href)) parent.appendChild(createLink(href, href));
        else parent.appendChild(document.createTextNode(href));
        if (suffix) parent.appendChild(document.createTextNode(suffix));
      } else if (match[16]) {
        const rawRef = match[16];
        const path = rawRef.startsWith("/") ? rawRef : `/${rawRef}`;
        parent.appendChild(createLink(path, rawRef));
      }
      lastIndex = tokenRe.lastIndex;
    }
    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }
  function renderMarkdownToFragment(rawMarkdown) {
    const frag = document.createDocumentFragment();
    const text = decodeHtmlEntities(String(rawMarkdown || "")).replace(/\r\n?/g, "\n").trim();
    if (!text) return frag;
    const lines = text.split("\n");
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      if (line.trim().startsWith("```")) {
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const pre = document.createElement("pre");
        pre.className = "rt-code-block";
        const code = document.createElement("code");
        code.textContent = codeLines.join("\n");
        pre.appendChild(code);
        frag.appendChild(pre);
        continue;
      }
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        const hr = document.createElement("hr");
        hr.className = "rt-hr";
        frag.appendChild(hr);
        i++;
        continue;
      }
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const level = Math.min(6, Math.max(3, headingMatch[1].length + 1));
        const heading = document.createElement(`h${level}`);
        heading.className = "rt-heading";
        appendInlineMarkdown(heading, headingMatch[2]);
        frag.appendChild(heading);
        i++;
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
          i++;
        }
        const bq = document.createElement("blockquote");
        bq.className = "rt-blockquote";
        bq.appendChild(renderMarkdownToFragment(quoteLines.join("\n")));
        frag.appendChild(bq);
        continue;
      }
      if (/^\s*[-*+]\s+/.test(line)) {
        const ul = document.createElement("ul");
        ul.className = "rt-list";
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          const li = document.createElement("li");
          appendInlineMarkdown(li, lines[i].replace(/^\s*[-*+]\s+/, ""));
          ul.appendChild(li);
          i++;
        }
        frag.appendChild(ul);
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = document.createElement("ol");
        ol.className = "rt-list";
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = document.createElement("li");
          appendInlineMarkdown(li, lines[i].replace(/^\s*\d+\.\s+/, ""));
          ol.appendChild(li);
          i++;
        }
        frag.appendChild(ol);
        continue;
      }
      const paraLines = [];
      while (i < lines.length && lines[i].trim() && !lines[i].trim().startsWith("```") && !/^\s*>\s?/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+\.\s+/.test(lines[i]) && !/^#{1,6}\s+/.test(lines[i])) {
        paraLines.push(lines[i]);
        i++;
      }
      const p = document.createElement("p");
      p.className = "rt-paragraph";
      paraLines.forEach((pl, idx) => {
        if (idx > 0) p.appendChild(document.createElement("br"));
        appendInlineMarkdown(p, pl);
      });
      frag.appendChild(p);
    }
    return frag;
  }

  // src/api.js
  var SUPPORTED_SET = new Set(LANG_OPTIONS.map((o) => o[0]).filter((c) => c !== "auto"));
  var tokenPromise = null;
  var rateLimitStreak = 0;
  var recordRateLimitHit = () => {
    rateLimitStreak += 1;
    return rateLimitStreak;
  };
  var resetRateLimitStreak = () => {
    rateLimitStreak = 0;
  };
  function resolveTargetLang() {
    if (config.targetLang && config.targetLang !== "auto" && SUPPORTED_SET.has(config.targetLang)) {
      return config.targetLang;
    }
    const nav = typeof navigator !== "undefined" && (navigator.language || navigator.languages?.[0]) || "zh-CN";
    const norm = nav.trim();
    if (SUPPORTED_SET.has(norm)) return norm;
    const low = norm.toLowerCase();
    if (low.startsWith("zh-tw") || low.startsWith("zh-hk") || low.startsWith("zh-hant")) return "zh-TW";
    if (low.startsWith("zh")) return "zh-CN";
    if (low.startsWith("pt")) return "pt-BR";
    const base = low.split("-")[0];
    if (SUPPORTED_SET.has(base)) return base;
    return "zh-CN";
  }
  function getDeviceId() {
    let id = readStore(DEVICE_ID_KEY, "");
    if (!id) {
      id = generateUuidV4();
      writeStore(DEVICE_ID_KEY, id);
    }
    return id;
  }
  function clearTokenCache() {
    removeStore(TOKEN_KEY);
  }
  function gmPostJson(url, payload, headers) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== "function") {
        reject(new Error("当前环境缺少 GM_xmlhttpRequest 权限"));
        return;
      }
      GM_xmlhttpRequest({
        method: "POST",
        url,
        headers,
        data: JSON.stringify(payload),
        anonymous: true,
        timeout: API_CONFIG.REQUEST_TIMEOUT_MS,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) {
            try {
              resolve({ status: res.status, data: JSON.parse(res.responseText) });
            } catch (err2) {
              reject(new Error(`响应解析失败: ${err2.message}`));
            }
            return;
          }
          const err = new Error(`HTTP ${res.status}`);
          err.status = res.status;
          if (res.status === 429) {
            const m = (res.responseHeaders || "").match(/retry-after:\s*(\d+)/i);
            if (m) err.retryMs = Number(m[1]) * 1e3;
          }
          reject(err);
        },
        onerror: () => reject(new Error("网络请求失败，请检查网络连接或 @connect 授权")),
        ontimeout: () => reject(new Error("官方翻译接口请求超时"))
      });
    });
  }
  function parseJwtExpMs(token) {
    try {
      const parts = String(token || "").split(".");
      if (parts.length !== 3) return 0;
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (payload && typeof payload.exp === "number") return payload.exp * 1e3;
    } catch (_) {
    }
    return 0;
  }
  async function fetchMobileAccessToken(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh) {
      const stored = readStore(TOKEN_KEY, null);
      if (stored && stored.token && stored.exp > now + 5 * 60 * 1e3) {
        return stored.token;
      }
    }
    if (tokenPromise) return tokenPromise;
    tokenPromise = (async () => {
      try {
        const basicAuth = "Basic " + btoa(`${API_CONFIG.MOBILE_CLIENT_ID}:`);
        const { data } = await gmPostJson(
          API_CONFIG.TOKEN_URL,
          { scopes: API_CONFIG.TOKEN_SCOPES },
          {
            Authorization: basicAuth,
            "User-Agent": API_CONFIG.MOBILE_USER_AGENT,
            "Content-Type": "application/json",
            Accept: "application/json",
            "x-reddit-device-id": getDeviceId()
          }
        );
        if (!data || !data.access_token) {
          throw new Error("官方接口未返回 access_token");
        }
        const exp = parseJwtExpMs(data.access_token) || Date.now() + 23 * 60 * 60 * 1e3;
        writeStore(TOKEN_KEY, { token: data.access_token, exp });
        return data.access_token;
      } finally {
        tokenPromise = null;
      }
    })();
    return tokenPromise;
  }
  async function callGqlTranslation(operationName, variables, targetLang, isRetry = false) {
    const token = await fetchMobileAccessToken(isRetry);
    const payload = {
      operationName,
      variables,
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: API_CONFIG.PERSISTED_QUERIES[operationName]
        }
      }
    };
    try {
      const { data } = await gmPostJson(API_CONFIG.GQL_URL, payload, {
        Authorization: `Bearer ${token}`,
        "User-Agent": API_CONFIG.MOBILE_USER_AGENT,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Language": targetLang,
        "X-Reddit-Translations": "enabled, initiated"
      });
      if (data && Array.isArray(data.errors) && data.errors.length > 0 && !data.data) {
        throw new Error(data.errors[0].message || "GraphQL 接口返回错误");
      }
      resetRateLimitStreak();
      return data ? data.data : null;
    } catch (err) {
      if (!isRetry && (err?.status === 401 || err?.status === 403)) {
        clearTokenCache();
        return callGqlTranslation(operationName, variables, targetLang, true);
      }
      throw err;
    }
  }
  var TranslationBatcher = class {
    constructor(maxBatchSize, delayMs, executor) {
      this.maxBatchSize = maxBatchSize;
      this.delayMs = delayMs;
      this.executor = executor;
      this.queues = /* @__PURE__ */ new Map();
      this.timers = /* @__PURE__ */ new Map();
    }
    enqueue(id, lang) {
      return new Promise((resolve, reject) => {
        let langMap = this.queues.get(lang);
        if (!langMap) {
          langMap = /* @__PURE__ */ new Map();
          this.queues.set(lang, langMap);
        }
        let waiters = langMap.get(id);
        if (!waiters) {
          waiters = [];
          langMap.set(id, waiters);
        }
        waiters.push({ resolve, reject });
        if (langMap.size >= this.maxBatchSize) {
          this.flush(lang);
        } else if (!this.timers.has(lang)) {
          const tid = setTimeout(() => this.flush(lang), this.delayMs);
          this.timers.set(lang, tid);
        }
      });
    }
    async flush(lang) {
      const tid = this.timers.get(lang);
      if (tid) {
        clearTimeout(tid);
        this.timers.delete(lang);
      }
      const langMap = this.queues.get(lang);
      if (!langMap || langMap.size === 0) return;
      const allEntries = Array.from(langMap.entries());
      langMap.clear();
      for (let offset = 0; offset < allEntries.length; offset += this.maxBatchSize) {
        const slice = allEntries.slice(offset, offset + this.maxBatchSize);
        const ids = slice.map(([id]) => id);
        try {
          const resultMap = await this.executor(ids, lang);
          for (const [id, waiters] of slice) {
            const value = resultMap.get(id) || null;
            for (const w of waiters) w.resolve(value);
          }
        } catch (err) {
          for (const [, waiters] of slice) {
            for (const w of waiters) w.reject(err);
          }
        }
      }
    }
  };
  var postBatcher = new TranslationBatcher(
    API_CONFIG.MAX_POSTS_PER_BATCH,
    API_CONFIG.BATCH_DELAY_MS,
    async (postIds, lang) => {
      const data = await callGqlTranslation(
        "TranslationsPosts",
        {
          postIds,
          includeStillMediaAltText: false,
          includePlaybackMp4s: false,
          includeGalleryAdUrl: false
        },
        lang
      );
      const map = /* @__PURE__ */ new Map();
      const items = data && data.postsInfoByIds || [];
      for (const item of items) {
        if (!item || !item.id) continue;
        const content = item.content || {};
        const parsed = {
          id: item.id,
          isTranslated: Boolean(item.isTranslated),
          translatedLanguage: item.translatedLanguage || lang,
          title: item.title ? decodeHtmlEntities(item.title) : "",
          markdown: content.markdown || content.html || ""
        };
        cacheSet(`p|${item.id}|${lang}`, parsed);
        map.set(item.id, parsed);
      }
      return map;
    }
  );
  var commentBatcher = new TranslationBatcher(
    API_CONFIG.MAX_COMMENTS_PER_BATCH,
    API_CONFIG.BATCH_DELAY_MS,
    async (commentIds, lang) => {
      const data = await callGqlTranslation(
        "TranslationsComments",
        {
          commentIds,
          includeCommentsHtmlField: true
        },
        lang
      );
      const map = /* @__PURE__ */ new Map();
      const items = data && data.commentsByIds || [];
      for (const item of items) {
        if (!item || !item.id) continue;
        const content = item.content || {};
        const info = content.translationInfo || {};
        const parsed = {
          id: item.id,
          isTranslated: Boolean(info.isTranslated),
          translatedLanguage: lang,
          title: "",
          markdown: content.markdown || content.html || ""
        };
        cacheSet(`c|${item.id}|${lang}`, parsed);
        map.set(item.id, parsed);
      }
      return map;
    }
  );
  function getPostTranslation(postId, lang, force = false) {
    const key = `p|${postId}|${lang}`;
    if (!force) {
      const hit = cacheGet(key);
      if (hit) return Promise.resolve(hit);
    }
    return dedupe(force ? `${key}|f` : key, () => postBatcher.enqueue(postId, lang));
  }
  function getCommentTranslation(commentId, lang, force = false) {
    const key = `c|${commentId}|${lang}`;
    if (!force) {
      const hit = cacheGet(key);
      if (hit) return Promise.resolve(hit);
    }
    return dedupe(force ? `${key}|f` : key, () => commentBatcher.enqueue(commentId, lang));
  }
  function friendlyError(err) {
    if (!err) return "未知错误";
    if (err.status === 429) return "请求过于频繁 (429)，请稍后再试";
    if (err.status === 403) return "官方接口拒绝访问 (403)，请确认脚本管理器允许修改 User-Agent";
    if (err.status === 401) return "匿名凭证失效 (401)，请重试或重置 Token";
    if (err.status >= 500) return `Reddit 服务暂时异常 (${err.status})`;
    return err.message || "网络请求失败";
  }

  // src/reddit.js
  var NO_LANG = /* @__PURE__ */ new Set(["", "und", "zxx", "auto"]);
  var KANA_HANGUL_RE = /[\u3040-\u30ff\uac00-\ud7af]/;
  var baseLang = (l) => (l || "").toLowerCase().split("-")[0];
  var cleanText = (t) => (t || "").replace(/https?:\/\/\S+/g, "").replace(new RegExp("(?<![\\w/])\\/?[ru]\\/[A-Za-z0-9_-]+", "g"), "").trim();
  function isTextChinese(text) {
    if (KANA_HANGUL_RE.test(text)) return false;
    const han = text.match(new RegExp("\\p{Script=Han}", "gu"));
    if (!han) return false;
    const letters = text.match(new RegExp("\\p{L}", "gu")) || [];
    return letters.length > 0 && han.length / letters.length > 0.3;
  }
  function scriptMatchesTarget(text, target) {
    const letters = text.match(new RegExp("\\p{L}", "gu")) || [];
    if (!letters.length) return false;
    const ratio = (re) => (text.match(re) || []).length / letters.length;
    switch (target) {
      case "ja":
        return /[\u3040-\u30ff]/.test(text) && ratio(/[\u3040-\u30ff\p{Script=Han}]/gu) > 0.5;
      case "th":
        return ratio(new RegExp("\\p{Script=Thai}", "gu")) > 0.5;
      case "hi":
        return ratio(new RegExp("\\p{Script=Devanagari}", "gu")) > 0.5;
      default:
        return false;
    }
  }
  function isAlreadyTarget(el, text, targetLang) {
    const target = baseLang(targetLang);
    const hint = baseLang(el?.getAttribute?.("lang"));
    const hasHint = !NO_LANG.has(hint);
    if (target === "zh") {
      if (KANA_HANGUL_RE.test(text)) return false;
      if (hasHint) return hint === "zh";
      return isTextChinese(text);
    }
    if (hasHint) return hint === target;
    return scriptMatchesTarget(text, target);
  }
  var displayNames = null;
  var langNameCache = /* @__PURE__ */ new Map();
  function langName(code) {
    if (!code || code === "auto" || NO_LANG.has(baseLang(code))) return "";
    if (langNameCache.has(code)) return langNameCache.get(code);
    let name = code;
    try {
      displayNames = displayNames || new Intl.DisplayNames(["zh-CN"], { type: "language" });
      name = displayNames.of(code) || code;
    } catch (_) {
    }
    langNameCache.set(code, name);
    return name;
  }
  function getShredditPostParts(postEl) {
    if (!postEl || postEl.tagName !== "SHREDDIT-POST") return null;
    const id = postEl.getAttribute("id") || "";
    if (!id.startsWith("t3_")) return null;
    if (postEl.hasAttribute("is-promoted")) return null;
    const titleEl = postEl.querySelector(':scope > [slot="title"]') || postEl.querySelector('h1[slot="title"]') || postEl.querySelector('a[slot="title"]');
    const bodyContainer = postEl.querySelector(':scope > [slot="text-body"]') || postEl.querySelector('[slot="text-body"]');
    const bodyEl = postEl.querySelector(`[id="${id}-post-rtjson-content"]`) || (bodyContainer ? bodyContainer.querySelector('[id$="-post-rtjson-content"], .md') || bodyContainer : null);
    if (!titleEl && !bodyEl) return null;
    return {
      type: "post",
      id,
      rootEl: postEl,
      anchorEl: titleEl || bodyEl,
      titleEl,
      bodyContainer,
      bodyEl
    };
  }
  function getShredditCommentParts(commentEl) {
    if (!commentEl || commentEl.tagName !== "SHREDDIT-COMMENT") return null;
    const id = commentEl.getAttribute("thingid") || "";
    if (!id.startsWith("t1_")) return null;
    let bodyEl = commentEl.querySelector(`[id="${id}-comment-rtjson-content"]`);
    let bodyContainer = bodyEl?.closest?.('[slot="comment"]') || bodyEl;
    if (!bodyEl) {
      const slots = commentEl.querySelectorAll('[slot="comment"]');
      for (const s of slots) {
        if (s.tagName === "SHREDDIT-COMMENT") continue;
        if (s.closest("shreddit-comment") === commentEl) {
          bodyContainer = s;
          bodyEl = s.querySelector('[id$="-comment-rtjson-content"], .md') || s;
          break;
        }
      }
    }
    if (!bodyEl) {
      const candidates = commentEl.querySelectorAll('[id$="-comment-rtjson-content"], .md');
      for (const c of candidates) {
        if (c.closest("shreddit-comment") === commentEl) {
          bodyEl = c;
          bodyContainer = c;
          break;
        }
      }
    }
    if (!bodyEl) return null;
    return {
      type: "comment",
      id,
      rootEl: commentEl,
      anchorEl: bodyEl,
      titleEl: null,
      bodyContainer: bodyContainer || bodyEl,
      bodyEl
    };
  }
  function getOldRedditPostParts(thingEl) {
    if (!thingEl || !thingEl.classList?.contains("link") || thingEl.classList.contains("promoted")) return null;
    const id = thingEl.dataset?.fullname || "";
    if (!id.startsWith("t3_")) return null;
    const titleEl = thingEl.querySelector("p.title a.title");
    const bodyContainer = thingEl.querySelector(".expando .usertext-body");
    const bodyEl = bodyContainer ? bodyContainer.querySelector(".md") || bodyContainer : null;
    const buttonsList = thingEl.querySelector(".entry ul.flat-list.buttons");
    if (!titleEl && !bodyEl) return null;
    return {
      type: "post",
      id,
      rootEl: thingEl,
      anchorEl: titleEl || bodyEl,
      titleEl,
      bodyContainer,
      bodyEl,
      buttonsList
    };
  }
  function getOldRedditCommentParts(thingEl) {
    if (!thingEl || !thingEl.classList?.contains("comment")) return null;
    const id = thingEl.dataset?.fullname || "";
    if (!id.startsWith("t1_")) return null;
    const entry = thingEl.querySelector(":scope > .entry");
    if (!entry) return null;
    const bodyContainer = entry.querySelector(".usertext-body");
    if (!bodyContainer) return null;
    const bodyEl = bodyContainer.querySelector(".md") || bodyContainer;
    const buttonsList = entry.querySelector("ul.flat-list.buttons");
    return {
      type: "comment",
      id,
      rootEl: thingEl,
      anchorEl: bodyEl,
      titleEl: null,
      bodyContainer,
      bodyEl,
      buttonsList
    };
  }
  function getItemParts(rootEl2) {
    if (!rootEl2) return null;
    if (isOldReddit()) {
      if (rootEl2.matches?.(OLD_POST_SEL)) return getOldRedditPostParts(rootEl2);
      if (rootEl2.matches?.(OLD_COMMENT_SEL)) return getOldRedditCommentParts(rootEl2);
      return null;
    }
    if (rootEl2.matches?.(SHREDDIT_POST_SEL)) return getShredditPostParts(rootEl2);
    if (rootEl2.matches?.(SHREDDIT_COMMENT_SEL)) return getShredditCommentParts(rootEl2);
    return null;
  }
  function findItemFromTarget(target) {
    if (!target || typeof target.closest !== "function") return null;
    if (isOldReddit()) {
      const c2 = target.closest(OLD_COMMENT_SEL);
      if (c2 && config.translateComments) return c2;
      const p2 = target.closest(OLD_POST_SEL);
      if (p2) return p2;
      return null;
    }
    const c = target.closest(SHREDDIT_COMMENT_SEL);
    if (c && config.translateComments) return c;
    const p = target.closest(SHREDDIT_POST_SEL);
    if (p) return p;
    return null;
  }
  function queryAllItems(scope = document) {
    const items = [];
    if (isOldReddit()) {
      scope.querySelectorAll(OLD_POST_SEL).forEach((el) => {
        if (!el.classList.contains("promoted")) items.push(el);
      });
      if (config.translateComments) {
        scope.querySelectorAll(OLD_COMMENT_SEL).forEach((el) => items.push(el));
      }
    } else {
      scope.querySelectorAll(SHREDDIT_POST_SEL).forEach((el) => {
        if (!el.hasAttribute("is-promoted")) items.push(el);
      });
      if (config.translateComments) {
        scope.querySelectorAll(SHREDDIT_COMMENT_SEL).forEach((el) => items.push(el));
      }
    }
    return items;
  }
  function extractOriginalText(parts) {
    if (!parts) return "";
    const pieces = [];
    if (parts.titleEl) pieces.push((parts.titleEl.textContent || "").trim());
    if (parts.bodyEl) pieces.push((parts.bodyEl.textContent || "").trim());
    return pieces.filter(Boolean).join("\n\n");
  }
  function shouldSkipItem(parts) {
    if (!parts) return true;
    const text = cleanText(extractOriginalText(parts));
    if (!new RegExp("\\p{L}", "u").test(text)) return true;
    if (!config.skipSame) return false;
    return isAlreadyTarget(parts.titleEl || parts.bodyEl || parts.rootEl, text, resolveTargetLang());
  }
  function boxOf(rootEl2) {
    if (!rootEl2) return null;
    return rootEl2._rtBox && rootEl2._rtBox.isConnected ? rootEl2._rtBox : null;
  }

  // src/render.js
  var openSettingsFn = null;
  var setSettingsOpener = (fn) => {
    openSettingsFn = fn;
  };
  var canAnimate = (box) => motionOn() && box.isConnected && typeof box.animate === "function" && inViewport(box);
  function runBoxAnim(box, keyframes, opts, onEnd) {
    box._anim?.cancel();
    const anim = box.animate(keyframes, opts);
    box._anim = anim;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      if (box._anim === anim) box._anim = null;
      onEnd?.();
    };
    anim.onfinish = end;
    anim.oncancel = end;
    return anim;
  }
  function animateIn(box) {
    if (!canAnimate(box)) return;
    const kf = motionFull() ? [{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }] : [{ opacity: 0 }, { opacity: 1 }];
    runBoxAnim(box, kf, {
      duration: motionFull() ? 220 : 150,
      easing: motionFull() ? EASE : "ease-out"
    });
  }
  function morph(box, mutate) {
    box._anim?.cancel();
    mutate();
    if (!canAnimate(box)) return;
    const kf = motionFull() ? [{ opacity: 0.5, transform: "translateY(2px)" }, { opacity: 1, transform: "none" }] : [{ opacity: 0.5 }, { opacity: 1 }];
    runBoxAnim(box, kf, {
      duration: motionFull() ? 180 : 140,
      easing: motionFull() ? EASE : "ease-out"
    });
  }
  function removeBodyBox(box) {
    if (box?._bodyBox) {
      if (box._bodyBox.isConnected) box._bodyBox.remove();
      box._bodyBox = null;
    }
  }
  function collapseAndRemove(box) {
    if (!box) return;
    removeBodyBox(box);
    if (!box.isConnected) return;
    if (!canAnimate(box)) {
      box.remove();
      return;
    }
    const kf = motionFull() ? [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-3px)" }] : [{ opacity: 1 }, { opacity: 0 }];
    runBoxAnim(box, kf, { duration: 160, easing: "ease-in", fill: "forwards" }, () => box.remove());
  }
  var TAB_VIEWS = ["translation", "bilingual", "original"];
  var TAB_LABELS = { translation: "译文", bilingual: "对照", original: "原文" };
  var boxRootMap = /* @__PURE__ */ new WeakMap();
  var viewOfType = (type) => {
    const mode = type === "comment" ? config.commentMode : config.postMode;
    return MODE_TO_VIEW[mode] || "bilingual";
  };
  function rootElOfBox(box) {
    const mapped = box && boxRootMap.get(box);
    return mapped && mapped.isConnected ? mapped : null;
  }
  function applyView(box, parts, view) {
    const targets = [];
    if (parts?.titleEl) targets.push(parts.titleEl);
    if (parts?.bodyEl && parts.bodyEl !== parts.titleEl) targets.push(parts.bodyEl);
    if (view) {
      box.dataset.view = view;
      if (box._bodyBox) box._bodyBox.dataset.view = view;
      for (const el of targets) {
        if (!el.contains(box) && (!box._bodyBox || !el.contains(box._bodyBox))) {
          el.dataset.rtView = view;
        }
      }
    } else {
      delete box.dataset.view;
      if (box._bodyBox) delete box._bodyBox.dataset.view;
      for (const el of targets) delete el.dataset.rtView;
    }
  }
  function setState(box, state) {
    box.dataset.state = state;
    if (state === "loading") box.setAttribute("aria-busy", "true");
    else box.removeAttribute("aria-busy");
  }
  function syncActiveBoxesMode(kind = "all") {
    document.querySelectorAll('.rt-box[data-state="done"]:not(.rt-box-body)').forEach((b) => {
      const type = b.dataset.rtType || "post";
      if (kind === "all" || kind === type) {
        b._setView?.(viewOfType(type));
      }
    });
  }
  function estimateLines(parts) {
    const measureEl = parts.type === "comment" ? parts.bodyEl : parts.titleEl || parts.bodyEl;
    if (!measureEl || typeof getComputedStyle !== "function") return parts.type === "post" ? 1 : 2;
    const cs = getComputedStyle(measureEl);
    const lh = parseFloat(cs.lineHeight) || 20;
    const hPx = measureEl.offsetHeight || 0;
    return Math.max(1, Math.min(3, Math.round(hPx / lh) || 1));
  }
  function mountBox(parts) {
    const { rootEl: rootEl2, type, id } = parts;
    const anchor = parts.bodyEl && type === "comment" ? parts.bodyEl : parts.titleEl || parts.bodyEl;
    const cs = anchor && typeof getComputedStyle === "function" ? getComputedStyle(anchor) : null;
    const estLines = estimateLines(parts);
    if (rootEl2._rtBox) {
      removeBodyBox(rootEl2._rtBox);
      if (rootEl2._rtBox.isConnected) rootEl2._rtBox.remove();
    }
    const box = h("div", {
      class: `rt-box rt-box-${type}`,
      "data-rt-id": id,
      "data-rt-type": type,
      onClick: (e) => {
        if (window.getSelection?.()?.toString()) e.stopPropagation();
      }
    });
    setState(box, "loading");
    if (cs?.fontFamily) box.style.setProperty("--rt-ff", cs.fontFamily);
    if (type === "post" && parts.titleEl && cs?.fontSize) {
      box.style.setProperty("--rt-title-fs", cs.fontSize);
    }
    if (type === "comment" && cs?.fontSize) {
      box.style.setProperty("--rt-fs", cs.fontSize);
    }
    copySlotAttribute(anchor, box);
    box._estLines = estLines;
    box._parts = parts;
    boxRootMap.set(box, rootEl2);
    rootEl2._rtBox = box;
    const insertTarget = anchor?.nextElementSibling?.classList?.contains("rt-inline-btn-wrap") ? anchor.nextElementSibling : anchor;
    if (insertTarget && typeof insertTarget.insertAdjacentElement === "function") {
      insertTarget.insertAdjacentElement("afterend", box);
    } else if (insertTarget && typeof insertTarget.after === "function") {
      insertTarget.after(box);
    } else if (rootEl2 && typeof rootEl2.appendChild === "function") {
      rootEl2.appendChild(box);
    }
    return box;
  }
  function resetEl(rootEl2) {
    if (!rootEl2) return;
    const b = boxOf(rootEl2);
    const parts = b?._parts || getItemParts(rootEl2);
    if (b) {
      applyView(b, parts, null);
      removeBodyBox(b);
      b.remove();
    } else if (parts) {
      if (parts.titleEl) delete parts.titleEl.dataset.rtView;
      if (parts.bodyEl) delete parts.bodyEl.dataset.rtView;
    }
    rootEl2._rtBox = null;
    rootEl2._rtJob = 0;
    rootEl2._rtRetry = 0;
    for (const k of ["rtStatus", "rtKey", "rtQueued", "rtErrAt"]) {
      delete rootEl2.dataset[k];
    }
  }
  function renderLoading(box, parts, keepHidden) {
    removeBodyBox(box);
    setState(box, "loading");
    applyView(box, parts, keepHidden ? "translation" : null);
    const lines = box._estLines || 2;
    box.replaceChildren(
      h(
        "div",
        { class: "rt-head", onClick: stopEvt },
        h(
          "span",
          { class: "rt-brand" },
          icon("translate", 13),
          h("span", { class: "rt-brand-name" }, "正在翻译"),
          h("span", { class: "rt-dots", "aria-hidden": "true" }, h("i"), h("i"), h("i"))
        )
      ),
      h("div", { class: "rt-skel", "aria-hidden": "true" }, Array.from({ length: lines }, () => h("i")))
    );
  }
  function renderError(box, parts, message, retry) {
    removeBodyBox(box);
    setState(box, "error");
    applyView(box, parts, null);
    box.replaceChildren(
      h(
        "div",
        { class: "rt-head", role: "alert", onClick: stopEvt },
        h("span", { class: "rt-brand" }, icon("alert", 13), `翻译失败：${message}`),
        h("span", { class: "rt-grow" }),
        h("button", {
          class: "rt-retry-link",
          type: "button",
          onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            retry();
          }
        }, "重试")
      )
    );
  }
  function renderSame(box, parts) {
    removeBodyBox(box);
    setState(box, "same");
    applyView(box, parts, null);
    box.replaceChildren(
      h(
        "div",
        { class: "rt-head", onClick: stopEvt },
        h("span", { class: "rt-brand" }, icon("check", 13), "已是目标语言")
      )
    );
    setTimeout(() => collapseAndRemove(box), 1400);
  }
  var pendingClamps = /* @__PURE__ */ new Map();
  var clampRaf = 0;
  function flushClamps() {
    clampRaf = 0;
    const entries = Array.from(pendingClamps.entries());
    pendingClamps.clear();
    const toClamp = [];
    const toUnclamp = [];
    for (const [box, body] of entries) {
      if (!box.isConnected || !body.isConnected || box.dataset.view === "original") continue;
      if (box.querySelector(".rt-trans-expand-btn")) continue;
      if (isDetailPage()) {
        toUnclamp.push(body);
        continue;
      }
      if ((body.scrollHeight || 0) > CLAMP_HEIGHT + 36) {
        toClamp.push({ box, body });
      } else {
        toUnclamp.push(body);
      }
    }
    for (const body of toUnclamp) body.classList.remove("rt-clamped");
    for (const { box, body } of toClamp) {
      body.classList.add("rt-clamped");
      const btn = h("button", {
        class: "rt-expand-btn rt-trans-expand-btn",
        type: "button",
        "aria-expanded": "false",
        onClick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          const isClamped = body.classList.contains("rt-clamped");
          if (isClamped) {
            body.classList.remove("rt-clamped");
            btn.textContent = "收起译文";
            btn.setAttribute("aria-expanded", "true");
          } else {
            body.classList.add("rt-clamped");
            btn.textContent = "展开全部译文";
            btn.setAttribute("aria-expanded", "false");
          }
        }
      }, "展开全部译文");
      box.appendChild(btn);
    }
  }
  function setupTranslationClamping(body, box) {
    if (!body || !box) return;
    if (box.querySelector(".rt-trans-expand-btn")) return;
    pendingClamps.set(box, body);
    if (!clampRaf) clampRaf = requestAnimationFrame(flushClamps);
  }
  function renderResult(box, parts, result, retry, opts = {}) {
    const preview = !!opts.preview;
    removeBodyBox(box);
    setState(box, "done");
    const dstCode = result.translatedLanguage || "";
    const dstName = langName(dstCode);
    const bodyLang = dstCode && dstCode !== "auto" ? dstCode : null;
    const translatedPlain = [result.title, result.markdown].filter(Boolean).join("\n\n").trim();
    const hasSeparateBodyAnchor = !preview && parts?.type === "post" && parts?.titleEl && parts?.bodyEl && parts.bodyEl !== parts.titleEl && parts.bodyEl.isConnected && Boolean(result.markdown && result.markdown.trim());
    let tools = null;
    if (!preview) {
      const copyBtn = h("button", {
        class: "rt-ibtn",
        type: "button",
        title: "复制译文（Shift+点击：连同原文）",
        "aria-label": "复制译文",
        "data-act": "copy"
      }, icon("copy", 13));
      copyBtn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const text = e.shiftKey ? `${extractOriginalText(parts)}

${translatedPlain}`.trim() : translatedPlain;
        if (!await copyText(text)) {
          showToast("复制失败，请检查浏览器剪贴板权限", "warn");
          return;
        }
        copyBtn.classList.add("rt-ok");
        copyBtn.replaceChildren(icon("check", 13));
        setTimeout(() => {
          copyBtn.classList.remove("rt-ok");
          copyBtn.replaceChildren(icon("copy", 13));
        }, 1400);
      });
      const retryBtn = h("button", {
        class: "rt-ibtn",
        type: "button",
        title: "重新翻译",
        "aria-label": "重新翻译",
        "data-act": "refresh",
        onClick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          retry();
        }
      }, icon("refresh", 13));
      const cfgBtn = h("button", {
        class: "rt-ibtn",
        type: "button",
        title: "翻译设置 (Alt+Shift+T)",
        "aria-label": "翻译设置",
        "data-act": "cfg",
        onClick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          openSettingsFn?.();
        }
      }, icon("settings", 13));
      tools = h("span", { class: "rt-tools" }, copyBtn, retryBtn, cfgBtn);
    }
    const ind = h("span", { class: "rt-tab-ind", "aria-hidden": "true" });
    const tabBtns = TAB_VIEWS.map((val) => h("button", {
      class: "rt-tab",
      type: "button",
      "data-value": val,
      "aria-pressed": "false",
      onClick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        setView(val);
      }
    }, TAB_LABELS[val]));
    const tabs = h("span", { class: "rt-tabs", role: "group", "aria-label": "显示方式" }, ind, ...tabBtns);
    const head = h(
      "div",
      { class: "rt-head", onClick: stopEvt },
      h(
        "span",
        { class: "rt-brand" },
        icon("translate", 12),
        h("span", { class: "rt-brand-name" }, "已由 Reddit 翻译"),
        dstName ? h("span", { class: "rt-lang" }, `· ${dstName}`) : null
      ),
      h("span", { class: "rt-grow" }),
      tools,
      tabs
    );
    const bodyInner = h("div", { class: "rt-body", dir: "auto", lang: bodyLang });
    if (parts?.type === "post" && result.title) {
      const titleEl = h("div", { class: "rt-trans-title" });
      const origLink = parts.titleEl?.tagName === "A" ? parts.titleEl : parts.titleEl?.querySelector?.("a[href]");
      if (!preview && origLink?.href && isSafeUrl(origLink.href)) {
        const a = h("a", {
          class: "rt-trans-title-link",
          href: origLink.href,
          onClick: stopEvt
        }, result.title);
        titleEl.appendChild(a);
      } else {
        titleEl.textContent = result.title;
      }
      bodyInner.appendChild(titleEl);
    }
    let bodyBoxWrap = null;
    if (hasSeparateBodyAnchor) {
      const mdEl = h("div", { class: "rt-body rt-trans-md", dir: "auto", lang: bodyLang });
      mdEl.appendChild(renderMarkdownToFragment(result.markdown));
      bodyBoxWrap = h(
        "div",
        { class: "rt-body-wrap" },
        h("div", { class: "rt-body-clip" }, mdEl)
      );
      const bodyBox = h("div", {
        class: "rt-box rt-box-post rt-box-body",
        "data-rt-id": parts.id,
        "data-rt-type": "post",
        onClick: (e) => {
          if (window.getSelection?.()?.toString()) e.stopPropagation();
        }
      }, bodyBoxWrap);
      setState(bodyBox, "done");
      copySlotAttribute(parts.bodyEl, bodyBox);
      const bodyCs = typeof getComputedStyle === "function" ? getComputedStyle(parts.bodyEl) : null;
      if (bodyCs?.fontFamily) bodyBox.style.setProperty("--rt-ff", bodyCs.fontFamily);
      if (bodyCs?.fontSize) bodyBox.style.setProperty("--rt-fs", bodyCs.fontSize);
      boxRootMap.set(bodyBox, parts.rootEl);
      if (typeof parts.bodyEl.insertAdjacentElement === "function") {
        parts.bodyEl.insertAdjacentElement("afterend", bodyBox);
      } else if (typeof parts.bodyEl.after === "function") {
        parts.bodyEl.after(bodyBox);
      }
      box._bodyBox = bodyBox;
    } else if (result.markdown && result.markdown.trim()) {
      const mdEl = h("div", { class: "rt-trans-md" });
      mdEl.appendChild(renderMarkdownToFragment(result.markdown));
      bodyInner.appendChild(mdEl);
    }
    const bodyWrap = h(
      "div",
      { class: "rt-body-wrap" },
      h("div", { class: "rt-body-clip" }, bodyInner)
    );
    function setView(view, { animate = true } = {}) {
      const prev = box.dataset.view;
      applyView(box, parts, view);
      tabs.style.setProperty("--rt-i", Math.max(0, TAB_VIEWS.indexOf(view)));
      tabBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === view)));
      if (animate && prev === "translation" && view !== "translation" && motionOn()) {
        [parts?.titleEl, parts?.bodyEl].forEach((node) => {
          if (node && typeof node.animate === "function" && !node.contains(box)) {
            node.animate(
              motionFull() ? [{ opacity: 0, transform: "translateY(-3px)" }, { opacity: 1, transform: "none" }] : [{ opacity: 0 }, { opacity: 1 }],
              { duration: motionFull() ? 240 : 150, easing: EASE }
            );
          }
        });
      }
      if (!preview && view !== "original") {
        setupTranslationClamping(bodyWrap, box);
        if (box._bodyBox && bodyBoxWrap) setupTranslationClamping(bodyBoxWrap, box._bodyBox);
      }
    }
    box._setView = setView;
    const defaultView = preview ? viewOfType("post") : box._wantView || viewOfType(parts?.type || "post");
    setView(defaultView, { animate: false });
    box.replaceChildren(head, bodyWrap);
  }
  function ensureInlineButton(rootEl2, onTranslate) {
    if (!rootEl2 || rootEl2.dataset.rtBtnMounted === "1") return;
    const parts = getItemParts(rootEl2);
    if (!parts) return;
    rootEl2.dataset.rtBtnMounted = "1";
    const btn = h("button", {
      class: "rt-inline-btn",
      type: "button",
      title: "使用 Reddit 官方接口翻译",
      onClick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        onTranslate(rootEl2);
      }
    }, icon("translate", 12), h("span", null, "翻译"));
    if (isOldReddit() && parts.buttonsList) {
      const li = h("li", { class: "rt-inline-btn-wrap rt-old-li" }, btn);
      parts.buttonsList.appendChild(li);
      return;
    }
    const anchor = parts.type === "post" ? parts.titleEl : parts.bodyEl;
    if (!anchor || !anchor.parentNode) return;
    const wrap = h(parts.type === "post" ? "span" : "div", {
      class: `rt-inline-btn-wrap rt-inline-btn-wrap-${parts.type}`
    }, btn);
    copySlotAttribute(anchor, wrap);
    anchor.insertAdjacentElement("afterend", wrap);
  }

  // src/queue.js
  var onAutoChangeFn = null;
  var setAutoChangeHandler = (fn) => {
    onAutoChangeFn = fn;
  };
  function markError(el) {
    el.dataset.rtStatus = "error";
    el.dataset.rtErrAt = String(Date.now());
  }
  var inErrorCooldown = (el, ms) => el.dataset.rtStatus === "error" && Date.now() - (Number(el.dataset.rtErrAt) || 0) < ms;
  async function runJob(rootEl2, parts, job, force) {
    const token = rootEl2._rtJob = (rootEl2._rtJob || 0) + 1;
    const stale = () => rootEl2._rtJob !== token || !rootEl2.isConnected;
    refreshTheme(false);
    const cached = force ? null : cacheGet(job.cacheKey);
    const prevBox = boxOf(rootEl2);
    const prevView = prevBox?.dataset?.view || null;
    const box = mountBox(parts);
    if (prevView) box._wantView = prevView;
    const show = (fn) => {
      if (cached) {
        fn();
        animateIn(box);
      } else {
        morph(box, fn);
      }
    };
    if (!cached) {
      renderLoading(box, parts, prevView === "translation");
      animateIn(box);
    }
    try {
      const result = cached || await job.fetch(force);
      if (stale()) return;
      if (!result) {
        markError(rootEl2);
        show(() => renderError(box, parts, "官方接口未返回该条目数据", job.retry));
        return;
      }
      const hasTranslatedContent = result.isTranslated && (result.title || result.markdown && result.markdown.trim());
      if (!hasTranslatedContent) {
        rootEl2.dataset.rtStatus = "translated";
        if (job.silentSame) {
          applyView(box, parts, null);
          collapseAndRemove(box);
        } else {
          show(() => renderSame(box, parts));
        }
        return;
      }
      show(() => renderResult(box, parts, result, job.retry));
      rootEl2.dataset.rtStatus = "translated";
    } catch (err) {
      if (stale()) return;
      if (job.onError?.(err) === "defer") {
        applyView(box, parts, null);
        collapseAndRemove(box);
        delete rootEl2.dataset.rtStatus;
        delete rootEl2.dataset.rtQueued;
        setTimeout(() => enqueue(rootEl2, true), 0);
        return;
      }
      markError(rootEl2);
      show(() => renderError(box, parts, friendlyError(err), job.retry));
    }
  }
  async function translateItem(rootEl2, { force = false, auto = false } = {}) {
    if (!rootEl2 || !rootEl2.isConnected) return;
    const status = rootEl2.dataset.rtStatus;
    if (status === "translating") return;
    if (!force && (status === "translated" || status === "skipped")) return;
    if (!force && inErrorCooldown(rootEl2, 5e3)) return;
    const parts = getItemParts(rootEl2);
    if (!parts) return;
    if (parts.type === "comment" && !config.translateComments && !force) return;
    if (!force && shouldSkipItem(parts)) {
      rootEl2.dataset.rtStatus = "skipped";
      return;
    }
    if (rootEl2.dataset.rtKey && rootEl2.dataset.rtKey !== parts.id) {
      resetEl(rootEl2);
    }
    const lang = resolveTargetLang();
    rootEl2.dataset.rtStatus = "translating";
    rootEl2.dataset.rtKey = parts.id;
    const isPost = parts.type === "post";
    return runJob(rootEl2, parts, {
      cacheKey: `${isPost ? "p" : "c"}|${parts.id}|${lang}`,
      fetch: (f) => isPost ? getPostTranslation(parts.id, lang, f) : getCommentTranslation(parts.id, lang, f),
      retry: () => translateItem(rootEl2, { force: true }),
      silentSame: auto,
      onError: (err) => {
        if (err?.status !== 429) return void 0;
        pauseQueue(err.retryMs);
        if (auto && (rootEl2._rtRetry = (rootEl2._rtRetry || 0) + 1) <= 3) return "defer";
        return void 0;
      }
    }, force);
  }
  var AUTO_DWELL = 380;
  var QUEUE_CONCURRENCY = 6;
  var QUEUE_GAP = 140;
  var PAUSE_MS = 45e3;
  var MAX_PAUSE_MS = 5 * 60 * 1e3;
  var autoIO = null;
  var pumpTimer = 0;
  var autoObserved = /* @__PURE__ */ new WeakSet();
  var autoTimers = /* @__PURE__ */ new Map();
  var queue = [];
  var activeJobs = 0;
  var pausedUntil = 0;
  var lastPauseNote = 0;
  var getPausedUntil = () => pausedUntil;
  var getAutoIO = () => autoIO;
  function clearAutoQueueForNav() {
    autoTimers.forEach((t) => clearTimeout(t));
    autoTimers.clear();
    queue.filter((j) => j.auto).forEach((j) => {
      delete j.el.dataset.rtQueued;
    });
    queue = queue.filter((j) => !j.auto);
  }
  var autoAllowedHere = () => config.autoScope !== "detail" || isDetailPage();
  var viewportTarget = (el) => getItemParts(el)?.anchorEl || el;
  function takeNext() {
    if (queue.length < 2) return queue.shift();
    const mid = window.innerHeight / 2;
    let best = 0;
    let bestDist = Infinity;
    queue.forEach((job, i) => {
      const r = viewportTarget(job.el).getBoundingClientRect();
      const d = Math.abs((r.top + r.bottom) / 2 - mid);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    return queue.splice(best, 1)[0];
  }
  function pauseQueue(ms) {
    const streak = recordRateLimitHit();
    const factor = Math.min(6.6, Math.pow(1.5, streak - 1));
    const base = Math.max(PAUSE_MS, ms || 0);
    const wait = Math.min(MAX_PAUSE_MS, Math.round(base * factor));
    const until = Date.now() + wait;
    const already = pausedUntil > Date.now();
    if (until > pausedUntil) pausedUntil = until;
    if (!already && (config.autoTranslate || queue.length)) {
      showToast(`请求过于频繁 (429)，批量翻译暂停 ${Math.round(wait / 1e3)} 秒`, "warn");
    }
  }
  function notePaused(ms) {
    const now = Date.now();
    if (now - lastPauseNote < 4e3) return;
    lastPauseNote = now;
    showToast(`触发限流，约 ${Math.ceil(ms / 1e3)} 秒后再试`, "warn");
  }
  function pump() {
    clearTimeout(pumpTimer);
    const wait = pausedUntil - Date.now();
    if (wait > 0) {
      pumpTimer = setTimeout(pump, wait + 50);
      return;
    }
    if (document.hidden) return;
    while (activeJobs < QUEUE_CONCURRENCY && queue.length) {
      const { el, auto } = takeNext();
      delete el.dataset.rtQueued;
      if (!el.isConnected) continue;
      if (el.dataset.rtStatus || auto && !inViewport(viewportTarget(el))) continue;
      activeJobs++;
      translateItem(el, { auto }).catch(() => {
      }).finally(() => {
        activeJobs--;
        setTimeout(pump, QUEUE_GAP);
      });
    }
  }
  function enqueue(el, auto) {
    if (!el || !el.isConnected || el.dataset.rtStatus || el.dataset.rtQueued) return;
    if (auto && !inViewport(viewportTarget(el))) return;
    el.dataset.rtQueued = "1";
    queue.push({ el, auto });
    pump();
  }
  function onAutoIntersect(entries) {
    for (const entry of entries) {
      const el = entry.target;
      const visible = entry.isIntersecting && (entry.intersectionRatio >= 0.1 || entry.intersectionRect.height >= 40);
      if (visible) {
        if (autoTimers.has(el) || el.dataset.rtStatus) continue;
        autoTimers.set(el, setTimeout(() => {
          autoTimers.delete(el);
          if (config.autoTranslate && autoAllowedHere() && inViewport(viewportTarget(el))) enqueue(el, true);
        }, AUTO_DWELL));
      } else if (autoTimers.has(el)) {
        clearTimeout(autoTimers.get(el));
        autoTimers.delete(el);
      }
    }
  }
  function autoWatch(el) {
    if (!autoIO || !el || autoObserved.has(el)) return;
    autoObserved.add(el);
    autoIO.observe(el);
  }
  function startAuto() {
    if (autoIO || !document.body || typeof IntersectionObserver !== "function") return;
    autoIO = new IntersectionObserver(onAutoIntersect, {
      rootMargin: "-4% 0px -4% 0px",
      threshold: [0, 0.15, 0.4]
    });
    queryAllItems(document).forEach(autoWatch);
  }
  function stopAuto() {
    autoIO?.disconnect();
    autoIO = null;
    clearAutoQueueForNav();
    autoObserved = /* @__PURE__ */ new WeakSet();
  }
  function setAuto(on, { toast = true } = {}) {
    config.autoTranslate = !!on;
    saveConfig();
    if (config.autoTranslate) startAuto();
    else stopAuto();
    if (toast) showToast(on ? "自动翻译已开启" : "自动翻译已关闭", on ? "ok" : "off");
    onAutoChangeFn?.();
  }
  function translateVisibleNow() {
    const els = queryAllItems(document).filter((el) => {
      if (el.dataset.rtStatus) return false;
      const parts = getItemParts(el);
      return parts && inViewport(parts.anchorEl || el) && !shouldSkipItem(parts);
    });
    if (!els.length) {
      showToast("当前屏幕没有需要翻译的内容", "off");
      return;
    }
    els.forEach((el) => enqueue(el, false));
    showToast(`正在批量翻译当前屏幕的 ${els.length} 条内容`);
  }
  function retranslateAll() {
    queue.forEach((j) => {
      delete j.el.dataset.rtQueued;
    });
    queue = [];
    const els = Array.from(document.querySelectorAll("[data-rt-status]")).filter((el) => !el.closest(".rt-overlay"));
    if (!els.length) return;
    els.forEach((el) => {
      resetEl(el);
      if (inViewport(viewportTarget(el))) enqueue(el, false);
    });
    showToast("目标语言已更新，正在重新翻译");
  }
  function clearAllTranslations() {
    queue.forEach((j) => {
      delete j.el.dataset.rtQueued;
    });
    queue = [];
    let n = 0;
    document.querySelectorAll("[data-rt-status]").forEach((el) => {
      if (el.closest(".rt-overlay")) return;
      const had = el.dataset.rtStatus === "translated" || !!boxOf(el);
      const key = el.dataset.rtKey;
      resetEl(el);
      el.dataset.rtStatus = "skipped";
      if (key) el.dataset.rtKey = key;
      if (had) n++;
    });
    showToast(n ? `已还原 ${n} 处译文` : "本页没有需要还原的译文", n ? "ok" : "off");
  }

  // src/panel.js
  var panel = null;
  var lastTab = 0;
  var onInlineBtnChangeFn = null;
  var getPanel = () => panel;
  var setInlineBtnChangeHandler = (fn) => {
    onInlineBtnChangeFn = fn;
  };
  function buildSeg(items, current, onPick) {
    const idx = Math.max(0, items.findIndex(([v]) => v === current));
    const thumb = h("span", { class: "rt-seg-thumb", "aria-hidden": "true" });
    const seg = h("div", { class: "rt-seg", role: "group" });
    seg.style.setProperty("--n", items.length);
    seg.style.setProperty("--i", idx);
    const btns = items.map(([value, label], i) => h("button", {
      type: "button",
      "data-value": value,
      "aria-pressed": String(value === current),
      onClick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        seg.style.setProperty("--i", i);
        btns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === value)));
        onPick(value);
      }
    }, label));
    seg.sync = (val) => {
      const ni = Math.max(0, items.findIndex(([v]) => v === val));
      seg.style.setProperty("--i", ni);
      btns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === val)));
    };
    seg.append(thumb, ...btns);
    return seg;
  }
  function buildSwitch(label, get, set) {
    const sw = h("button", {
      class: "rt-switch",
      type: "button",
      role: "switch",
      "aria-checked": String(!!get()),
      "aria-label": label
    });
    sw.addEventListener("click", () => {
      set(!get());
      sw.setAttribute("aria-checked", String(!!get()));
    });
    sw.sync = () => sw.setAttribute("aria-checked", String(!!get()));
    return sw;
  }
  function buildPreview() {
    const meta = h(
      "div",
      { class: "rt-preview-meta" },
      h("span", { class: "rt-preview-sub" }, "r/explainlikeimfive"),
      h("span", null, "·"),
      h("span", null, "2 小时前")
    );
    const orig = h(
      "div",
      { class: "rt-preview-orig", lang: "en" },
      "ELI5: Where do viruses and diseases come from originally?"
    );
    const box = h("div", { class: "rt-box rt-box-post", "data-rt-type": "post" });
    const mockParts = { type: "post", titleEl: orig, bodyEl: null, rootEl: orig };
    renderResult(box, mockParts, {
      title: "用小学生都能懂的话解释：病毒和疾病最初是从哪儿来的？",
      markdown: "鼠标悬停在帖子或评论上即可直接调用 Reddit 官方移动端接口获取译文。",
      isTranslated: true,
      translatedLanguage: "zh-CN"
    }, () => {
    }, { preview: true });
    return h(
      "div",
      { class: "rt-preview" },
      h("div", { class: "rt-preview-label" }, "实时预览"),
      meta,
      orig,
      box
    );
  }
  function closeSettings() {
    if (!panel) return;
    const { overlay, prevFocus } = panel;
    panel = null;
    overlay.classList.add("rt-closing");
    setTimeout(() => overlay.remove(), motionOn() ? 180 : 0);
    try {
      prevFocus?.focus?.({ preventScroll: true });
    } catch (_) {
    }
  }
  function resetSettings() {
    const prevLang = config.targetLang;
    Object.assign(config, DEFAULTS);
    saveConfig();
    syncRootAttrs();
    if (config.autoTranslate) startAuto();
    else stopAuto();
    syncActiveBoxesMode("all");
    onInlineBtnChangeFn?.();
    if (config.targetLang !== prevLang) retranslateAll();
  }
  function cycleMotion() {
    const i = MOTION_LEVELS.indexOf(config.motion);
    config.motion = MOTION_LEVELS[(i + 1) % MOTION_LEVELS.length];
    saveConfig();
    syncRootAttrs();
    panel?.syncAll?.();
    showToast(`动效：${MOTION_LABELS[config.motion]}`, config.motion === "off" ? "off" : "ok");
  }
  function openSettings() {
    if (panel) {
      closeSettings();
      return;
    }
    refreshTheme(true);
    const prevFocus = document.activeElement;
    const rows = {};
    const row = (title, desc, control, key) => {
      const r = h(
        "div",
        { class: "rt-row" },
        h(
          "div",
          { class: "rt-row-info" },
          h("div", { class: "rt-row-title" }, title),
          h("div", { class: "rt-row-desc" }, desc)
        ),
        control
      );
      if (key) rows[key] = r;
      return r;
    };
    const sec = (text) => h("div", { class: "rt-sec" }, text);
    const divider = () => h("div", { class: "rt-divider" });
    const kbd = (...keys) => h("span", null, keys.map((k) => h("kbd", { class: "rt-kbd" }, k)));
    let autoSwitch = null;
    const syncDeps = () => {
      const dis = (k, v) => {
        const r = rows[k];
        if (!r) return;
        r.dataset.disabled = String(!!v);
        r.inert = !!v;
      };
      dis("scope", !config.autoTranslate);
      dis("delay", config.triggerKey !== "none");
      dis("commentMode", !config.translateComments);
      autoSwitch?.setAttribute("aria-checked", String(config.autoTranslate));
    };
    const switches = [];
    const sw = (key, label, after) => {
      const el = buildSwitch(label, () => config[key], (v) => {
        config[key] = v;
        saveConfig();
        after?.(v);
        syncDeps();
      });
      switches.push(el);
      return el;
    };
    const makeSelect = (options, current, label, onChange) => {
      const sel = h(
        "select",
        { class: "rt-select", "aria-label": label },
        options.map(([v, text]) => h("option", { value: v }, text))
      );
      sel.value = current;
      sel.addEventListener("change", () => onChange(sel.value));
      sel.sync = (v) => {
        sel.value = v;
      };
      return sel;
    };
    const styleSeg = buildSeg(STYLE_OPTIONS, config.style, (v) => {
      config.style = v;
      saveConfig();
      syncRootAttrs();
    });
    const modeSegs = [];
    const modeSeg = (key, kind) => {
      const seg = buildSeg(MODE_OPTIONS, config[key], (v) => {
        config[key] = v;
        saveConfig();
        syncActiveBoxesMode(kind);
      });
      modeSegs.push([seg, key]);
      return seg;
    };
    const motionSeg = buildSeg(MOTION_OPTIONS, config.motion, (v) => {
      config.motion = v;
      saveConfig();
      syncRootAttrs();
    });
    const langSelect = makeSelect(LANG_OPTIONS, config.targetLang, "目标语言", (v) => {
      if (v === config.targetLang) return;
      config.targetLang = v;
      saveConfig();
      retranslateAll();
    });
    const trigSelect = makeSelect(TRIGGER_OPTIONS, config.triggerKey, "触发方式", (v) => {
      config.triggerKey = v;
      saveConfig();
      syncDeps();
    });
    const rangeLabel = () => config.delay === 0 ? "立即" : `${config.delay}ms`;
    const rangeVal = h("span", { class: "rt-range-val" }, rangeLabel());
    const range = h("input", {
      class: "rt-range",
      type: "range",
      min: 0,
      max: 1e3,
      step: 50,
      value: config.delay,
      "aria-label": "悬停延迟"
    });
    range.addEventListener("input", () => {
      config.delay = Number(range.value);
      rangeVal.textContent = rangeLabel();
    });
    range.addEventListener("change", saveConfig);
    const syncRange = () => {
      range.value = config.delay;
      rangeVal.textContent = rangeLabel();
    };
    autoSwitch = buildSwitch("自动翻译", () => config.autoTranslate, (v) => {
      setAuto(v, { toast: false });
      syncDeps();
    });
    const scopeSelect = makeSelect(AUTO_SCOPE_OPTIONS, config.autoScope, "自动翻译范围", (v) => {
      config.autoScope = v;
      saveConfig();
    });
    const pLook = [
      buildPreview(),
      sec("外观样式"),
      row("译文容器风格", "原生融入贴合 Reddit 自身排版，不与评论引导线冲突；也可选柔和卡片或引用线框", styleSeg),
      row(
        "紧凑控制栏",
        "平时淡化译文顶栏并收起视图切换按钮，悬停译文时再显示",
        sw("compactHeader", "紧凑控制栏", () => syncRootAttrs())
      ),
      row("过渡动效", "控制展开与切换动画强度；系统开启「减少动态效果」时自动关闭", motionSeg),
      divider(),
      sec("默认显示方式"),
      row("帖子主楼", "信息流与帖子详情页中标题与正文的默认展示方式", modeSeg("postMode", "post")),
      row("评论回复", "评论区各层级回复的默认展示方式", modeSeg("commentMode", "comment"), "commentMode")
    ];
    const pTrigger = [
      sec("手动触发"),
      row("目标语言", "跟随浏览器语言或锁定官方支持语种；切换后视野内译文会立即重译", langSelect),
      row("悬停触发方式", "直接悬停，或按住修饰键时触发（普通组合键如 Ctrl+C 不会误触）", trigSelect),
      row(
        "悬停响应延迟",
        "仅在「鼠标直接悬停」时生效；使用修饰键时立即翻译",
        h("div", { class: "rt-range-wrap" }, range, rangeVal),
        "delay"
      ),
      row(
        "显示行内「翻译」按钮",
        "在帖子和评论旁附加轻量点击按钮，方便触屏或偏好点击操作",
        sw("showInlineButton", "显示行内按钮", () => {
          syncRootAttrs();
          onInlineBtnChangeFn?.();
        })
      ),
      divider(),
      sec("自动翻译"),
      row("滚动自动翻译", "浏览停稳后自动批量翻译视野内的外语帖子与评论（遇 429 自动暂停退避）", autoSwitch),
      row("自动翻译范围", "选择在哪些页面启用自动翻译", scopeSelect, "scope")
    ];
    const updateClearBtn = () => {
      clearBtn.textContent = `清除缓存 (${cache.size})`;
    };
    const clearBtn = h("button", { class: "rt-pill-btn", type: "button" }, `清除缓存 (${cache.size})`);
    clearBtn.addEventListener("click", () => {
      clearCaches();
      clearBtn.textContent = "已清除";
      setTimeout(updateClearBtn, 1300);
    });
    const tokenBtn = h("button", { class: "rt-pill-btn", type: "button" }, "重置 Token");
    tokenBtn.addEventListener("click", () => {
      clearTokenCache();
      showToast("已清除官方接口匿名 Token，下次翻译将自动重新获取");
    });
    const pBehave = [
      sec("翻译范围"),
      row(
        "翻译评论区",
        "启用后支持悬停或自动批量翻译帖子下的各级评论",
        sw("translateComments", "翻译评论区", () => {
          if (config.autoTranslate) {
            stopAuto();
            startAuto();
          }
        })
      ),
      row(
        "跳过目标语言内容",
        "自动检测中文、日文、泰文等脚本，避免重复翻译",
        sw("skipSame", "跳过目标语言内容")
      ),
      divider(),
      sec("缓存与凭证"),
      row(
        "本地持久化缓存",
        "刷新页面后复用已翻译内容（最多 1000 条，保留 3 天）",
        sw("persistCache", "本地持久化缓存", (v) => {
          if (v) persistCacheSoon();
          else writeStore(CACHE_KEY, []);
        })
      ),
      row("官方移动端匿名 Token", "自动向 Reddit 官方接口申请 24 小时匿名凭证；如遇 401/403 可重置", tokenBtn),
      divider(),
      sec("快捷键"),
      h(
        "div",
        { class: "rt-keys" },
        h("div", null, h("span", null, "打开 / 关闭设置"), kbd("Alt", "Shift", "T")),
        h("div", null, h("span", null, "开关自动翻译"), kbd("Alt", "Shift", "A")),
        h("div", null, h("span", null, "翻译当前屏幕所有内容"), kbd("Alt", "Shift", "G")),
        h("div", null, h("span", null, "强制翻译鼠标所在的帖子/评论"), kbd("Alt", "Shift", "F")),
        h("div", null, h("span", null, "还原本页全部译文"), kbd("Alt", "Shift", "R")),
        h("div", null, h("span", null, "循环切换动效档位"), kbd("Alt", "Shift", "M"))
      )
    ];
    const TABS = [["外观", pLook], ["触发", pTrigger], ["行为", pBehave]];
    const pages = TABS.map(([, items], i) => {
      const p = h("div", { class: "rt-page", role: "tabpanel", id: `rt-page-${i}`, "aria-labelledby": `rt-tab-${i}` }, items);
      Array.from(p.children).forEach((c, j) => c.style.setProperty("--rt-d", j));
      return p;
    });
    const body = h("div", { class: "rt-panel-body" }, pages);
    const tabsEl = h("div", { class: "rt-ptabs", role: "tablist", "aria-label": "设置分类" });
    const tabBtns = TABS.map(([label], i) => h("button", {
      class: "rt-ptab",
      type: "button",
      role: "tab",
      id: `rt-tab-${i}`,
      "aria-controls": `rt-page-${i}`,
      onClick: () => selectTab(i),
      onKeydown: (e) => {
        const key = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
        if (key === void 0) return;
        e.preventDefault();
        selectTab((key + TABS.length) % TABS.length, true);
      }
    }, label));
    tabsEl.append(...tabBtns);
    body.addEventListener("scroll", () => tabsEl.classList.toggle("rt-scrolled", body.scrollTop > 4), { passive: true });
    function selectTab(i, focus = false) {
      lastTab = i;
      tabBtns.forEach((b, j) => {
        b.setAttribute("aria-selected", String(j === i));
        b.tabIndex = j === i ? 0 : -1;
      });
      pages.forEach((p, j) => {
        p.hidden = j !== i;
      });
      body.scrollTop = 0;
      tabsEl.classList.remove("rt-scrolled");
      updateClearBtn();
      if (focus) tabBtns[i].focus({ preventScroll: true });
    }
    const syncAll = () => {
      styleSeg.sync(config.style);
      motionSeg.sync(config.motion);
      modeSegs.forEach(([seg, key]) => seg.sync(config[key]));
      langSelect.sync(config.targetLang);
      trigSelect.sync(config.triggerKey);
      scopeSelect.sync(config.autoScope);
      syncRange();
      autoSwitch.sync();
      switches.forEach((s) => s.sync());
      updateClearBtn();
      syncDeps();
    };
    const resetBtn = h("button", { class: "rt-pill-btn", type: "button", "data-danger": "true" }, "重置设置");
    let resetTimer = 0;
    resetBtn.addEventListener("click", () => {
      if (!resetTimer) {
        resetBtn.textContent = "再点一次确认重置";
        resetTimer = setTimeout(() => {
          resetTimer = 0;
          resetBtn.textContent = "重置设置";
        }, 2500);
        return;
      }
      clearTimeout(resetTimer);
      resetTimer = 0;
      resetBtn.textContent = "重置设置";
      resetSettings();
      syncAll();
      showToast("已恢复默认设置");
    });
    const closeBtn = h("button", {
      class: "rt-close-btn",
      type: "button",
      title: "关闭",
      "aria-label": "关闭",
      onClick: closeSettings
    }, icon("close", 18));
    const overlay = h(
      "div",
      { class: "rt-overlay" },
      h(
        "div",
        { class: "rt-panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "rt-panel-title" },
        h(
          "div",
          { class: "rt-panel-head" },
          h(
            "div",
            { class: "rt-panel-head-left" },
            h("span", { class: "rt-panel-badge", "aria-hidden": "true" }, icon("reddit", 18)),
            h("div", { class: "rt-panel-title", id: "rt-panel-title" }, "Reddit 翻译设置")
          ),
          closeBtn
        ),
        tabsEl,
        body,
        h(
          "div",
          { class: "rt-panel-foot" },
          h("span", { class: "rt-foot-actions" }, clearBtn, resetBtn),
          h("span", null, `v${VERSION}`)
        )
      )
    );
    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay) closeSettings();
    });
    overlay.addEventListener("keydown", (e) => {
      if (!(e.altKey && e.shiftKey)) e.stopPropagation();
      if (e.key === "Escape") {
        closeSettings();
        return;
      }
      if (e.key === "Tab") {
        const f = Array.from(overlay.querySelectorAll("button:not([disabled]), select:not([disabled]), input:not([disabled])")).filter((n) => n.tabIndex >= 0 && n.getClientRects().length > 0 && !n.closest("[inert]"));
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });
    overlay.addEventListener("click", stopEvt);
    syncDeps();
    selectTab(lastTab);
    document.body.appendChild(overlay);
    panel = { overlay, prevFocus, syncDeps, syncAll };
    closeBtn.focus({ preventScroll: true });
  }
  function registerMenuCommands() {
    if (typeof GM_registerMenuCommand !== "function") return;
    const reg = (name, fn) => {
      try {
        GM_registerMenuCommand(name, fn);
      } catch (_) {
      }
    };
    reg("⚙️ 翻译设置", openSettings);
    reg("⚡ 开关自动翻译", () => setAuto(!config.autoTranslate));
    reg("🌐 翻译当前屏幕所有内容", translateVisibleNow);
    reg("↩️ 还原本页全部译文", clearAllTranslations);
    reg("🎞️ 切换动效档位", cycleMotion);
    reg("🧹 清除译文缓存", () => {
      clearCaches();
      showToast("译文缓存已清除");
    });
    reg("🔑 重置匿名 OAuth Token", () => {
      clearTokenCache();
      showToast("已清除官方接口 Token 缓存");
    });
  }

  // src/index.js
  var hoverTimer = null;
  var currentEl = null;
  var hoverBox = null;
  var lastX = -1;
  var lastY = -1;
  var movedSinceScroll = true;
  var MOD_KEYS = { alt: ["Alt"], ctrl: ["Control", "Meta"], shift: ["Shift"] };
  function modifierMatched(e) {
    if (config.triggerKey === "alt") return e.altKey;
    if (config.triggerKey === "ctrl") return e.ctrlKey || e.metaKey;
    if (config.triggerKey === "shift") return e.shiftKey;
    return true;
  }
  function armTranslation(el, immediate = false) {
    clearTimeout(hoverTimer);
    if (!el || !el.isConnected) return;
    const st = el.dataset.rtStatus;
    if (st === "translating" || st === "translated" || st === "skipped") return;
    const parts = getItemParts(el);
    if (!parts) return;
    if (shouldSkipItem(parts)) {
      el.dataset.rtStatus = "skipped";
      return;
    }
    const left = getPausedUntil() - Date.now();
    if (left > 0) {
      notePaused(left);
      return;
    }
    if (immediate || config.delay <= 0) {
      translateItem(el);
    } else {
      hoverTimer = setTimeout(() => {
        if (currentEl === el) translateItem(el);
      }, config.delay);
    }
  }
  function onMouseOver(e) {
    const target = e.target && e.target.closest ? e.target : null;
    if (!target) return;
    if (target.closest(".rt-overlay")) return;
    if (hoverBox && hoverBox.contains(target)) return;
    hoverBox = target.closest(".rt-box");
    const el = findItemFromTarget(target);
    if (!el || el === currentEl) return;
    currentEl = el;
    if (!modifierMatched(e)) return;
    if (!movedSinceScroll) return;
    armTranslation(el, config.triggerKey !== "none");
  }
  function onMouseMove(e) {
    if (e.clientX === lastX && e.clientY === lastY) return;
    lastX = e.clientX;
    lastY = e.clientY;
    if (movedSinceScroll) return;
    movedSinceScroll = true;
    if (currentEl && currentEl.isConnected && modifierMatched(e)) {
      armTranslation(currentEl, config.triggerKey !== "none");
    }
  }
  function onScroll(e) {
    if (e?.target && e.target !== document && e.target !== document.documentElement && e.target !== document.body && e.target.closest?.(".rt-overlay")) {
      return;
    }
    movedSinceScroll = false;
    clearTimeout(hoverTimer);
    hoverTimer = null;
  }
  function onMouseOut(e) {
    const related = e.relatedTarget;
    if (hoverBox && (!related || !hoverBox.contains(related))) hoverBox = null;
    if (!currentEl) return;
    if (!related || !currentEl.contains(related)) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
      currentEl = null;
    }
  }
  function forceTranslateHovered() {
    let el = currentEl && currentEl.isConnected ? currentEl : null;
    if (!el && hoverBox?.isConnected) el = rootElOfBox(hoverBox);
    if (!el || el.closest?.(".rt-overlay")) {
      showToast("请先把鼠标悬停在要翻译的帖子或评论上", "off");
      return;
    }
    if (el.dataset.rtStatus === "translating") return;
    const hasResult = el.dataset.rtStatus === "translated" && !!boxOf(el);
    translateItem(el, { force: !hasResult });
  }
  function onKeyDown(e) {
    if (isEditable(e.target)) {
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === "KeyT") {
        e.preventDefault();
        openSettings();
      }
      return;
    }
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (e.code === "KeyT") {
        e.preventDefault();
        openSettings();
        return;
      }
      if (e.code === "KeyA") {
        e.preventDefault();
        setAuto(!config.autoTranslate);
        return;
      }
      if (e.code === "KeyG") {
        e.preventDefault();
        translateVisibleNow();
        return;
      }
      if (e.code === "KeyF") {
        e.preventDefault();
        forceTranslateHovered();
        return;
      }
      if (e.code === "KeyR") {
        e.preventDefault();
        clearAllTranslations();
        return;
      }
      if (e.code === "KeyM") {
        e.preventDefault();
        cycleMotion();
        return;
      }
    }
    if (currentEl && !e.repeat && config.triggerKey !== "none" && MOD_KEYS[config.triggerKey]?.includes(e.key) && modifierMatched(e)) {
      armTranslation(currentEl, true);
    }
  }
  function mountInlineButtonsIn(scope = document) {
    if (!config.showInlineButton) return;
    queryAllItems(scope).forEach((el) => {
      ensureInlineButton(el, (target) => {
        const box = boxOf(target);
        if (box && box.dataset.state === "done") {
          const nextView = box.dataset.view === "original" ? "bilingual" : "original";
          box._setView?.(nextView);
        } else {
          translateItem(target, { force: true });
        }
      });
    });
  }
  var pendingNodes = /* @__PURE__ */ new Set();
  var flushTimer = 0;
  function onMutations(mutations) {
    let any = false;
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.closest?.(OWN_SEL)) continue;
        pendingNodes.add(n);
        any = true;
      }
    }
    if (any && !flushTimer) flushTimer = setTimeout(flushMutations, 110);
  }
  function flushMutations() {
    flushTimer = 0;
    const rawSet = new Set(pendingNodes);
    pendingNodes.clear();
    const autoIO2 = getAutoIO();
    if (!autoIO2 && !config.showInlineButton) return;
    for (const n of rawSet) {
      if (!n.isConnected) continue;
      let covered = false;
      for (let p = n.parentElement; p; p = p.parentElement) {
        if (rawSet.has(p)) {
          covered = true;
          break;
        }
      }
      if (covered) continue;
      const items = [];
      if (getItemParts(n)) items.push(n);
      if (n.childElementCount > 0) queryAllItems(n).forEach((it) => items.push(it));
      for (const it of items) {
        if (autoIO2) autoWatch(it);
        if (config.showInlineButton) {
          ensureInlineButton(it, (target) => translateItem(target, { force: true }));
        }
      }
    }
  }
  function listenRemoteConfig() {
    if (typeof GM_addValueChangeListener !== "function") return;
    try {
      GM_addValueChangeListener(CFG_KEY, (_name, _old, val, remote) => {
        if (!remote || !val || typeof val !== "object") return;
        const prevLang = config.targetLang;
        Object.assign(config, sanitize(val));
        syncRootAttrs();
        if (config.autoTranslate) startAuto();
        else stopAuto();
        syncActiveBoxesMode("all");
        if (config.showInlineButton) mountInlineButtonsIn(document);
        getPanel()?.syncAll?.();
        if (config.targetLang !== prevLang) retranslateAll();
      });
    } catch (_) {
    }
  }
  var initialized = false;
  var lastHref = typeof location !== "undefined" ? location.href : "";
  function handleUrlChange() {
    if (typeof location === "undefined" || location.href === lastHref) return;
    lastHref = location.href;
    clearAutoQueueForNav();
    setTimeout(() => {
      if (getAutoIO()) queryAllItems(document).forEach(autoWatch);
      if (config.showInlineButton) mountInlineButtonsIn(document);
    }, 350);
  }
  function init() {
    if (initialized || !document.body) return;
    initialized = true;
    injectStyles();
    refreshTheme(true);
    observeTheme();
    loadPersistedCache();
    document.addEventListener("mouseover", onMouseOver, { passive: true });
    document.addEventListener("mouseout", onMouseOut, { passive: true });
    document.addEventListener("mousemove", onMouseMove, { passive: true });
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flushCache();
      else pump();
    });
    window.addEventListener("pagehide", flushCache);
    window.addEventListener("popstate", handleUrlChange);
    if (typeof window.onurlchange !== "undefined") {
      window.addEventListener("urlchange", handleUrlChange);
    }
    new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true });
    listenRemoteConfig();
    if (config.autoTranslate) startAuto();
    if (config.showInlineButton) {
      mountInlineButtonsIn(document);
      setTimeout(() => mountInlineButtonsIn(document), 800);
    }
  }
  function bootstrap() {
    if (!rootEl || rootEl.hasAttribute("data-rt-loaded")) return;
    rootEl.setAttribute("data-rt-loaded", VERSION);
    setSettingsOpener(openSettings);
    setAutoChangeHandler(() => getPanel()?.syncDeps?.());
    setInlineBtnChangeHandler(() => mountInlineButtonsIn(document));
    registerMenuCommands();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
  bootstrap();
})();
