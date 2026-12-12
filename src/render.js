import { CLAMP_HEIGHT, EASE, MODE_TO_VIEW } from './constants.js';
import { config } from './config.js';
import {
    copySlotAttribute,
    copyText,
    h,
    icon,
    inViewport,
    isDetailPage,
    isOldReddit,
    stopEvt,
} from './dom.js';
import { isSafeUrl, renderMarkdownToFragment } from './markdown.js';
import { motionFull, motionOn } from './theme.js';
import { showToast } from './toast.js';
import { boxOf, extractOriginalText, getItemParts, langName } from './reddit.js';

let openSettingsFn = null;
export const setSettingsOpener = (fn) => { openSettingsFn = fn; };

/* =====================================================================
 * 合成层动画辅助（Web Animations API，随动效档位自动降级）
 * ===================================================================== */
const canAnimate = (box) => motionOn() && box.isConnected && typeof box.animate === 'function' && inViewport(box);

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

export function animateIn(box) {
    if (!canAnimate(box)) return;
    const kf = motionFull()
        ? [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }]
        : [{ opacity: 0 }, { opacity: 1 }];
    runBoxAnim(box, kf, {
        duration: motionFull() ? 220 : 150,
        easing: motionFull() ? EASE : 'ease-out',
    });
}

export function morph(box, mutate) {
    box._anim?.cancel();
    mutate();
    if (!canAnimate(box)) return;
    const kf = motionFull()
        ? [{ opacity: 0.5, transform: 'translateY(2px)' }, { opacity: 1, transform: 'none' }]
        : [{ opacity: 0.5 }, { opacity: 1 }];
    runBoxAnim(box, kf, {
        duration: motionFull() ? 180 : 140,
        easing: motionFull() ? EASE : 'ease-out',
    });
}

export function removeBodyBox(box) {
    if (box?._bodyBox) {
        if (box._bodyBox.isConnected) box._bodyBox.remove();
        box._bodyBox = null;
    }
}

export function collapseAndRemove(box) {
    if (!box) return;
    removeBodyBox(box);
    if (!box.isConnected) return;
    if (!canAnimate(box)) {
        box.remove();
        return;
    }
    const kf = motionFull()
        ? [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-3px)' }]
        : [{ opacity: 1 }, { opacity: 0 }];
    runBoxAnim(box, kf, { duration: 160, easing: 'ease-in', fill: 'forwards' }, () => box.remove());
}

/* =====================================================================
 * 译文容器挂载、视图同步与 Reddit 原生风格渲染
 * ===================================================================== */
const TAB_VIEWS = ['translation', 'bilingual', 'original'];
const TAB_LABELS = { translation: '译文', bilingual: '对照', original: '原文' };

export const boxRootMap = new WeakMap();

export const viewOfType = (type) => {
    const mode = type === 'comment' ? config.commentMode : config.postMode;
    return MODE_TO_VIEW[mode] || 'bilingual';
};

export function rootElOfBox(box) {
    const mapped = box && boxRootMap.get(box);
    return mapped && mapped.isConnected ? mapped : null;
}

export function applyView(box, parts, view) {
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

export function setState(box, state) {
    box.dataset.state = state;
    if (state === 'loading') box.setAttribute('aria-busy', 'true');
    else box.removeAttribute('aria-busy');
}

export function syncActiveBoxesMode(kind = 'all') {
    document.querySelectorAll('.rt-box[data-state="done"]:not(.rt-box-body)').forEach((b) => {
        const type = b.dataset.rtType || 'post';
        if (kind === 'all' || kind === type) {
            b._setView?.(viewOfType(type));
        }
    });
}

function estimateLines(parts) {
    const measureEl = parts.type === 'comment' ? parts.bodyEl : (parts.titleEl || parts.bodyEl);
    if (!measureEl || typeof getComputedStyle !== 'function') return parts.type === 'post' ? 1 : 2;
    const cs = getComputedStyle(measureEl);
    const lh = parseFloat(cs.lineHeight) || 20;
    const hPx = measureEl.offsetHeight || 0;
    return Math.max(1, Math.min(3, Math.round(hPx / lh) || 1));
}

export function mountBox(parts) {
    const { rootEl, type, id } = parts;
    const anchor = parts.bodyEl && type === 'comment'
        ? parts.bodyEl
        : (parts.titleEl || parts.bodyEl);

    const cs = anchor && typeof getComputedStyle === 'function' ? getComputedStyle(anchor) : null;
    const estLines = estimateLines(parts);

    if (rootEl._rtBox) {
        removeBodyBox(rootEl._rtBox);
        if (rootEl._rtBox.isConnected) rootEl._rtBox.remove();
    }

    const box = h('div', {
        class: `rt-box rt-box-${type}`,
        'data-rt-id': id,
        'data-rt-type': type,
        onClick: (e) => { if (window.getSelection?.()?.toString()) e.stopPropagation(); },
    });
    setState(box, 'loading');
    if (cs?.fontFamily) box.style.setProperty('--rt-ff', cs.fontFamily);
    if (type === 'post' && parts.titleEl && cs?.fontSize) {
        box.style.setProperty('--rt-title-fs', cs.fontSize);
    }
    if (type === 'comment' && cs?.fontSize) {
        box.style.setProperty('--rt-fs', cs.fontSize);
    }

    copySlotAttribute(anchor, box);
    box._estLines = estLines;
    box._parts = parts;
    boxRootMap.set(box, rootEl);
    rootEl._rtBox = box;

    const insertTarget =
        anchor?.nextElementSibling?.classList?.contains('rt-inline-btn-wrap')
            ? anchor.nextElementSibling
            : anchor;
    if (insertTarget && typeof insertTarget.insertAdjacentElement === 'function') {
        insertTarget.insertAdjacentElement('afterend', box);
    } else if (insertTarget && typeof insertTarget.after === 'function') {
        insertTarget.after(box);
    } else if (rootEl && typeof rootEl.appendChild === 'function') {
        rootEl.appendChild(box);
    }
    return box;
}

export function resetEl(rootEl) {
    if (!rootEl) return;
    const b = boxOf(rootEl);
    const parts = b?._parts || getItemParts(rootEl);
    if (b) {
        applyView(b, parts, null);
        removeBodyBox(b);
        b.remove();
    } else if (parts) {
        if (parts.titleEl) delete parts.titleEl.dataset.rtView;
        if (parts.bodyEl) delete parts.bodyEl.dataset.rtView;
    }
    rootEl._rtBox = null;
    rootEl._rtJob = 0;
    rootEl._rtRetry = 0;
    for (const k of ['rtStatus', 'rtKey', 'rtQueued', 'rtErrAt']) {
        delete rootEl.dataset[k];
    }
}

export function renderLoading(box, parts, keepHidden) {
    removeBodyBox(box);
    setState(box, 'loading');
    applyView(box, parts, keepHidden ? 'translation' : null);
    const lines = box._estLines || 2;
    box.replaceChildren(
        h('div', { class: 'rt-head', onClick: stopEvt },
            h('span', { class: 'rt-brand' },
                icon('translate', 13),
                h('span', { class: 'rt-brand-name' }, '正在翻译'),
                h('span', { class: 'rt-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')))),
        h('div', { class: 'rt-skel', 'aria-hidden': 'true' }, Array.from({ length: lines }, () => h('i'))),
    );
}

export function renderError(box, parts, message, retry) {
    removeBodyBox(box);
    setState(box, 'error');
    applyView(box, parts, null);
    box.replaceChildren(
        h('div', { class: 'rt-head', role: 'alert', onClick: stopEvt },
            h('span', { class: 'rt-brand' }, icon('alert', 13), `翻译失败：${message}`),
            h('span', { class: 'rt-grow' }),
            h('button', {
                class: 'rt-retry-link',
                type: 'button',
                onClick: (e) => { e.preventDefault(); e.stopPropagation(); retry(); },
            }, '重试')),
    );
}

export function renderSame(box, parts) {
    removeBodyBox(box);
    setState(box, 'same');
    applyView(box, parts, null);
    box.replaceChildren(
        h('div', { class: 'rt-head', onClick: stopEvt },
            h('span', { class: 'rt-brand' }, icon('check', 13), '已是目标语言')),
    );
    setTimeout(() => collapseAndRemove(box), 1400);
}

/* ---------- 信息流长译文折叠（单帧先读后写） ---------- */
const pendingClamps = new Map();
let clampRaf = 0;

function flushClamps() {
    clampRaf = 0;
    const entries = Array.from(pendingClamps.entries());
    pendingClamps.clear();
    const toClamp = [];
    const toUnclamp = [];

    for (const [box, body] of entries) {
        if (!box.isConnected || !body.isConnected || box.dataset.view === 'original') continue;
        if (box.querySelector('.rt-trans-expand-btn')) continue;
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

    for (const body of toUnclamp) body.classList.remove('rt-clamped');
    for (const { box, body } of toClamp) {
        body.classList.add('rt-clamped');
        const btn = h('button', {
            class: 'rt-expand-btn rt-trans-expand-btn',
            type: 'button',
            'aria-expanded': 'false',
            onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                const isClamped = body.classList.contains('rt-clamped');
                if (isClamped) {
                    body.classList.remove('rt-clamped');
                    btn.textContent = '收起译文';
                    btn.setAttribute('aria-expanded', 'true');
                } else {
                    body.classList.add('rt-clamped');
                    btn.textContent = '展开全部译文';
                    btn.setAttribute('aria-expanded', 'false');
                }
            },
        }, '展开全部译文');
        box.appendChild(btn);
    }
}

export function setupTranslationClamping(body, box) {
    if (!body || !box) return;
    if (box.querySelector('.rt-trans-expand-btn')) return;
    pendingClamps.set(box, body);
    if (!clampRaf) clampRaf = requestAnimationFrame(flushClamps);
}

export function renderResult(box, parts, result, retry, opts = {}) {
    const preview = !!opts.preview;
    removeBodyBox(box);
    setState(box, 'done');

    const dstCode = result.translatedLanguage || '';
    const dstName = langName(dstCode);
    const bodyLang = dstCode && dstCode !== 'auto' ? dstCode : null;

    const translatedPlain = [result.title, result.markdown].filter(Boolean).join('\n\n').trim();
    const hasSeparateBodyAnchor = !preview
        && parts?.type === 'post'
        && parts?.titleEl
        && parts?.bodyEl
        && parts.bodyEl !== parts.titleEl
        && parts.bodyEl.isConnected
        && Boolean(result.markdown && result.markdown.trim());

    /* —— 悬停快捷工具（Reddit 极简圆按钮） —— */
    let tools = null;
    if (!preview) {
        const copyBtn = h('button', {
            class: 'rt-ibtn',
            type: 'button',
            title: '复制译文（Shift+点击：连同原文）',
            'aria-label': '复制译文',
            'data-act': 'copy',
        }, icon('copy', 13));

        copyBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const text = e.shiftKey
                ? `${extractOriginalText(parts)}\n\n${translatedPlain}`.trim()
                : translatedPlain;
            if (!(await copyText(text))) {
                showToast('复制失败，请检查浏览器剪贴板权限', 'warn');
                return;
            }
            copyBtn.classList.add('rt-ok');
            copyBtn.replaceChildren(icon('check', 13));
            setTimeout(() => {
                copyBtn.classList.remove('rt-ok');
                copyBtn.replaceChildren(icon('copy', 13));
            }, 1400);
        });

        const retryBtn = h('button', {
            class: 'rt-ibtn',
            type: 'button',
            title: '重新翻译',
            'aria-label': '重新翻译',
            'data-act': 'refresh',
            onClick: (e) => { e.preventDefault(); e.stopPropagation(); retry(); },
        }, icon('refresh', 13));

        const cfgBtn = h('button', {
            class: 'rt-ibtn',
            type: 'button',
            title: '翻译设置 (Alt+Shift+T)',
            'aria-label': '翻译设置',
            'data-act': 'cfg',
            onClick: (e) => { e.preventDefault(); e.stopPropagation(); openSettingsFn?.(); },
        }, icon('settings', 13));

        tools = h('span', { class: 'rt-tools' }, copyBtn, retryBtn, cfgBtn);
    }

    /* —— Reddit 风格中性分段切换（译文 / 对照 / 原文） —— */
    const ind = h('span', { class: 'rt-tab-ind', 'aria-hidden': 'true' });
    const tabBtns = TAB_VIEWS.map((val) => h('button', {
        class: 'rt-tab',
        type: 'button',
        'data-value': val,
        'aria-pressed': 'false',
        onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            setView(val);
        },
    }, TAB_LABELS[val]));
    const tabs = h('span', { class: 'rt-tabs', role: 'group', 'aria-label': '显示方式' }, ind, ...tabBtns);

    const head = h('div', { class: 'rt-head', onClick: stopEvt },
        h('span', { class: 'rt-brand' },
            icon('translate', 12),
            h('span', { class: 'rt-brand-name' }, '已由 Reddit 翻译'),
            dstName ? h('span', { class: 'rt-lang' }, `· ${dstName}`) : null),
        h('span', { class: 'rt-grow' }),
        tools,
        tabs);

    /* —— 主译文容器内容 —— */
    const bodyInner = h('div', { class: 'rt-body', dir: 'auto', lang: bodyLang });

    if (parts?.type === 'post' && result.title) {
        const titleEl = h('div', { class: 'rt-trans-title' });
        const origLink = parts.titleEl?.tagName === 'A'
            ? parts.titleEl
            : parts.titleEl?.querySelector?.('a[href]');
        if (!preview && origLink?.href && isSafeUrl(origLink.href)) {
            const a = h('a', {
                class: 'rt-trans-title-link',
                href: origLink.href,
                onClick: stopEvt,
            }, result.title);
            titleEl.appendChild(a);
        } else {
            titleEl.textContent = result.title;
        }
        bodyInner.appendChild(titleEl);
    }

    // 当帖子存在独立的正文/图注区域（例如图片帖底部配文）时，将正文译文就地渲染在原正文下方，贴合 Reddit 原生版式
    let bodyBoxWrap = null;
    if (hasSeparateBodyAnchor) {
        const mdEl = h('div', { class: 'rt-body rt-trans-md', dir: 'auto', lang: bodyLang });
        mdEl.appendChild(renderMarkdownToFragment(result.markdown));
        bodyBoxWrap = h('div', { class: 'rt-body-wrap' },
            h('div', { class: 'rt-body-clip' }, mdEl));
        const bodyBox = h('div', {
            class: 'rt-box rt-box-post rt-box-body',
            'data-rt-id': parts.id,
            'data-rt-type': 'post',
            onClick: (e) => { if (window.getSelection?.()?.toString()) e.stopPropagation(); },
        }, bodyBoxWrap);
        setState(bodyBox, 'done');
        copySlotAttribute(parts.bodyEl, bodyBox);
        const bodyCs = typeof getComputedStyle === 'function' ? getComputedStyle(parts.bodyEl) : null;
        if (bodyCs?.fontFamily) bodyBox.style.setProperty('--rt-ff', bodyCs.fontFamily);
        if (bodyCs?.fontSize) bodyBox.style.setProperty('--rt-fs', bodyCs.fontSize);
        boxRootMap.set(bodyBox, parts.rootEl);
        if (typeof parts.bodyEl.insertAdjacentElement === 'function') {
            parts.bodyEl.insertAdjacentElement('afterend', bodyBox);
        } else if (typeof parts.bodyEl.after === 'function') {
            parts.bodyEl.after(bodyBox);
        }
        box._bodyBox = bodyBox;
    } else if (result.markdown && result.markdown.trim()) {
        const mdEl = h('div', { class: 'rt-trans-md' });
        mdEl.appendChild(renderMarkdownToFragment(result.markdown));
        bodyInner.appendChild(mdEl);
    }

    const bodyWrap = h('div', { class: 'rt-body-wrap' },
        h('div', { class: 'rt-body-clip' }, bodyInner));

    function setView(view, { animate = true } = {}) {
        const prev = box.dataset.view;
        applyView(box, parts, view);
        tabs.style.setProperty('--rt-i', Math.max(0, TAB_VIEWS.indexOf(view)));
        tabBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === view)));

        if (animate && prev === 'translation' && view !== 'translation' && motionOn()) {
            [parts?.titleEl, parts?.bodyEl].forEach((node) => {
                if (node && typeof node.animate === 'function' && !node.contains(box)) {
                    node.animate(
                        motionFull()
                            ? [{ opacity: 0, transform: 'translateY(-3px)' }, { opacity: 1, transform: 'none' }]
                            : [{ opacity: 0 }, { opacity: 1 }],
                        { duration: motionFull() ? 240 : 150, easing: EASE },
                    );
                }
            });
        }
        if (!preview && view !== 'original') {
            setupTranslationClamping(bodyWrap, box);
            if (box._bodyBox && bodyBoxWrap) setupTranslationClamping(bodyBoxWrap, box._bodyBox);
        }
    }

    box._setView = setView;
    const defaultView = preview
        ? viewOfType('post')
        : (box._wantView || viewOfType(parts?.type || 'post'));
    setView(defaultView, { animate: false });
    box.replaceChildren(head, bodyWrap);
}

/* ---------- 可选行内「译」触发按钮 ---------- */
export function ensureInlineButton(rootEl, onTranslate) {
    if (!rootEl || rootEl.dataset.rtBtnMounted === '1') return;
    const parts = getItemParts(rootEl);
    if (!parts) return;
    rootEl.dataset.rtBtnMounted = '1';

    const btn = h('button', {
        class: 'rt-inline-btn',
        type: 'button',
        title: '使用 Reddit 官方接口翻译',
        onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            onTranslate(rootEl);
        },
    }, icon('translate', 12), h('span', null, '翻译'));

    if (isOldReddit() && parts.buttonsList) {
        const li = h('li', { class: 'rt-inline-btn-wrap rt-old-li' }, btn);
        parts.buttonsList.appendChild(li);
        return;
    }

    const anchor = parts.type === 'post' ? parts.titleEl : parts.bodyEl;
    if (!anchor || !anchor.parentNode) return;
    const wrap = h(parts.type === 'post' ? 'span' : 'div', {
        class: `rt-inline-btn-wrap rt-inline-btn-wrap-${parts.type}`,
    }, btn);
    copySlotAttribute(anchor, wrap);
    anchor.insertAdjacentElement('afterend', wrap);
}
