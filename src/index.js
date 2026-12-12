import { CFG_KEY, OWN_SEL, rootEl, VERSION } from './constants.js';
import { config, sanitize } from './config.js';
import { isEditable } from './dom.js';
import { observeTheme, refreshTheme, syncRootAttrs } from './theme.js';
import { injectStyles } from './styles/index.js';
import { showToast } from './toast.js';
import { flushCache, loadPersistedCache } from './cache.js';
import { boxOf, findItemFromTarget, getItemParts, queryAllItems, shouldSkipItem } from './reddit.js';
import { ensureInlineButton, rootElOfBox, setSettingsOpener, syncActiveBoxesMode } from './render.js';
import {
    autoWatch,
    clearAllTranslations,
    clearAutoQueueForNav,
    getAutoIO,
    getPausedUntil,
    notePaused,
    pump,
    retranslateAll,
    setAuto,
    setAutoChangeHandler,
    startAuto,
    stopAuto,
    translateItem,
    translateVisibleNow,
} from './queue.js';
import {
    cycleMotion,
    getPanel,
    openSettings,
    registerMenuCommands,
    setInlineBtnChangeHandler,
} from './panel.js';

/* =====================================================================
 * 悬停触发 / 全局快捷键 / MutationObserver / SPA 路由与多标签页同步
 * ===================================================================== */
let hoverTimer = null;
let currentEl = null;
let hoverBox = null;

// 滚轮 / 键盘滚动时浏览器会补发 mouseover：只有鼠标真实移动过才算用户意图
let lastX = -1;
let lastY = -1;
let movedSinceScroll = true;

const MOD_KEYS = { alt: ['Alt'], ctrl: ['Control', 'Meta'], shift: ['Shift'] };

function modifierMatched(e) {
    if (config.triggerKey === 'alt') return e.altKey;
    if (config.triggerKey === 'ctrl') return e.ctrlKey || e.metaKey;
    if (config.triggerKey === 'shift') return e.shiftKey;
    return true;
}

function armTranslation(el, immediate = false) {
    clearTimeout(hoverTimer);
    if (!el || !el.isConnected) return;
    const st = el.dataset.rtStatus;
    if (st === 'translating' || st === 'translated' || st === 'skipped') return;

    const parts = getItemParts(el);
    if (!parts) return;
    if (shouldSkipItem(parts)) {
        el.dataset.rtStatus = 'skipped';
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
    if (target.closest('.rt-overlay')) return;
    if (hoverBox && hoverBox.contains(target)) return;
    hoverBox = target.closest('.rt-box');

    const el = findItemFromTarget(target);
    if (!el || el === currentEl) return;
    currentEl = el;
    if (!modifierMatched(e)) return;
    if (!movedSinceScroll) return;
    armTranslation(el, config.triggerKey !== 'none');
}

function onMouseMove(e) {
    if (e.clientX === lastX && e.clientY === lastY) return;
    lastX = e.clientX;
    lastY = e.clientY;
    if (movedSinceScroll) return;
    movedSinceScroll = true;
    if (currentEl && currentEl.isConnected && modifierMatched(e)) {
        armTranslation(currentEl, config.triggerKey !== 'none');
    }
}

function onScroll(e) {
    if (e?.target && e.target !== document && e.target !== document.documentElement
        && e.target !== document.body && e.target.closest?.('.rt-overlay')) {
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
    if (!el || el.closest?.('.rt-overlay')) {
        showToast('请先把鼠标悬停在要翻译的帖子或评论上', 'off');
        return;
    }
    if (el.dataset.rtStatus === 'translating') return;
    const hasResult = el.dataset.rtStatus === 'translated' && !!boxOf(el);
    translateItem(el, { force: !hasResult });
}

function onKeyDown(e) {
    if (isEditable(e.target)) {
        if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyT') {
            e.preventDefault();
            openSettings();
        }
        return;
    }

    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) {
        if (e.code === 'KeyT') { e.preventDefault(); openSettings(); return; }
        if (e.code === 'KeyA') { e.preventDefault(); setAuto(!config.autoTranslate); return; }
        if (e.code === 'KeyG') { e.preventDefault(); translateVisibleNow(); return; }
        if (e.code === 'KeyF') { e.preventDefault(); forceTranslateHovered(); return; }
        if (e.code === 'KeyR') { e.preventDefault(); clearAllTranslations(); return; }
        if (e.code === 'KeyM') { e.preventDefault(); cycleMotion(); return; }
    }

    if (currentEl && !e.repeat && config.triggerKey !== 'none'
        && MOD_KEYS[config.triggerKey]?.includes(e.key) && modifierMatched(e)) {
        armTranslation(currentEl, true);
    }
}

/* ---------- 轻量行内按钮挂载（仅当开启 showInlineButton 时） ---------- */
function mountInlineButtonsIn(scope = document) {
    if (!config.showInlineButton) return;
    queryAllItems(scope).forEach((el) => {
        ensureInlineButton(el, (target) => {
            const box = boxOf(target);
            if (box && box.dataset.state === 'done') {
                const nextView = box.dataset.view === 'original' ? 'bilingual' : 'original';
                box._setView?.(nextView);
            } else {
                translateItem(target, { force: true });
            }
        });
    });
}

/* ---------- 统一的 DOM 变更监听（子树去重防抖） ---------- */
const pendingNodes = new Set();
let flushTimer = 0;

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
    const autoIO = getAutoIO();
    if (!autoIO && !config.showInlineButton) return;

    for (const n of rawSet) {
        if (!n.isConnected) continue;
        let covered = false;
        for (let p = n.parentElement; p; p = p.parentElement) {
            if (rawSet.has(p)) { covered = true; break; }
        }
        if (covered) continue;

        const items = [];
        if (getItemParts(n)) items.push(n);
        if (n.childElementCount > 0) queryAllItems(n).forEach((it) => items.push(it));
        for (const it of items) {
            if (autoIO) autoWatch(it);
            if (config.showInlineButton) {
                ensureInlineButton(it, (target) => translateItem(target, { force: true }));
            }
        }
    }
}

/* ---------- 多标签页设置实时同步 ---------- */
function listenRemoteConfig() {
    if (typeof GM_addValueChangeListener !== 'function') return;
    try {
        GM_addValueChangeListener(CFG_KEY, (_name, _old, val, remote) => {
            if (!remote || !val || typeof val !== 'object') return;
            const prevLang = config.targetLang;
            Object.assign(config, sanitize(val));
            syncRootAttrs();
            if (config.autoTranslate) startAuto(); else stopAuto();
            syncActiveBoxesMode('all');
            if (config.showInlineButton) mountInlineButtonsIn(document);
            getPanel()?.syncAll?.();
            if (config.targetLang !== prevLang) retranslateAll();
        });
    } catch (_) { /* ignore */ }
}

/* ---------- 初始化与 SPA 路由监听 ---------- */
let initialized = false;
let lastHref = typeof location !== 'undefined' ? location.href : '';

function handleUrlChange() {
    if (typeof location === 'undefined' || location.href === lastHref) return;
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

    document.addEventListener('mouseover', onMouseOver, { passive: true });
    document.addEventListener('mouseout', onMouseOut, { passive: true });
    document.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('keydown', onKeyDown);

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) flushCache(); else pump();
    });
    window.addEventListener('pagehide', flushCache);
    window.addEventListener('popstate', handleUrlChange);
    if (typeof window.onurlchange !== 'undefined') {
        window.addEventListener('urlchange', handleUrlChange);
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
    if (!rootEl || rootEl.hasAttribute('data-rt-loaded')) return;
    rootEl.setAttribute('data-rt-loaded', VERSION);

    setSettingsOpener(openSettings);
    setAutoChangeHandler(() => getPanel()?.syncDeps?.());
    setInlineBtnChangeHandler(() => mountInlineButtonsIn(document));
    registerMenuCommands();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
}

bootstrap();
