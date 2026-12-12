import {
    OLD_COMMENT_SEL,
    OLD_POST_SEL,
    SHREDDIT_COMMENT_SEL,
    SHREDDIT_POST_SEL,
} from './constants.js';
import { config } from './config.js';
import { isOldReddit } from './dom.js';
import { resolveTargetLang } from './api.js';

/* =====================================================================
 * Reddit DOM 适配（Shreddit + Old Reddit）与语种检测
 * ===================================================================== */
export const NO_LANG = new Set(['', 'und', 'zxx', 'auto']);
export const KANA_HANGUL_RE = /[\u3040-\u30ff\uac00-\ud7af]/;
export const baseLang = (l) => (l || '').toLowerCase().split('-')[0];

export const cleanText = (t) => (t || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(?<![\w/])\/?[ru]\/[A-Za-z0-9_-]+/g, '')
    .trim();

export function isTextChinese(text) {
    if (KANA_HANGUL_RE.test(text)) return false;
    const han = text.match(/\p{Script=Han}/gu);
    if (!han) return false;
    const letters = text.match(/\p{L}/gu) || [];
    return letters.length > 0 && han.length / letters.length > 0.3;
}

export function scriptMatchesTarget(text, target) {
    const letters = text.match(/\p{L}/gu) || [];
    if (!letters.length) return false;
    const ratio = (re) => (text.match(re) || []).length / letters.length;
    switch (target) {
        case 'ja': return /[\u3040-\u30ff]/.test(text) && ratio(/[\u3040-\u30ff\p{Script=Han}]/gu) > 0.5;
        case 'th': return ratio(/\p{Script=Thai}/gu) > 0.5;
        case 'hi': return ratio(/\p{Script=Devanagari}/gu) > 0.5;
        default: return false;
    }
}

export function isAlreadyTarget(el, text, targetLang) {
    const target = baseLang(targetLang);
    const hint = baseLang(el?.getAttribute?.('lang'));
    const hasHint = !NO_LANG.has(hint);
    if (target === 'zh') {
        if (KANA_HANGUL_RE.test(text)) return false;
        if (hasHint) return hint === 'zh';
        return isTextChinese(text);
    }
    if (hasHint) return hint === target;
    return scriptMatchesTarget(text, target);
}

let displayNames = null;
const langNameCache = new Map();

export function langName(code) {
    if (!code || code === 'auto' || NO_LANG.has(baseLang(code))) return '';
    if (langNameCache.has(code)) return langNameCache.get(code);
    let name = code;
    try {
        displayNames = displayNames || new Intl.DisplayNames(['zh-CN'], { type: 'language' });
        name = displayNames.of(code) || code;
    } catch (_) { /* ignore */ }
    langNameCache.set(code, name);
    return name;
}

/* ---------- 帖子与评论结构提取 ---------- */
export function getShredditPostParts(postEl) {
    if (!postEl || postEl.tagName !== 'SHREDDIT-POST') return null;
    const id = postEl.getAttribute('id') || '';
    if (!id.startsWith('t3_')) return null;
    if (postEl.hasAttribute('is-promoted')) return null;

    const titleEl =
        postEl.querySelector(':scope > [slot="title"]') ||
        postEl.querySelector('h1[slot="title"]') ||
        postEl.querySelector('a[slot="title"]');

    const bodyContainer =
        postEl.querySelector(':scope > [slot="text-body"]') ||
        postEl.querySelector('[slot="text-body"]');

    const bodyEl =
        postEl.querySelector(`[id="${id}-post-rtjson-content"]`) ||
        (bodyContainer
            ? (bodyContainer.querySelector('[id$="-post-rtjson-content"], .md') || bodyContainer)
            : null);

    if (!titleEl && !bodyEl) return null;
    return {
        type: 'post',
        id,
        rootEl: postEl,
        anchorEl: titleEl || bodyEl,
        titleEl,
        bodyContainer,
        bodyEl,
    };
}

export function getShredditCommentParts(commentEl) {
    if (!commentEl || commentEl.tagName !== 'SHREDDIT-COMMENT') return null;
    const id = commentEl.getAttribute('thingid') || '';
    if (!id.startsWith('t1_')) return null;

    // 1. 优先用精确 rtjson ID 定位（Shreddit 评论常包裹在 <details role="article" open> 内，不是直接子元素）
    let bodyEl = commentEl.querySelector(`[id="${id}-comment-rtjson-content"]`);
    let bodyContainer = bodyEl?.closest?.('[slot="comment"]') || bodyEl;

    // 2. 兜底：在当前评论子树内查找属于本条评论自身的 [slot="comment"]（排除嵌套子 <shreddit-comment>）
    if (!bodyEl) {
        const slots = commentEl.querySelectorAll('[slot="comment"]');
        for (const s of slots) {
            if (s.tagName === 'SHREDDIT-COMMENT') continue;
            if (s.closest('shreddit-comment') === commentEl) {
                bodyContainer = s;
                bodyEl = s.querySelector('[id$="-comment-rtjson-content"], .md') || s;
                break;
            }
        }
    }

    // 3. 再次兜底：查找属于本条评论自身的 .md 或 [id$="-comment-rtjson-content"]
    if (!bodyEl) {
        const candidates = commentEl.querySelectorAll('[id$="-comment-rtjson-content"], .md');
        for (const c of candidates) {
            if (c.closest('shreddit-comment') === commentEl) {
                bodyEl = c;
                bodyContainer = c;
                break;
            }
        }
    }

    if (!bodyEl) return null;
    return {
        type: 'comment',
        id,
        rootEl: commentEl,
        anchorEl: bodyEl,
        titleEl: null,
        bodyContainer: bodyContainer || bodyEl,
        bodyEl,
    };
}

export function getOldRedditPostParts(thingEl) {
    if (!thingEl || !thingEl.classList?.contains('link') || thingEl.classList.contains('promoted')) return null;
    const id = thingEl.dataset?.fullname || '';
    if (!id.startsWith('t3_')) return null;

    const titleEl = thingEl.querySelector('p.title a.title');
    const bodyContainer = thingEl.querySelector('.expando .usertext-body');
    const bodyEl = bodyContainer ? (bodyContainer.querySelector('.md') || bodyContainer) : null;
    const buttonsList = thingEl.querySelector('.entry ul.flat-list.buttons');

    if (!titleEl && !bodyEl) return null;
    return {
        type: 'post',
        id,
        rootEl: thingEl,
        anchorEl: titleEl || bodyEl,
        titleEl,
        bodyContainer,
        bodyEl,
        buttonsList,
    };
}

export function getOldRedditCommentParts(thingEl) {
    if (!thingEl || !thingEl.classList?.contains('comment')) return null;
    const id = thingEl.dataset?.fullname || '';
    if (!id.startsWith('t1_')) return null;

    const entry = thingEl.querySelector(':scope > .entry');
    if (!entry) return null;
    const bodyContainer = entry.querySelector('.usertext-body');
    if (!bodyContainer) return null;
    const bodyEl = bodyContainer.querySelector('.md') || bodyContainer;
    const buttonsList = entry.querySelector('ul.flat-list.buttons');

    return {
        type: 'comment',
        id,
        rootEl: thingEl,
        anchorEl: bodyEl,
        titleEl: null,
        bodyContainer,
        bodyEl,
        buttonsList,
    };
}

export function getItemParts(rootEl) {
    if (!rootEl) return null;
    if (isOldReddit()) {
        if (rootEl.matches?.(OLD_POST_SEL)) return getOldRedditPostParts(rootEl);
        if (rootEl.matches?.(OLD_COMMENT_SEL)) return getOldRedditCommentParts(rootEl);
        return null;
    }
    if (rootEl.matches?.(SHREDDIT_POST_SEL)) return getShredditPostParts(rootEl);
    if (rootEl.matches?.(SHREDDIT_COMMENT_SEL)) return getShredditCommentParts(rootEl);
    return null;
}

export function findItemFromTarget(target) {
    if (!target || typeof target.closest !== 'function') return null;
    if (isOldReddit()) {
        // 优先匹配最近评论，避免评论页被外层容器误判
        const c = target.closest(OLD_COMMENT_SEL);
        if (c && config.translateComments) return c;
        const p = target.closest(OLD_POST_SEL);
        if (p) return p;
        return null;
    }
    const c = target.closest(SHREDDIT_COMMENT_SEL);
    if (c && config.translateComments) return c;
    const p = target.closest(SHREDDIT_POST_SEL);
    if (p) return p;
    return null;
}

export function queryAllItems(scope = document) {
    const items = [];
    if (isOldReddit()) {
        scope.querySelectorAll(OLD_POST_SEL).forEach((el) => {
            if (!el.classList.contains('promoted')) items.push(el);
        });
        if (config.translateComments) {
            scope.querySelectorAll(OLD_COMMENT_SEL).forEach((el) => items.push(el));
        }
    } else {
        scope.querySelectorAll(SHREDDIT_POST_SEL).forEach((el) => {
            if (!el.hasAttribute('is-promoted')) items.push(el);
        });
        if (config.translateComments) {
            scope.querySelectorAll(SHREDDIT_COMMENT_SEL).forEach((el) => items.push(el));
        }
    }
    return items;
}

export function extractOriginalText(parts) {
    if (!parts) return '';
    const pieces = [];
    if (parts.titleEl) pieces.push((parts.titleEl.textContent || '').trim());
    if (parts.bodyEl) pieces.push((parts.bodyEl.textContent || '').trim());
    return pieces.filter(Boolean).join('\n\n');
}

export function shouldSkipItem(parts) {
    if (!parts) return true;
    const text = cleanText(extractOriginalText(parts));
    if (!/\p{L}/u.test(text)) return true;
    if (!config.skipSame) return false;
    return isAlreadyTarget(parts.titleEl || parts.bodyEl || parts.rootEl, text, resolveTargetLang());
}

export function boxOf(rootEl) {
    if (!rootEl) return null;
    return rootEl._rtBox && rootEl._rtBox.isConnected ? rootEl._rtBox : null;
}
