import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { DEFAULTS } from '../src/constants.js';
import { sanitize } from '../src/config.js';
import { computeAccentContrast } from '../src/theme.js';
import { cleanText, isAlreadyTarget, isTextChinese, scriptMatchesTarget } from '../src/reddit.js';
import { decodeHtmlEntities, isSafeUrl } from '../src/markdown.js';
import { cache, cacheSet, clearCaches, isCacheDirty, packCacheVal, unpackCacheVal, validCacheItem } from '../src/cache.js';
import {
    getRateLimitStreak,
    recordRateLimitHit,
    resetRateLimitStreak,
    TranslationBatcher,
} from '../src/api.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('sanitize handles defaults, legacy mode migration, ranges, and motion booleans', () => {
    const def = sanitize(null);
    assert.equal(def.style, DEFAULTS.style);
    assert.equal(def.postMode, 'bilingual');
    assert.equal(def.commentMode, 'bilingual');
    assert.equal(def.compactHeader, false);
    assert.equal(def.showInlineButton, false);

    const legacy = sanitize({
        mode: 'replace',
        motion: true,
        delay: 9999,
        compactHeader: 1,
        style: 'invalid',
        targetLang: 'invalid-lang',
    });
    assert.equal(legacy.postMode, 'replace');
    assert.equal(legacy.commentMode, 'replace');
    assert.equal(legacy.motion, 'full');
    assert.equal(legacy.delay, 1000);
    assert.equal(legacy.compactHeader, true);
    assert.equal(legacy.style, DEFAULTS.style);
    assert.equal(legacy.targetLang, DEFAULTS.targetLang);

    assert.equal(sanitize({ motion: false }).motion, 'off');
    assert.equal(sanitize({ delay: -50 }).delay, 0);
    assert.equal(sanitize({ style: 'minimal' }).style, 'native');
});

test('computeAccentContrast ensures readable foreground and theme-adapted ink', () => {
    const blueLight = computeAccentContrast(0, 69, 172, 'light');
    assert.equal(blueLight.rgb, '0, 69, 172');
    assert.equal(blueLight.onAccent, '#ffffff');
    assert.equal(blueLight.inkRgb, '0, 69, 172');

    const blueDark = computeAccentContrast(100, 162, 255, 'dark');
    assert.equal(blueDark.onAccent, '#ffffff');
    assert.equal(blueDark.inkRgb, '100, 162, 255');

    const yellowLight = computeAccentContrast(255, 220, 0, 'light');
    assert.equal(yellowLight.onAccent, '#0f1a1c');
    assert.notEqual(yellowLight.inkRgb, '255, 220, 0');
});

test('language detection handles cleanText, CJK/Thai/Devanagari scripts, and lang hints', () => {
    assert.equal(cleanText('Check r/programming and u/spez https://reddit.com/x'), 'Check  and');
    assert.equal(isTextChinese('这是一条中文测试帖子'), true);
    assert.equal(isTextChinese('これは日本語のテストです'), false);
    assert.equal(scriptMatchesTarget('これは日本語です', 'ja'), true);
    assert.equal(scriptMatchesTarget('สวัสดีครับ ทดสอบภาษาไทย', 'th'), true);
    assert.equal(scriptMatchesTarget('वायरस और बीमारियाँ कहाँ से आती हैं', 'hi'), true);

    const mockEl = (lang) => ({ getAttribute: () => lang });
    assert.equal(isAlreadyTarget(mockEl('zh'), '你好世界', 'zh-CN'), true);
    assert.equal(isAlreadyTarget(mockEl('en'), 'Hello world', 'zh-CN'), false);
    assert.equal(isAlreadyTarget(mockEl('und'), '这是中文内容', 'zh-CN'), true);
});

test('markdown helpers decode entities and reject unsafe URLs', () => {
    assert.equal(decodeHtmlEntities('A &amp; B &lt;tag&gt; &quot;hi&quot; &#39;ok&#x27;'), 'A & B <tag> "hi" \'ok\'');
    assert.equal(isSafeUrl('https://www.reddit.com/r/programming'), true);
    assert.equal(isSafeUrl('/r/programming'), true);
    assert.equal(isSafeUrl('/u/spez'), true);
    assert.equal(isSafeUrl('javascript:alert(1)'), false);
    assert.equal(isSafeUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeUrl('vbscript:msgbox(1)'), false);
});

test('cache packing, unpacking, TTL validation, and dirty tracking work', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    clearCaches();
    assert.equal(isCacheDirty(), false);

    const sample = {
        title: '译文标题',
        markdown: '译文正文',
        isTranslated: true,
        translatedLanguage: 'zh-CN',
        t: Date.now(),
    };
    const packed = packCacheVal(sample);
    assert.equal(Array.isArray(packed), true);
    const unpacked = unpackCacheVal(packed);
    assert.equal(unpacked.title, '译文标题');
    assert.equal(unpacked.markdown, '译文正文');
    assert.equal(unpacked.isTranslated, true);
    assert.equal(unpacked.translatedLanguage, 'zh-CN');

    assert.equal(validCacheItem(['p|t3_1|zh-CN', packed], Date.now()), true);
    assert.equal(validCacheItem(['p|t3_1|zh-CN', ['old', '', 1, 1000, 'zh-CN']], Date.now()), false);

    cacheSet('p|t3_1|zh-CN', sample);
    assert.equal(isCacheDirty(), true);
    assert.equal(cache.size, 1);

    clearCaches();
    assert.equal(isCacheDirty(), false);
    assert.equal(cache.size, 0);
});

test('TranslationBatcher groups concurrent requests and respects maxBatchSize', async () => {
    const batches = [];
    const batcher = new TranslationBatcher(2, 20, async (ids, lang) => {
        batches.push({ ids, lang });
        const m = new Map();
        for (const id of ids) m.set(id, { id, lang });
        return m;
    });

    const results = await Promise.all([
        batcher.enqueue('t3_a', 'zh-CN'),
        batcher.enqueue('t3_b', 'zh-CN'),
        batcher.enqueue('t3_c', 'zh-CN'),
    ]);

    assert.equal(batches.length, 2);
    assert.deepEqual(batches[0].ids, ['t3_a', 't3_b']);
    assert.deepEqual(batches[1].ids, ['t3_c']);
    assert.deepEqual(results.map((r) => r.id), ['t3_a', 't3_b', 't3_c']);
});

test('rate limit streak increments and resets cleanly', () => {
    resetRateLimitStreak();
    assert.equal(getRateLimitStreak(), 0);
    assert.equal(recordRateLimitHit(), 1);
    assert.equal(recordRateLimitHit(), 2);
    resetRateLimitStreak();
    assert.equal(getRateLimitStreak(), 0);
});

test('built userscript bundle passes header/security audit, CSS check, and VM end-to-end smoke test', async () => {
    const bundlePath = path.join(rootDir, 'reddit-mobile-translate.user.js');
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    const code = fs.readFileSync(bundlePath, 'utf8');

    // Header & static security checks
    assert.equal(code.startsWith('// ==UserScript=='), true, 'Bundle must start with UserScript header');
    const header = code.slice(0, code.indexOf('// ==/UserScript=='));
    const body = code.slice(code.indexOf('// ==/UserScript=='));
    assert.match(header, new RegExp(`// @version\\s+${pkg.version.replace(/\./g, '\\.')}\\b`));

    const grants = [...header.matchAll(/^\/\/ @grant\s+(\S+)/gm)].map((m) => m[1]);
    const usedGM = [...new Set([...body.matchAll(/\bGM_[a-zA-Z0-9_]+\b/g)].map((m) => m[0]))]
        .filter((g) => g !== 'GM_info');
    assert.deepEqual(usedGM.filter((g) => !grants.includes(g)), [], 'Missing @grant declaration');
    assert.ok(!/\.innerHTML\b/.test(body), 'innerHTML must not be used');
    assert.ok(!/\beval\s*\(/.test(body), 'eval must not be used');
    assert.ok(!/\bnew\s+Function\b/.test(body), 'new Function must not be used');

    // Mock DOM + GM_* VM smoke test
    const mockStore = new Map();
    const rootDataset = {};
    const rootStyle = new Map();
    const docListeners = new Map();
    const requests = [];
    const sandboxTimers = new Set();
    const trackedSetTimeout = (fn, ms, ...args) => {
        const id = setTimeout(() => { sandboxTimers.delete(id); fn(...args); }, ms);
        sandboxTimers.add(id);
        return id;
    };
    const trackedClearTimeout = (id) => {
        sandboxTimers.delete(id);
        clearTimeout(id);
    };
    let injectedCss = '';

    function makeEl(tag) {
        const attrs = new Map();
        const listeners = new Map();
        const styleMap = new Map();
        const classes = new Set();
        const el = {
            tagName: tag.toUpperCase(),
            nodeType: tag === '#text' ? 3 : 1,
            isConnected: true,
            dataset: {},
            children: [],
            parentElement: null,
            parentNode: null,
            textContent: '',
            offsetHeight: 40,
            get className() { return [...classes].join(' '); },
            set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
            style: {
                setProperty: (k, v) => styleMap.set(k, String(v)),
                getPropertyValue: (k) => styleMap.get(k) || '',
            },
            classList: {
                add: (...cs) => cs.forEach((c) => classes.add(c)),
                remove: (...cs) => cs.forEach((c) => classes.delete(c)),
                contains: (c) => classes.has(c),
                toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
            },
            setAttribute: (k, v) => attrs.set(k, String(v)),
            getAttribute: (k) => attrs.get(k) ?? null,
            removeAttribute: (k) => attrs.delete(k),
            hasAttribute: (k) => attrs.has(k),
            addEventListener: (ev, fn) => {
                if (!listeners.has(ev)) listeners.set(ev, []);
                listeners.get(ev).push(fn);
            },
            append: (...items) => {
                for (const x of items) {
                    if (x && typeof x === 'object') {
                        if (x.tagName === '#FRAGMENT') { el.append(...x.children); continue; }
                        x.parentElement = el;
                        x.parentNode = el;
                        el.children.push(x);
                    }
                }
            },
            appendChild: (x) => {
                el.append(x);
                if (x?.id === 'reddit-mobile-translator-style') injectedCss = x.textContent;
                return x;
            },
            insertAdjacentElement: (pos, x) => {
                if (pos === 'afterend' && el.parentElement) {
                    const idx = el.parentElement.children.indexOf(el);
                    x.parentElement = el.parentElement;
                    x.parentNode = el.parentElement;
                    el.parentElement.children.splice(idx + 1, 0, x);
                }
                return x;
            },
            after: (x) => el.insertAdjacentElement('afterend', x),
            replaceChildren: (...items) => { el.children = []; el.append(...items); },
            remove: () => {
                if (el.parentElement) {
                    const idx = el.parentElement.children.indexOf(el);
                    if (idx >= 0) el.parentElement.children.splice(idx, 1);
                }
                el.isConnected = false;
            },
            focus: () => {},
            getBoundingClientRect: () => ({ top: 100, bottom: 240, height: 140 }),
            getClientRects: () => [{ width: 100, height: 20 }],
            closest: (sel) => {
                let cur = el;
                while (cur) {
                    if (cur.matches?.(sel)) return cur;
                    cur = cur.parentElement;
                }
                return null;
            },
            matches: (sel) => {
                if (sel === 'shreddit-post[id^="t3_"]') return el.tagName === 'SHREDDIT-POST' && (el.getAttribute('id') || '').startsWith('t3_');
                if (sel === 'shreddit-comment[thingid^="t1_"]') return el.tagName === 'SHREDDIT-COMMENT' && (el.getAttribute('thingid') || '').startsWith('t1_');
                if (sel === 'shreddit-comment') return el.tagName === 'SHREDDIT-COMMENT';
                if (sel === '[slot="comment"]') return el.getAttribute('slot') === 'comment';
                if (sel === '.rt-overlay') return classes.has('rt-overlay');
                if (sel === '.rt-box') return classes.has('rt-box');
                return false;
            },
            querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
            querySelectorAll: (sel) => {
                const out = [];
                const idMatch = sel.match(/^\[id="([^"]+)"\]$/);
                const walk = (n, depth) => {
                    for (const c of n.children) {
                        if (c.nodeType !== 1) continue;
                        const cid = c.getAttribute('id') || '';
                        const hit =
                            (idMatch && cid === idMatch[1]) ||
                            (sel === ':scope > [slot="title"]' && depth === 0 && c.getAttribute('slot') === 'title') ||
                            (sel === ':scope > [slot="text-body"]' && depth === 0 && c.getAttribute('slot') === 'text-body') ||
                            (sel === '[slot="comment"]' && c.getAttribute('slot') === 'comment') ||
                            (sel === '[id$="-comment-rtjson-content"], .md' && (cid.endsWith('-comment-rtjson-content') || c.classList.contains('md'))) ||
                            (sel === 'shreddit-post[id^="t3_"]' && c.tagName === 'SHREDDIT-POST' && cid.startsWith('t3_')) ||
                            (sel === 'shreddit-comment[thingid^="t1_"]' && c.tagName === 'SHREDDIT-COMMENT' && (c.getAttribute('thingid') || '').startsWith('t1_')) ||
                            (sel === '[data-rt-status]' && Boolean(c.dataset.rtStatus)) ||
                            (sel === '.rt-box[data-state="done"]' && c.classList.contains('rt-box') && c.dataset.state === 'done');
                        if (hit) out.push(c);
                        walk(c, depth + 1);
                    }
                };
                walk(el, 0);
                return out;
            },
            contains: (other) => {
                let cur = other;
                while (cur) { if (cur === el) return true; cur = cur.parentElement; }
                return false;
            },
        };
        return el;
    }

    const bodyEl = makeEl('body');
    const postEl = makeEl('shreddit-post');
    postEl.setAttribute('id', 't3_1yirxjg');
    const titleEl = makeEl('h1');
    titleEl.setAttribute('slot', 'title');
    titleEl.textContent = 'ELI5: Where do viruses come from originally?';
    postEl.appendChild(titleEl);
    const postTextWrap = makeEl('shreddit-post-text-body');
    postTextWrap.setAttribute('slot', 'text-body');
    const postBodyEl = makeEl('div');
    postBodyEl.setAttribute('id', 't3_1yirxjg-post-rtjson-content');
    postBodyEl.className = 'md';
    postBodyEl.textContent = 'I saw this button while watching the new trailer, I hope it means a big thing.';
    postTextWrap.appendChild(postBodyEl);
    postEl.appendChild(postTextWrap);
    bodyEl.appendChild(postEl);

    // Real Shreddit comment structure: wrapped inside <details role="article" open> + nested child reply
    const commentEl = makeEl('shreddit-comment');
    commentEl.setAttribute('thingid', 't1_19tzlfwrrafs0');
    const detailsEl = makeEl('details');
    detailsEl.setAttribute('role', 'article');
    const commentBodyEl = makeEl('div');
    commentBodyEl.setAttribute('id', 't1_19tzlfwrrafs0-comment-rtjson-content');
    commentBodyEl.setAttribute('slot', 'comment');
    commentBodyEl.className = 'md';
    commentBodyEl.textContent = 'also heard from the leaks that we can listen to music from Bilibili cloud.';
    detailsEl.appendChild(commentBodyEl);
    commentEl.appendChild(detailsEl);

    const nestedCommentEl = makeEl('shreddit-comment');
    nestedCommentEl.setAttribute('thingid', 't1_19tznr6195nxh');
    const nestedDetails = makeEl('details');
    const nestedBodyEl = makeEl('div');
    nestedBodyEl.setAttribute('id', 't1_19tznr6195nxh-comment-rtjson-content');
    nestedBodyEl.className = 'md';
    nestedBodyEl.textContent = 'No way fr?';
    nestedDetails.appendChild(nestedBodyEl);
    nestedCommentEl.appendChild(nestedDetails);
    commentEl.appendChild(nestedCommentEl);
    bodyEl.appendChild(commentEl);

    const mockDoc = {
        documentElement: {
            className: 'theme-light',
            dataset: rootDataset,
            style: {
                getPropertyValue: (k) => rootStyle.get(k) || '',
                setProperty: (k, v) => rootStyle.set(k, v),
            },
            hasAttribute: () => false,
            setAttribute: () => {},
        },
        body: bodyEl,
        head: makeEl('head'),
        readyState: 'loading',
        activeElement: null,
        hidden: false,
        getElementById: () => null,
        createElement: makeEl,
        createTextNode: (t) => { const n = makeEl('#text'); n.textContent = t; return n; },
        createDocumentFragment: () => makeEl('#fragment'),
        createElementNS: (_ns, tag) => makeEl(tag),
        querySelector: (sel) => bodyEl.querySelector(sel),
        querySelectorAll: (sel) => bodyEl.querySelectorAll(sel),
        addEventListener: (ev, fn) => docListeners.set(ev, fn),
    };

    const sandbox = {
        document: mockDoc,
        window: { matchMedia: () => ({ matches: false }), addEventListener: () => {}, innerHeight: 900 },
        location: { hostname: 'www.reddit.com', pathname: '/r/explainlikeimfive/', href: 'https://www.reddit.com/r/explainlikeimfive/' },
        navigator: { language: 'zh-CN' },
        URL,
        btoa: (s) => Buffer.from(s, 'utf8').toString('base64'),
        atob: (s) => Buffer.from(s, 'base64').toString('utf8'),
        crypto: { randomUUID: () => '11111111-2222-4333-8444-555555555555' },
        getComputedStyle: () => ({ backgroundColor: 'rgb(255, 255, 255)', lineHeight: '20px', fontSize: '15px', fontFamily: 'sans-serif' }),
        requestAnimationFrame: () => 1,
        MutationObserver: class { observe() {} },
        IntersectionObserver: class { observe() {} disconnect() {} },
        GM_getValue: (k, f) => (mockStore.has(k) ? mockStore.get(k) : f),
        GM_setValue: (k, v) => mockStore.set(k, v),
        GM_deleteValue: (k) => mockStore.delete(k),
        GM_registerMenuCommand: () => {},
        GM_addValueChangeListener: () => {},
        GM_xmlhttpRequest: (opts) => {
            requests.push(opts);
            const payload = JSON.parse(opts.data);
            if (opts.url.includes('access-token/loid')) {
                opts.onload({ status: 200, responseText: JSON.stringify({ access_token: 'h.eyJleHAiOjE5OTk5OTk5OTl9.s' }) });
            } else if (payload.operationName === 'TranslationsPosts') {
                opts.onload({
                    status: 200,
                    responseText: JSON.stringify({
                        data: {
                            postsInfoByIds: [{
                                id: 't3_1yirxjg',
                                isTranslated: true,
                                translatedLanguage: 'zh-CN',
                                title: '用小学生都能懂的话解释：病毒最初是从哪儿来的？',
                                content: { markdown: '正文译文 **加粗** [安全](https://reddit.com) [危险](javascript:alert(1))' },
                            }],
                        },
                    }),
                });
            } else if (payload.operationName === 'TranslationsComments') {
                opts.onload({
                    status: 200,
                    responseText: JSON.stringify({
                        data: {
                            commentsByIds: [
                                {
                                    id: 't1_19tzlfwrrafs0',
                                    isTranslatable: true,
                                    content: { markdown: '也从爆料听说我们可以在车里听 B 站云音乐。', translationInfo: { isTranslated: true } },
                                },
                                {
                                    id: 't1_19tznr6195nxh',
                                    isTranslatable: true,
                                    content: { markdown: '不会吧真的假的？', translationInfo: { isTranslated: true } },
                                },
                            ],
                        },
                    }),
                });
            }
        },
        console, setTimeout: trackedSetTimeout, clearTimeout: trackedClearTimeout, Date, Math, Map, Set, WeakMap, Promise, Array, Object, Number, String, RegExp, Error, JSON, encodeURIComponent, decodeURIComponent, parseFloat, parseInt, Intl,
    };
    sandbox.matchMedia = sandbox.window.matchMedia;

    try {
        vm.runInNewContext(code, sandbox);
        const initFn = docListeners.get('DOMContentLoaded');
        assert.equal(typeof initFn, 'function');
        initFn();

        // Verify CSS brace balance and style-specific animations
        assert.ok(injectedCss.length > 2000, 'Injected CSS should be populated');
        let depth = 0;
        for (const ch of injectedCss) {
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
            assert.ok(depth >= 0, 'Unbalanced CSS closing brace');
        }
        assert.equal(depth, 0, 'Unclosed CSS brace');
        assert.ok(injectedCss.includes('data-rt-style="native"'));
        assert.ok(injectedCss.includes('--color-neutral-content-strong'));
        assert.ok(injectedCss.includes('rt-card-sheen'));
        assert.ok(injectedCss.includes('rt-quote-pulse'));

        assert.equal(rootDataset.rtTheme, 'light');
        assert.equal(rootDataset.rtStyle, 'native');

        // Trigger Alt+Shift+G to translate visible screen items via mocked official API
        docListeners.get('keydown')({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyG', preventDefault: () => {} });
        await new Promise((r) => setTimeout(r, 260));

        assert.equal(requests.length, 3, 'Expected token + TranslationsPosts + TranslationsComments requests');
        assert.equal(requests[1].headers['X-Reddit-Translations'], 'enabled, initiated');
        assert.ok(requests[1].headers['User-Agent'].startsWith('Reddit/Version 2026.50.0/'));

        const renderedBox = postEl.children.find((c) => c.classList.contains('rt-box'));
        assert.ok(renderedBox, 'Translation box should be mounted inside shreddit-post');
        assert.equal(renderedBox.getAttribute('slot'), 'title', 'Translation box must inherit slot="title" for Shreddit Shadow DOM');
        assert.equal(renderedBox.dataset.state, 'done');

        const splitBodyBox = postTextWrap.children.find((c) => c.classList.contains('rt-box-body'));
        assert.ok(splitBodyBox, 'Post body translation should mount separately right after bodyEl');
        assert.equal(splitBodyBox.dataset.state, 'done');
        assert.equal(splitBodyBox.dataset.view, 'bilingual');
        renderedBox._setView('original', { animate: false });
        assert.equal(splitBodyBox.dataset.view, 'original', 'Body box view must stay in sync with title box view');
        renderedBox._setView('bilingual', { animate: false });

        const commentBox = detailsEl.children.find((c) => c.classList.contains('rt-box'));
        assert.ok(commentBox, 'Translation box should be mounted inside <details> for shreddit-comment');
        assert.equal(commentBox.dataset.state, 'done');
        assert.equal(commentBox.getAttribute('data-rt-id'), 't1_19tzlfwrrafs0');

        const nestedBox = nestedDetails.children.find((c) => c.classList.contains('rt-box'));
        assert.ok(nestedBox, 'Nested shreddit-comment without slot="comment" should also be translated');
        assert.equal(nestedBox.dataset.state, 'done');
        assert.equal(nestedBox.getAttribute('data-rt-id'), 't1_19tznr6195nxh');

        // Open settings panel via Alt+Shift+T & cycle motion via Alt+Shift+M
        docListeners.get('keydown')({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyT', preventDefault: () => {} });
        assert.ok(bodyEl.children.some((c) => c.classList.contains('rt-overlay') && c.isConnected), 'Settings dialog should open');
        docListeners.get('keydown')({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyM', preventDefault: () => {} });
        assert.equal(rootDataset.rtMotion, 'off');
    } finally {
        for (const id of sandboxTimers) clearTimeout(id);
        sandboxTimers.clear();
    }
});
