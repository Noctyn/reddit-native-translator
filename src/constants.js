/* =====================================================================
 * 全局常量 / 官方移动端接口配置 / 选择器 / 默认配置
 * ===================================================================== */
export const VERSION = (typeof GM_info !== 'undefined' && GM_info?.script?.version)
    || (typeof __RT_VERSION__ !== 'undefined' ? __RT_VERSION__ : '2.0.0');

export const rootEl = typeof document !== 'undefined' ? document.documentElement : null;

// 从官方 Android 安装包 com.reddit.frontpage (2026.50.0 / Build 2650001) 提取的移动端接口常量
export const API_CONFIG = Object.freeze({
    TOKEN_URL: 'https://www.reddit.com/auth/v2/oauth/access-token/loid',
    GQL_URL: 'https://gql-fed.reddit.com/',
    // 官方 Android 客户端公开 OAuth Client ID（无密钥的 Installed App Public Client）
    MOBILE_CLIENT_ID: 'ohXpoqrZYub1kg',
    MOBILE_USER_AGENT: 'Reddit/Version 2026.50.0/Build 2650001/Android 15',
    TOKEN_SCOPES: ['*', 'email', 'pii', 'adsread', 'adsedit'],
    PERSISTED_QUERIES: {
        TranslationsPosts: 'd3bcb8b440dc70f88959ec19d8ff26921e1a1a18d8faab8f4e2a6b063c8ddd68',
        TranslationsComments: 'd73e4cd30883f72d857e15eb38ee36dfe01d24cc2133a3a0173630508ff55ff5',
    },
    BATCH_DELAY_MS: 120,
    MAX_POSTS_PER_BATCH: 12,
    MAX_COMMENTS_PER_BATCH: 20,
    REQUEST_TIMEOUT_MS: 20000,
});

export const SHREDDIT_POST_SEL = 'shreddit-post[id^="t3_"]';
export const SHREDDIT_COMMENT_SEL = 'shreddit-comment[thingid^="t1_"]';
export const OLD_POST_SEL = 'div.thing.link[data-fullname^="t3_"]';
export const OLD_COMMENT_SEL = 'div.thing.comment[data-fullname^="t1_"]';
export const OWN_SEL = '.rt-box, .rt-overlay, .rt-toast-host, .rt-expand-btn, .rt-inline-btn-wrap';

export const EASE = 'cubic-bezier(.22, 1, .36, 1)';
export const CLAMP_HEIGHT = 260;

export const CFG_KEY = 'rt_config_v2';
export const CACHE_KEY = 'rt_cache_v2';
export const TOKEN_KEY = 'rt_loid_token_v2';
export const DEVICE_ID_KEY = 'rt_mobile_device_id_v2';

export const MODES = ['replace', 'bilingual', 'original'];
export const MODE_TO_VIEW = { replace: 'translation', bilingual: 'bilingual', original: 'original' };
export const VIEW_TO_MODE = { translation: 'replace', bilingual: 'bilingual', original: 'original' };
export const MOTION_LEVELS = ['off', 'medium', 'full'];

export const DEFAULTS = Object.freeze({
    style: 'native',            // 'native' 原生融入 | 'card' 柔和卡片 | 'quote' 引用线框
    postMode: 'bilingual',      // 帖子默认显示：'replace' 译文 | 'bilingual' 对照 | 'original' 原文
    commentMode: 'bilingual',   // 评论默认显示：'replace' 译文 | 'bilingual' 对照 | 'original' 原文
    delay: 200,                 // 悬停触发延迟 (ms)
    targetLang: 'auto',         // 'auto' = 跟随浏览器语言，否则指定官方支持的语种代码
    triggerKey: 'none',         // 'none' 直接悬停 | 'alt' | 'ctrl' | 'shift'
    skipSame: true,             // 跳过已是目标语言的内容
    autoTranslate: false,       // 自动翻译：滚动浏览时自动翻译视野内停留的帖子与评论
    autoScope: 'all',           // 'all' 信息流与详情页 | 'detail' 仅帖子详情页
    translateComments: true,    // 是否翻译评论
    showInlineButton: false,    // 是否在每条帖子/评论旁额外挂载轻量行内「译」按钮
    persistCache: true,         // 持久化译文缓存 (最多 1000 条，有效期 3 天)
    compactHeader: false,       // 紧凑顶栏：未悬停时淡化来源并隐藏视图切换控件
    motion: 'full',             // 动效档位：'off' 无动画 | 'medium' 中等 | 'full' 全动画
});

export const BOOL_KEYS = [
    'skipSame',
    'autoTranslate',
    'translateComments',
    'showInlineButton',
    'persistCache',
    'compactHeader',
];

export const STYLE_OPTIONS = [
    ['native', '原生融入'],
    ['card', '柔和卡片'],
    ['quote', '引用线框'],
];

export const MODE_OPTIONS = [
    ['replace', '译文'],
    ['bilingual', '对照'],
    ['original', '原文'],
];

export const MOTION_OPTIONS = [
    ['off', '无动画'],
    ['medium', '中等'],
    ['full', '全动画'],
];

export const MOTION_LABELS = {
    off: '无动画',
    medium: '中等动画',
    full: '全动画',
};

// 已通过官方 gql-fed.reddit.com 实测验证支持的目标语种列表
export const LANG_OPTIONS = [
    ['auto', '跟随浏览器语言'],
    ['zh-CN', '简体中文'],
    ['zh-TW', '繁體中文'],
    ['en', 'English'],
    ['ja', '日本語'],
    ['fr', 'Français'],
    ['de', 'Deutsch'],
    ['es', 'Español'],
    ['pt-BR', 'Português (BR)'],
    ['it', 'Italiano'],
    ['nl', 'Nederlands'],
    ['pl', 'Polski'],
    ['th', 'ไทย'],
    ['hi', 'हिन्दी'],
];

export const TRIGGER_OPTIONS = [
    ['none', '鼠标直接悬停'],
    ['alt', '按住 Alt + 悬停'],
    ['ctrl', '按住 Ctrl + 悬停'],
    ['shift', '按住 Shift + 悬停'],
];

export const AUTO_SCOPE_OPTIONS = [
    ['all', '信息流与详情页'],
    ['detail', '仅帖子详情页'],
];
