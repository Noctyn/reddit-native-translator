import {
    AUTO_SCOPE_OPTIONS,
    CACHE_KEY,
    DEFAULTS,
    LANG_OPTIONS,
    MODE_OPTIONS,
    MOTION_LABELS,
    MOTION_LEVELS,
    MOTION_OPTIONS,
    STYLE_OPTIONS,
    TRIGGER_OPTIONS,
    VERSION,
} from './constants.js';
import { config, saveConfig, writeStore } from './config.js';
import { h, icon, stopEvt } from './dom.js';
import { motionOn, refreshTheme, syncRootAttrs } from './theme.js';
import { showToast } from './toast.js';
import { cache, clearCaches, persistCacheSoon } from './cache.js';
import { clearTokenCache } from './api.js';
import { renderResult, syncActiveBoxesMode } from './render.js';
import {
    clearAllTranslations,
    retranslateAll,
    setAuto,
    startAuto,
    stopAuto,
    translateVisibleNow,
} from './queue.js';

/* =====================================================================
 * Reddit 原生风格设置弹窗（胶囊标签页 + 模拟帖实时预览 + 选项联动）
 * ===================================================================== */
let panel = null;
let lastTab = 0;
let onInlineBtnChangeFn = null;

export const getPanel = () => panel;
export const setInlineBtnChangeHandler = (fn) => { onInlineBtnChangeFn = fn; };

export function buildSeg(items, current, onPick) {
    const idx = Math.max(0, items.findIndex(([v]) => v === current));
    const thumb = h('span', { class: 'rt-seg-thumb', 'aria-hidden': 'true' });
    const seg = h('div', { class: 'rt-seg', role: 'group' });
    seg.style.setProperty('--n', items.length);
    seg.style.setProperty('--i', idx);
    const btns = items.map(([value, label], i) => h('button', {
        type: 'button',
        'data-value': value,
        'aria-pressed': String(value === current),
        onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            seg.style.setProperty('--i', i);
            btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === value)));
            onPick(value);
        },
    }, label));
    seg.sync = (val) => {
        const ni = Math.max(0, items.findIndex(([v]) => v === val));
        seg.style.setProperty('--i', ni);
        btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === val)));
    };
    seg.append(thumb, ...btns);
    return seg;
}

export function buildSwitch(label, get, set) {
    const sw = h('button', {
        class: 'rt-switch',
        type: 'button',
        role: 'switch',
        'aria-checked': String(!!get()),
        'aria-label': label,
    });
    sw.addEventListener('click', () => {
        set(!get());
        sw.setAttribute('aria-checked', String(!!get()));
    });
    sw.sync = () => sw.setAttribute('aria-checked', String(!!get()));
    return sw;
}

function buildPreview() {
    const meta = h('div', { class: 'rt-preview-meta' },
        h('span', { class: 'rt-preview-sub' }, 'r/explainlikeimfive'),
        h('span', null, '·'),
        h('span', null, '2 小时前'));
    const orig = h('div', { class: 'rt-preview-orig', lang: 'en' },
        'ELI5: Where do viruses and diseases come from originally?');
    const box = h('div', { class: 'rt-box rt-box-post', 'data-rt-type': 'post' });
    const mockParts = { type: 'post', titleEl: orig, bodyEl: null, rootEl: orig };
    renderResult(box, mockParts, {
        title: '用小学生都能懂的话解释：病毒和疾病最初是从哪儿来的？',
        markdown: '鼠标悬停在帖子或评论上即可直接调用 Reddit 官方移动端接口获取译文。',
        isTranslated: true,
        translatedLanguage: 'zh-CN',
    }, () => {}, { preview: true });

    return h('div', { class: 'rt-preview' },
        h('div', { class: 'rt-preview-label' }, '实时预览'),
        meta,
        orig,
        box);
}

export function closeSettings() {
    if (!panel) return;
    const { overlay, prevFocus } = panel;
    panel = null;
    overlay.classList.add('rt-closing');
    setTimeout(() => overlay.remove(), motionOn() ? 180 : 0);
    try { prevFocus?.focus?.({ preventScroll: true }); } catch (_) { /* ignore */ }
}

export function resetSettings() {
    const prevLang = config.targetLang;
    Object.assign(config, DEFAULTS);
    saveConfig();
    syncRootAttrs();
    if (config.autoTranslate) startAuto(); else stopAuto();
    syncActiveBoxesMode('all');
    onInlineBtnChangeFn?.();
    if (config.targetLang !== prevLang) retranslateAll();
}

export function cycleMotion() {
    const i = MOTION_LEVELS.indexOf(config.motion);
    config.motion = MOTION_LEVELS[(i + 1) % MOTION_LEVELS.length];
    saveConfig();
    syncRootAttrs();
    panel?.syncAll?.();
    showToast(`动效：${MOTION_LABELS[config.motion]}`, config.motion === 'off' ? 'off' : 'ok');
}

export function openSettings() {
    if (panel) { closeSettings(); return; }
    refreshTheme(true);
    const prevFocus = document.activeElement;

    const rows = {};
    const row = (title, desc, control, key) => {
        const r = h('div', { class: 'rt-row' },
            h('div', { class: 'rt-row-info' },
                h('div', { class: 'rt-row-title' }, title),
                h('div', { class: 'rt-row-desc' }, desc)),
            control);
        if (key) rows[key] = r;
        return r;
    };
    const sec = (text) => h('div', { class: 'rt-sec' }, text);
    const divider = () => h('div', { class: 'rt-divider' });
    const kbd = (...keys) => h('span', null, keys.map((k) => h('kbd', { class: 'rt-kbd' }, k)));

    let autoSwitch = null;
    const syncDeps = () => {
        const dis = (k, v) => {
            const r = rows[k];
            if (!r) return;
            r.dataset.disabled = String(!!v);
            r.inert = !!v;
        };
        dis('scope', !config.autoTranslate);
        dis('delay', config.triggerKey !== 'none');
        dis('commentMode', !config.translateComments);
        autoSwitch?.setAttribute('aria-checked', String(config.autoTranslate));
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
        const sel = h('select', { class: 'rt-select', 'aria-label': label },
            options.map(([v, text]) => h('option', { value: v }, text)));
        sel.value = current;
        sel.addEventListener('change', () => onChange(sel.value));
        sel.sync = (v) => { sel.value = v; };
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

    const langSelect = makeSelect(LANG_OPTIONS, config.targetLang, '目标语言', (v) => {
        if (v === config.targetLang) return;
        config.targetLang = v;
        saveConfig();
        retranslateAll();
    });
    const trigSelect = makeSelect(TRIGGER_OPTIONS, config.triggerKey, '触发方式', (v) => {
        config.triggerKey = v;
        saveConfig();
        syncDeps();
    });
    const rangeLabel = () => (config.delay === 0 ? '立即' : `${config.delay}ms`);
    const rangeVal = h('span', { class: 'rt-range-val' }, rangeLabel());
    const range = h('input', {
        class: 'rt-range',
        type: 'range',
        min: 0,
        max: 1000,
        step: 50,
        value: config.delay,
        'aria-label': '悬停延迟',
    });
    range.addEventListener('input', () => {
        config.delay = Number(range.value);
        rangeVal.textContent = rangeLabel();
    });
    range.addEventListener('change', saveConfig);
    const syncRange = () => {
        range.value = config.delay;
        rangeVal.textContent = rangeLabel();
    };

    autoSwitch = buildSwitch('自动翻译', () => config.autoTranslate, (v) => {
        setAuto(v, { toast: false });
        syncDeps();
    });
    const scopeSelect = makeSelect(AUTO_SCOPE_OPTIONS, config.autoScope, '自动翻译范围', (v) => {
        config.autoScope = v;
        saveConfig();
    });

    const pLook = [
        buildPreview(),
        sec('外观样式'),
        row('译文容器风格', '原生融入贴合 Reddit 自身排版，不与评论引导线冲突；也可选柔和卡片或引用线框', styleSeg),
        row('紧凑控制栏', '平时淡化译文顶栏并收起视图切换按钮，悬停译文时再显示',
            sw('compactHeader', '紧凑控制栏', () => syncRootAttrs())),
        row('过渡动效', '控制展开与切换动画强度；系统开启「减少动态效果」时自动关闭', motionSeg),
        divider(),
        sec('默认显示方式'),
        row('帖子主楼', '信息流与帖子详情页中标题与正文的默认展示方式', modeSeg('postMode', 'post')),
        row('评论回复', '评论区各层级回复的默认展示方式', modeSeg('commentMode', 'comment'), 'commentMode'),
    ];

    const pTrigger = [
        sec('手动触发'),
        row('目标语言', '跟随浏览器语言或锁定官方支持语种；切换后视野内译文会立即重译', langSelect),
        row('悬停触发方式', '直接悬停，或按住修饰键时触发（普通组合键如 Ctrl+C 不会误触）', trigSelect),
        row('悬停响应延迟', '仅在「鼠标直接悬停」时生效；使用修饰键时立即翻译',
            h('div', { class: 'rt-range-wrap' }, range, rangeVal), 'delay'),
        row('显示行内「翻译」按钮', '在帖子和评论旁附加轻量点击按钮，方便触屏或偏好点击操作',
            sw('showInlineButton', '显示行内按钮', () => {
                syncRootAttrs();
                onInlineBtnChangeFn?.();
            })),
        divider(),
        sec('自动翻译'),
        row('滚动自动翻译', '浏览停稳后自动批量翻译视野内的外语帖子与评论（遇 429 自动暂停退避）', autoSwitch),
        row('自动翻译范围', '选择在哪些页面启用自动翻译', scopeSelect, 'scope'),
    ];

    const updateClearBtn = () => { clearBtn.textContent = `清除缓存 (${cache.size})`; };
    const clearBtn = h('button', { class: 'rt-pill-btn', type: 'button' }, `清除缓存 (${cache.size})`);
    clearBtn.addEventListener('click', () => {
        clearCaches();
        clearBtn.textContent = '已清除';
        setTimeout(updateClearBtn, 1300);
    });

    const tokenBtn = h('button', { class: 'rt-pill-btn', type: 'button' }, '重置 Token');
    tokenBtn.addEventListener('click', () => {
        clearTokenCache();
        showToast('已清除官方接口匿名 Token，下次翻译将自动重新获取');
    });

    const pBehave = [
        sec('翻译范围'),
        row('翻译评论区', '启用后支持悬停或自动批量翻译帖子下的各级评论',
            sw('translateComments', '翻译评论区', () => {
                if (config.autoTranslate) { stopAuto(); startAuto(); }
            })),
        row('跳过目标语言内容', '自动检测中文、日文、泰文等脚本，避免重复翻译',
            sw('skipSame', '跳过目标语言内容')),
        divider(),
        sec('缓存与凭证'),
        row('本地持久化缓存', '刷新页面后复用已翻译内容（最多 1000 条，保留 3 天）',
            sw('persistCache', '本地持久化缓存', (v) => {
                if (v) persistCacheSoon(); else writeStore(CACHE_KEY, []);
            })),
        row('官方移动端匿名 Token', '自动向 Reddit 官方接口申请 24 小时匿名凭证；如遇 401/403 可重置', tokenBtn),
        divider(),
        sec('快捷键'),
        h('div', { class: 'rt-keys' },
            h('div', null, h('span', null, '打开 / 关闭设置'), kbd('Alt', 'Shift', 'T')),
            h('div', null, h('span', null, '开关自动翻译'), kbd('Alt', 'Shift', 'A')),
            h('div', null, h('span', null, '翻译当前屏幕所有内容'), kbd('Alt', 'Shift', 'G')),
            h('div', null, h('span', null, '强制翻译鼠标所在的帖子/评论'), kbd('Alt', 'Shift', 'F')),
            h('div', null, h('span', null, '还原本页全部译文'), kbd('Alt', 'Shift', 'R')),
            h('div', null, h('span', null, '循环切换动效档位'), kbd('Alt', 'Shift', 'M'))),
    ];

    const TABS = [['外观', pLook], ['触发', pTrigger], ['行为', pBehave]];
    const pages = TABS.map(([, items], i) => {
        const p = h('div', { class: 'rt-page', role: 'tabpanel', id: `rt-page-${i}`, 'aria-labelledby': `rt-tab-${i}` }, items);
        Array.from(p.children).forEach((c, j) => c.style.setProperty('--rt-d', j));
        return p;
    });
    const body = h('div', { class: 'rt-panel-body' }, pages);

    const tabsEl = h('div', { class: 'rt-ptabs', role: 'tablist', 'aria-label': '设置分类' });
    const tabBtns = TABS.map(([label], i) => h('button', {
        class: 'rt-ptab',
        type: 'button',
        role: 'tab',
        id: `rt-tab-${i}`,
        'aria-controls': `rt-page-${i}`,
        onClick: () => selectTab(i),
        onKeydown: (e) => {
            const key = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
            if (key === undefined) return;
            e.preventDefault();
            selectTab((key + TABS.length) % TABS.length, true);
        },
    }, label));
    tabsEl.append(...tabBtns);

    body.addEventListener('scroll', () => tabsEl.classList.toggle('rt-scrolled', body.scrollTop > 4), { passive: true });

    function selectTab(i, focus = false) {
        lastTab = i;
        tabBtns.forEach((b, j) => {
            b.setAttribute('aria-selected', String(j === i));
            b.tabIndex = j === i ? 0 : -1;
        });
        pages.forEach((p, j) => { p.hidden = j !== i; });
        body.scrollTop = 0;
        tabsEl.classList.remove('rt-scrolled');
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

    const resetBtn = h('button', { class: 'rt-pill-btn', type: 'button', 'data-danger': 'true' }, '重置设置');
    let resetTimer = 0;
    resetBtn.addEventListener('click', () => {
        if (!resetTimer) {
            resetBtn.textContent = '再点一次确认重置';
            resetTimer = setTimeout(() => { resetTimer = 0; resetBtn.textContent = '重置设置'; }, 2500);
            return;
        }
        clearTimeout(resetTimer);
        resetTimer = 0;
        resetBtn.textContent = '重置设置';
        resetSettings();
        syncAll();
        showToast('已恢复默认设置');
    });

    const closeBtn = h('button', {
        class: 'rt-close-btn',
        type: 'button',
        title: '关闭',
        'aria-label': '关闭',
        onClick: closeSettings,
    }, icon('close', 18));

    // Reddit 原生弹窗结构：标题居左，关闭按钮居右，标签采用 Reddit 胶囊样式
    const overlay = h('div', { class: 'rt-overlay' },
        h('div', { class: 'rt-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rt-panel-title' },
            h('div', { class: 'rt-panel-head' },
                h('div', { class: 'rt-panel-head-left' },
                    h('span', { class: 'rt-panel-badge', 'aria-hidden': 'true' }, icon('reddit', 18)),
                    h('div', { class: 'rt-panel-title', id: 'rt-panel-title' }, 'Reddit 翻译设置')),
                closeBtn),
            tabsEl,
            body,
            h('div', { class: 'rt-panel-foot' },
                h('span', { class: 'rt-foot-actions' }, clearBtn, resetBtn),
                h('span', null, `v${VERSION}`))));

    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeSettings(); });
    overlay.addEventListener('keydown', (e) => {
        if (!(e.altKey && e.shiftKey)) e.stopPropagation();
        if (e.key === 'Escape') { closeSettings(); return; }
        if (e.key === 'Tab') {
            const f = Array.from(overlay.querySelectorAll('button:not([disabled]), select:not([disabled]), input:not([disabled])'))
                .filter((n) => n.tabIndex >= 0 && n.getClientRects().length > 0 && !n.closest('[inert]'));
            if (!f.length) return;
            const first = f[0];
            const last = f[f.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
    });
    overlay.addEventListener('click', stopEvt);

    syncDeps();
    selectTab(lastTab);
    document.body.appendChild(overlay);
    panel = { overlay, prevFocus, syncDeps, syncAll };
    closeBtn.focus({ preventScroll: true });
}

export function registerMenuCommands() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    const reg = (name, fn) => { try { GM_registerMenuCommand(name, fn); } catch (_) { /* ignore */ } };
    reg('⚙️ 翻译设置', openSettings);
    reg('⚡ 开关自动翻译', () => setAuto(!config.autoTranslate));
    reg('🌐 翻译当前屏幕所有内容', translateVisibleNow);
    reg('↩️ 还原本页全部译文', clearAllTranslations);
    reg('🎞️ 切换动效档位', cycleMotion);
    reg('🧹 清除译文缓存', () => { clearCaches(); showToast('译文缓存已清除'); });
    reg('🔑 重置匿名 OAuth Token', () => { clearTokenCache(); showToast('已清除官方接口 Token 缓存'); });
}
