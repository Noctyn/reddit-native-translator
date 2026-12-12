import { rootEl } from './constants.js';
import { config } from './config.js';
import { debounce } from './dom.js';

/* =====================================================================
 * Reddit 原生主题与动效管理（自动贴合 Shreddit 亮色/暗色与 Old Reddit）
 * ===================================================================== */
const REDDIT_BLUE_LIGHT = { r: 0, g: 69, b: 172 };   // Reddit RPL Action Blue (#0045AC)
const REDDIT_BLUE_DARK = { r: 100, g: 162, b: 255 }; // Reddit Dark Link/Action Blue (#64A2FF)
let lastThemeAt = 0;

const reducedMQ = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

export const motionLevel = () => (reducedMQ.matches ? 'off' : config.motion);
export const motionOn = () => motionLevel() !== 'off';
export const motionFull = () => motionLevel() === 'full';

export function parseRGB(str) {
    const m = (str || '').match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+%?))?/);
    if (!m) return null;
    let a = 1;
    if (m[4] !== undefined) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
}

export function computeAccentContrast(r, g, b, theme) {
    const rgb = `${r}, ${g}, ${b}`;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const onAccent = lum > 0.68 ? '#0f1a1c' : '#ffffff';
    const inkRgb = (theme === 'light' && lum > 0.62)
        ? `${Math.round(r * 0.68)}, ${Math.round(g * 0.65)}, ${Math.round(b * 0.55)}`
        : rgb;
    return { rgb, onAccent, inkRgb };
}

export function syncRootAttrs() {
    if (!rootEl) return;
    const set = (k, v) => { if (rootEl.dataset[k] !== v) rootEl.dataset[k] = v; };
    set('rtStyle', config.style);
    set('rtMotion', motionLevel());
    set('rtCompact', config.compactHeader ? 'on' : 'off');
    set('rtInlineBtn', config.showInlineButton ? 'on' : 'off');
}

export function setRootVar(name, value) {
    if (rootEl && rootEl.style.getPropertyValue(name) !== value) {
        rootEl.style.setProperty(name, value);
    }
}

export function detectTheme() {
    if (rootEl) {
        const cls = `${rootEl.className || ''} ${document.body?.className || ''}`;
        if (/\btheme-dark\b|\bdark-theme\b|\bdark\b/.test(cls)) return 'dark';
        if (/\btheme-light\b|\blight-theme\b/.test(cls)) return 'light';
    }
    if (document.body && typeof getComputedStyle === 'function') {
        const bg = parseRGB(getComputedStyle(document.body).backgroundColor);
        if (bg && bg.a > 0) {
            const sum = bg.r + bg.g + bg.b;
            return sum > 380 ? 'light' : (sum < 42 ? 'dark' : 'dim');
        }
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function refreshTheme(force = true) {
    if (!document.body || !rootEl) return;
    const now = Date.now();
    if (!force && now - lastThemeAt < 15000) return;
    lastThemeAt = now;

    const theme = detectTheme();
    if (rootEl.dataset.rtTheme !== theme) rootEl.dataset.rtTheme = theme;
    syncRootAttrs();

    const base = theme === 'light' ? REDDIT_BLUE_LIGHT : REDDIT_BLUE_DARK;
    const { rgb, onAccent, inkRgb } = computeAccentContrast(base.r, base.g, base.b, theme);
    setRootVar('--rt-accent-rgb', rgb);
    setRootVar('--rt-on-accent', onAccent);
    setRootVar('--rt-accent-ink-rgb', inkRgb);
}

export function observeTheme() {
    const run = debounce(() => requestAnimationFrame(() => refreshTheme(true)), 120);
    if (rootEl) {
        new MutationObserver(run).observe(rootEl, { attributes: true, attributeFilter: ['class', 'style'] });
    }
    if (document.body) {
        new MutationObserver(run).observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
    }
    try { reducedMQ.addEventListener?.('change', () => refreshTheme(true)); } catch (_) { /* ignore */ }
}
