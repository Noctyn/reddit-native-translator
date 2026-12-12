import { config, saveConfig } from './config.js';
import { inViewport, isDetailPage } from './dom.js';
import { refreshTheme } from './theme.js';
import { showToast } from './toast.js';
import { cacheGet } from './cache.js';
import {
    friendlyError,
    getCommentTranslation,
    getPostTranslation,
    recordRateLimitHit,
    resolveTargetLang,
} from './api.js';
import { boxOf, getItemParts, queryAllItems, shouldSkipItem } from './reddit.js';
import {
    animateIn,
    applyView,
    collapseAndRemove,
    morph,
    mountBox,
    renderError,
    renderLoading,
    renderResult,
    renderSame,
    resetEl,
} from './render.js';

let onAutoChangeFn = null;
export const setAutoChangeHandler = (fn) => { onAutoChangeFn = fn; };

/* =====================================================================
 * 翻译管线（悬停 / 快捷键 / 自动翻译共用同一套防竞态状态机与限流退避）
 * ===================================================================== */
export function markError(el) {
    el.dataset.rtStatus = 'error';
    el.dataset.rtErrAt = String(Date.now());
}

export const inErrorCooldown = (el, ms) =>
    el.dataset.rtStatus === 'error' && Date.now() - (Number(el.dataset.rtErrAt) || 0) < ms;

export async function runJob(rootEl, parts, job, force) {
    const token = (rootEl._rtJob = (rootEl._rtJob || 0) + 1);
    const stale = () => rootEl._rtJob !== token || !rootEl.isConnected;

    refreshTheme(false);
    const cached = force ? null : cacheGet(job.cacheKey);
    const prevBox = boxOf(rootEl);
    const prevView = prevBox?.dataset?.view || null;
    const box = mountBox(parts);
    if (prevView) box._wantView = prevView;

    const show = (fn) => {
        if (cached) { fn(); animateIn(box); } else { morph(box, fn); }
    };

    if (!cached) {
        renderLoading(box, parts, prevView === 'translation');
        animateIn(box);
    }

    try {
        const result = cached || await job.fetch(force);
        if (stale()) return;

        if (!result) {
            markError(rootEl);
            show(() => renderError(box, parts, '官方接口未返回该条目数据', job.retry));
            return;
        }

        const hasTranslatedContent = result.isTranslated && (result.title || (result.markdown && result.markdown.trim()));
        if (!hasTranslatedContent) {
            rootEl.dataset.rtStatus = 'translated';
            if (job.silentSame) {
                applyView(box, parts, null);
                collapseAndRemove(box);
            } else {
                show(() => renderSame(box, parts));
            }
            return;
        }

        show(() => renderResult(box, parts, result, job.retry));
        rootEl.dataset.rtStatus = 'translated';
    } catch (err) {
        if (stale()) return;
        if (job.onError?.(err) === 'defer') {
            applyView(box, parts, null);
            collapseAndRemove(box);
            delete rootEl.dataset.rtStatus;
            delete rootEl.dataset.rtQueued;
            setTimeout(() => enqueue(rootEl, true), 0);
            return;
        }
        markError(rootEl);
        show(() => renderError(box, parts, friendlyError(err), job.retry));
    }
}

export async function translateItem(rootEl, { force = false, auto = false } = {}) {
    if (!rootEl || !rootEl.isConnected) return;
    const status = rootEl.dataset.rtStatus;
    if (status === 'translating') return;
    if (!force && (status === 'translated' || status === 'skipped')) return;
    if (!force && inErrorCooldown(rootEl, 5000)) return;

    const parts = getItemParts(rootEl);
    if (!parts) return;
    if (parts.type === 'comment' && !config.translateComments && !force) return;

    if (!force && shouldSkipItem(parts)) {
        rootEl.dataset.rtStatus = 'skipped';
        return;
    }

    if (rootEl.dataset.rtKey && rootEl.dataset.rtKey !== parts.id) {
        resetEl(rootEl);
    }

    const lang = resolveTargetLang();
    rootEl.dataset.rtStatus = 'translating';
    rootEl.dataset.rtKey = parts.id;

    const isPost = parts.type === 'post';
    return runJob(rootEl, parts, {
        cacheKey: `${isPost ? 'p' : 'c'}|${parts.id}|${lang}`,
        fetch: (f) => (isPost ? getPostTranslation(parts.id, lang, f) : getCommentTranslation(parts.id, lang, f)),
        retry: () => translateItem(rootEl, { force: true }),
        silentSame: auto,
        onError: (err) => {
            if (err?.status !== 429) return undefined;
            pauseQueue(err.retryMs);
            if (auto && (rootEl._rtRetry = (rootEl._rtRetry || 0) + 1) <= 3) return 'defer';
            return undefined;
        },
    }, force);
}

/* =====================================================================
 * 自动翻译队列（视野停留 → 视口中心优先 → 批量合并请求 → 429 指数退避）
 * ===================================================================== */
const AUTO_DWELL = 380;
const QUEUE_CONCURRENCY = 6; // 底层 TranslationBatcher 会自动合并成单次批量 GraphQL 请求
const QUEUE_GAP = 140;
const PAUSE_MS = 45000;
const MAX_PAUSE_MS = 5 * 60 * 1000;

let autoIO = null;
let pumpTimer = 0;
let autoObserved = new WeakSet();
const autoTimers = new Map();
let queue = [];
let activeJobs = 0;
let pausedUntil = 0;
let lastPauseNote = 0;

export const getPausedUntil = () => pausedUntil;
export const getAutoIO = () => autoIO;

export function clearAutoQueueForNav() {
    autoTimers.forEach((t) => clearTimeout(t));
    autoTimers.clear();
    queue.filter((j) => j.auto).forEach((j) => { delete j.el.dataset.rtQueued; });
    queue = queue.filter((j) => !j.auto);
}

const autoAllowedHere = () => config.autoScope !== 'detail' || isDetailPage();

const viewportTarget = (el) => getItemParts(el)?.anchorEl || el;

function takeNext() {
    if (queue.length < 2) return queue.shift();
    const mid = window.innerHeight / 2;
    let best = 0;
    let bestDist = Infinity;
    queue.forEach((job, i) => {
        const r = viewportTarget(job.el).getBoundingClientRect();
        const d = Math.abs((r.top + r.bottom) / 2 - mid);
        if (d < bestDist) { bestDist = d; best = i; }
    });
    return queue.splice(best, 1)[0];
}

export function pauseQueue(ms) {
    const streak = recordRateLimitHit();
    const factor = Math.min(6.6, Math.pow(1.5, streak - 1));
    const base = Math.max(PAUSE_MS, ms || 0);
    const wait = Math.min(MAX_PAUSE_MS, Math.round(base * factor));
    const until = Date.now() + wait;
    const already = pausedUntil > Date.now();
    if (until > pausedUntil) pausedUntil = until;
    if (!already && (config.autoTranslate || queue.length)) {
        showToast(`请求过于频繁 (429)，批量翻译暂停 ${Math.round(wait / 1000)} 秒`, 'warn');
    }
}

export function notePaused(ms) {
    const now = Date.now();
    if (now - lastPauseNote < 4000) return;
    lastPauseNote = now;
    showToast(`触发限流，约 ${Math.ceil(ms / 1000)} 秒后再试`, 'warn');
}

export function pump() {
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
        if (el.dataset.rtStatus || (auto && !inViewport(viewportTarget(el)))) continue;
        activeJobs++;
        translateItem(el, { auto })
            .catch(() => { /* 错误已在卡片内呈现 */ })
            .finally(() => {
                activeJobs--;
                setTimeout(pump, QUEUE_GAP);
            });
    }
}

export function enqueue(el, auto) {
    if (!el || !el.isConnected || el.dataset.rtStatus || el.dataset.rtQueued) return;
    if (auto && !inViewport(viewportTarget(el))) return;
    el.dataset.rtQueued = '1';
    queue.push({ el, auto });
    pump();
}

function onAutoIntersect(entries) {
    for (const entry of entries) {
        const el = entry.target;
        const visible = entry.isIntersecting
            && (entry.intersectionRatio >= 0.1 || entry.intersectionRect.height >= 40);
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

export function autoWatch(el) {
    if (!autoIO || !el || autoObserved.has(el)) return;
    autoObserved.add(el);
    autoIO.observe(el);
}

export function startAuto() {
    if (autoIO || !document.body || typeof IntersectionObserver !== 'function') return;
    autoIO = new IntersectionObserver(onAutoIntersect, {
        rootMargin: '-4% 0px -4% 0px',
        threshold: [0, 0.15, 0.4],
    });
    queryAllItems(document).forEach(autoWatch);
}

export function stopAuto() {
    autoIO?.disconnect();
    autoIO = null;
    clearAutoQueueForNav();
    autoObserved = new WeakSet();
}

export function setAuto(on, { toast = true } = {}) {
    config.autoTranslate = !!on;
    saveConfig();
    if (config.autoTranslate) startAuto(); else stopAuto();
    if (toast) showToast(on ? '自动翻译已开启' : '自动翻译已关闭', on ? 'ok' : 'off');
    onAutoChangeFn?.();
}

export function translateVisibleNow() {
    const els = queryAllItems(document).filter((el) => {
        if (el.dataset.rtStatus) return false;
        const parts = getItemParts(el);
        return parts && inViewport(parts.anchorEl || el) && !shouldSkipItem(parts);
    });
    if (!els.length) {
        showToast('当前屏幕没有需要翻译的内容', 'off');
        return;
    }
    els.forEach((el) => enqueue(el, false));
    showToast(`正在批量翻译当前屏幕的 ${els.length} 条内容`);
}

export function retranslateAll() {
    queue.forEach((j) => { delete j.el.dataset.rtQueued; });
    queue = [];
    const els = Array.from(document.querySelectorAll('[data-rt-status]'))
        .filter((el) => !el.closest('.rt-overlay'));
    if (!els.length) return;
    els.forEach((el) => {
        resetEl(el);
        if (inViewport(viewportTarget(el))) enqueue(el, false);
    });
    showToast('目标语言已更新，正在重新翻译');
}

export function clearAllTranslations() {
    queue.forEach((j) => { delete j.el.dataset.rtQueued; });
    queue = [];
    let n = 0;
    document.querySelectorAll('[data-rt-status]').forEach((el) => {
        if (el.closest('.rt-overlay')) return;
        const had = el.dataset.rtStatus === 'translated' || !!boxOf(el);
        const key = el.dataset.rtKey;
        resetEl(el);
        el.dataset.rtStatus = 'skipped';
        if (key) el.dataset.rtKey = key;
        if (had) n++;
    });
    showToast(n ? `已还原 ${n} 处译文` : '本页没有需要还原的译文', n ? 'ok' : 'off');
}
