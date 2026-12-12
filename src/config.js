import {
    AUTO_SCOPE_OPTIONS,
    BOOL_KEYS,
    CFG_KEY,
    DEFAULTS,
    LANG_OPTIONS,
    MODES,
    MOTION_LEVELS,
    STYLE_OPTIONS,
    TRIGGER_OPTIONS,
} from './constants.js';

/* =====================================================================
 * 配置读取、校验与持久化（兼容 GM_* 与 localStorage 回退）
 * ===================================================================== */
export function readStore(key, fallback) {
    try {
        if (typeof GM_getValue === 'function') return GM_getValue(key, fallback);
    } catch (_) { /* ignore */ }
    try {
        const v = localStorage.getItem(key);
        return v !== null ? JSON.parse(v) : fallback;
    } catch (_) {
        return fallback;
    }
}

export function writeStore(key, value) {
    try {
        if (typeof GM_setValue === 'function') {
            GM_setValue(key, value);
            return;
        }
    } catch (_) { /* ignore */ }
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (_) { /* ignore */ }
}

export function removeStore(key) {
    try {
        if (typeof GM_deleteValue === 'function') {
            GM_deleteValue(key);
            return;
        }
    } catch (_) { /* ignore */ }
    try {
        localStorage.removeItem(key);
    } catch (_) { /* ignore */ }
}

export const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);

export function normalizeMotion(v, fallback) {
    if (v === true) return 'full';
    if (v === false) return 'off';
    return oneOf(v, MOTION_LEVELS, fallback);
}

export function sanitize(input) {
    const raw = {};
    if (input && typeof input === 'object') {
        for (const [k, v] of Object.entries(input)) {
            if (v !== undefined && v !== null) raw[k] = v;
        }
    }
    const c = { ...DEFAULTS, ...raw };
    const normalizedStyle = c.style === 'minimal' ? 'native' : c.style;
    c.style = oneOf(normalizedStyle, STYLE_OPTIONS.map((o) => o[0]), DEFAULTS.style);

    // 兼容旧版单 mode 字段迁移
    const legacyMode = oneOf(raw.mode, MODES, null);
    c.postMode = oneOf(raw.postMode, MODES, legacyMode || DEFAULTS.postMode);
    c.commentMode = oneOf(raw.commentMode, MODES, legacyMode || DEFAULTS.commentMode);

    const d = Number(c.delay);
    c.delay = Number.isFinite(d) ? Math.min(1000, Math.max(0, Math.round(d))) : DEFAULTS.delay;
    c.targetLang = oneOf(c.targetLang, LANG_OPTIONS.map((o) => o[0]), DEFAULTS.targetLang);
    c.triggerKey = oneOf(c.triggerKey, TRIGGER_OPTIONS.map((o) => o[0]), DEFAULTS.triggerKey);
    c.autoScope = oneOf(c.autoScope, AUTO_SCOPE_OPTIONS.map((o) => o[0]), DEFAULTS.autoScope);
    c.motion = normalizeMotion(c.motion, DEFAULTS.motion);

    for (const k of BOOL_KEYS) c[k] = !!c[k];
    return c;
}

export function loadConfig() {
    const saved = readStore(CFG_KEY, null);
    if (saved && typeof saved === 'object') return sanitize(saved);
    // 兼容 v1.0.0 独立键名平滑升级
    const legacyLang = readStore('rt_target_lang', undefined);
    const legacyMode = readStore('rt_display_mode', undefined);
    const legacyAuto = readStore('rt_auto_translate', undefined);
    if (legacyLang !== undefined || legacyMode !== undefined || legacyAuto !== undefined) {
        return sanitize({
            targetLang: legacyLang,
            mode: legacyMode,
            autoTranslate: legacyAuto,
        });
    }
    return sanitize(null);
}

export const config = loadConfig();
export const saveConfig = () => writeStore(CFG_KEY, config);
