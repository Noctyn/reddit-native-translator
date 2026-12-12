/* =====================================================================
 * 轻量 DOM / SVG 图标 / 剪贴板工具（兼容 Trusted Types，零 innerHTML）
 * ===================================================================== */
export const stopEvt = (e) => e.stopPropagation();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const debounce = (fn, ms, maxWait) => {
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

// 输入框 / 编辑器内的按键不应触发快捷键或悬停修饰键翻译
export const isEditable = (t) => !!t && (t.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
        if (v == null || v === false) continue;
        if (/^on[A-Z]/.test(k)) el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) {
        if (c == null || c === false) continue;
        el.append(typeof c === 'object' && c.nodeType ? c : String(c));
    }
    return el;
}

export const SVG_NS = 'http://www.w3.org/2000/svg';

export const ICONS = {
    reddit: {
        viewBox: '0 0 24 24',
        filled: true,
        nodes: [
            ['path', {
                d: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm5.8 11.33c.02.16.03.33.03.5 0 2.55-2.97 4.62-6.63 4.62-3.66 0-6.63-2.07-6.63-4.62 0-.17.01-.34.03-.5a1.55 1.55 0 0 1-.82-1.36 1.56 1.56 0 0 1 2.66-1.1 7.6 7.6 0 0 1 4.18-1.31l.79-3.73a.35.35 0 0 1 .41-.27l2.63.56a1.1 1.1 0 1 1-.14.68l-2.31-.49-.68 3.24a7.56 7.56 0 0 1 4.07 1.32 1.56 1.56 0 1 1 1.41 2.46zM9.2 12.2a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2zm5.6 0a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2zm-5.26 3.57c.68.68 1.98.73 2.46.73.48 0 1.78-.05 2.46-.73a.34.34 0 0 0-.48-.48c-.44.44-1.38.59-1.98.59-.6 0-1.54-.15-1.98-.59a.34.34 0 1 0-.48.48z',
            }],
        ],
    },
    translate: {
        nodes: [
            ['path', { d: 'm5 8 6 6' }],
            ['path', { d: 'm4 14 6-6 2-3' }],
            ['path', { d: 'M2 5h12' }],
            ['path', { d: 'M7 2h1' }],
            ['path', { d: 'm22 22-5-10-5 10' }],
            ['path', { d: 'M14 18h6' }],
        ],
    },
    copy: {
        nodes: [
            ['rect', { width: 14, height: 14, x: 8, y: 8, rx: 2, ry: 2 }],
            ['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }],
        ],
    },
    check: { nodes: [['path', { d: 'M20 6 9 17l-5-5' }]] },
    refresh: {
        nodes: [
            ['path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }],
            ['path', { d: 'M21 3v5h-5' }],
            ['path', { d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }],
            ['path', { d: 'M8 16H3v5' }],
        ],
    },
    settings: {
        nodes: [
            ['circle', { cx: 12, cy: 12, r: 3 }],
            ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z' }],
        ],
    },
    close: { nodes: [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]] },
    alert: {
        nodes: [
            ['circle', { cx: 12, cy: 12, r: 10 }],
            ['line', { x1: 12, x2: 12, y1: 8, y2: 12 }],
            ['line', { x1: 12, x2: 12.01, y1: 16, y2: 16 }],
        ],
    },
    zap: { nodes: [['polygon', { points: '13 2 3 14 12 14 11 22 21 10 12 10 13 2' }]] },
    pause: {
        nodes: [
            ['rect', { x: 6, y: 4, width: 4, height: 16, rx: 1 }],
            ['rect', { x: 14, y: 4, width: 4, height: 16, rx: 1 }],
        ],
    },
};

export function icon(name, size = 14) {
    const def = ICONS[name] || ICONS.translate;
    const svg = document.createElementNS(SVG_NS, 'svg');
    const attrs = def.filled
        ? {
            viewBox: def.viewBox || '0 0 24 24',
            width: size,
            height: size,
            fill: 'currentColor',
            'aria-hidden': 'true',
            class: 'rt-icon',
        }
        : {
            viewBox: def.viewBox || '0 0 24 24',
            width: size,
            height: size,
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': 1.9,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'aria-hidden': 'true',
            class: 'rt-icon',
        };
    for (const k in attrs) svg.setAttribute(k, attrs[k]);
    for (const [tag, a] of def.nodes) {
        const n = document.createElementNS(SVG_NS, tag);
        for (const k in a) n.setAttribute(k, a[k]);
        svg.appendChild(n);
    }
    return svg;
}

export async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (_) { /* fall through */ }
    try {
        const ta = h('textarea', { style: 'position:fixed;top:0;left:0;opacity:0' });
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
    } catch (_) {
        return false;
    }
}

export function inViewport(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
}

export const isOldReddit = () => typeof location !== 'undefined' && location.hostname === 'old.reddit.com';
export const isDetailPage = () => typeof location !== 'undefined' && /\/comments\/[a-z0-9]+/i.test(location.pathname);

export function copySlotAttribute(sourceEl, targetEl) {
    if (!sourceEl || !targetEl) return;
    const slotName = sourceEl.getAttribute?.('slot');
    if (slotName) targetEl.setAttribute('slot', slotName);
}

export function generateUuidV4() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}
