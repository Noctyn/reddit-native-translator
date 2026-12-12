import { API_CONFIG, DEVICE_ID_KEY, LANG_OPTIONS, TOKEN_KEY } from './constants.js';
import { config, readStore, removeStore, writeStore } from './config.js';
import { generateUuidV4 } from './dom.js';
import { decodeHtmlEntities } from './markdown.js';
import { cacheGet, cacheSet, dedupe } from './cache.js';

/* =====================================================================
 * Reddit 官方移动端 GraphQL 翻译 API 客户端
 *   1) POST www.reddit.com/auth/v2/oauth/access-token/loid 获取匿名 LOID Bearer Token
 *   2) POST gql-fed.reddit.com/ 调用 TranslationsPosts / TranslationsComments
 *   3) 内置同语种批量合并队列 + 401/403 自动刷新 Token + 429 限流计数
 * ===================================================================== */
const SUPPORTED_SET = new Set(LANG_OPTIONS.map((o) => o[0]).filter((c) => c !== 'auto'));

let tokenPromise = null;
let rateLimitStreak = 0;

export const getRateLimitStreak = () => rateLimitStreak;
export const recordRateLimitHit = () => { rateLimitStreak += 1; return rateLimitStreak; };
export const resetRateLimitStreak = () => { rateLimitStreak = 0; };

export function resolveTargetLang() {
    if (config.targetLang && config.targetLang !== 'auto' && SUPPORTED_SET.has(config.targetLang)) {
        return config.targetLang;
    }
    const nav = (typeof navigator !== 'undefined' && (navigator.language || navigator.languages?.[0])) || 'zh-CN';
    const norm = nav.trim();
    if (SUPPORTED_SET.has(norm)) return norm;
    const low = norm.toLowerCase();
    if (low.startsWith('zh-tw') || low.startsWith('zh-hk') || low.startsWith('zh-hant')) return 'zh-TW';
    if (low.startsWith('zh')) return 'zh-CN';
    if (low.startsWith('pt')) return 'pt-BR';
    const base = low.split('-')[0];
    if (SUPPORTED_SET.has(base)) return base;
    return 'zh-CN';
}

function getDeviceId() {
    let id = readStore(DEVICE_ID_KEY, '');
    if (!id) {
        id = generateUuidV4();
        writeStore(DEVICE_ID_KEY, id);
    }
    return id;
}

export function clearTokenCache() {
    removeStore(TOKEN_KEY);
}

function gmPostJson(url, payload, headers) {
    return new Promise((resolve, reject) => {
        if (typeof GM_xmlhttpRequest !== 'function') {
            reject(new Error('当前环境缺少 GM_xmlhttpRequest 权限'));
            return;
        }
        GM_xmlhttpRequest({
            method: 'POST',
            url,
            headers,
            data: JSON.stringify(payload),
            anonymous: true,
            timeout: API_CONFIG.REQUEST_TIMEOUT_MS,
            onload: (res) => {
                if (res.status >= 200 && res.status < 300) {
                    try {
                        resolve({ status: res.status, data: JSON.parse(res.responseText) });
                    } catch (err) {
                        reject(new Error(`响应解析失败: ${err.message}`));
                    }
                    return;
                }
                const err = new Error(`HTTP ${res.status}`);
                err.status = res.status;
                if (res.status === 429) {
                    const m = (res.responseHeaders || '').match(/retry-after:\s*(\d+)/i);
                    if (m) err.retryMs = Number(m[1]) * 1000;
                }
                reject(err);
            },
            onerror: () => reject(new Error('网络请求失败，请检查网络连接或 @connect 授权')),
            ontimeout: () => reject(new Error('官方翻译接口请求超时')),
        });
    });
}

function parseJwtExpMs(token) {
    try {
        const parts = String(token || '').split('.');
        if (parts.length !== 3) return 0;
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload && typeof payload.exp === 'number') return payload.exp * 1000;
    } catch (_) { /* ignore */ }
    return 0;
}

export async function fetchMobileAccessToken(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh) {
        const stored = readStore(TOKEN_KEY, null);
        if (stored && stored.token && stored.exp > now + 5 * 60 * 1000) {
            return stored.token;
        }
    }
    if (tokenPromise) return tokenPromise;

    tokenPromise = (async () => {
        try {
            const basicAuth = 'Basic ' + btoa(`${API_CONFIG.MOBILE_CLIENT_ID}:`);
            const { data } = await gmPostJson(
                API_CONFIG.TOKEN_URL,
                { scopes: API_CONFIG.TOKEN_SCOPES },
                {
                    Authorization: basicAuth,
                    'User-Agent': API_CONFIG.MOBILE_USER_AGENT,
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'x-reddit-device-id': getDeviceId(),
                },
            );
            if (!data || !data.access_token) {
                throw new Error('官方接口未返回 access_token');
            }
            const exp = parseJwtExpMs(data.access_token) || (Date.now() + 23 * 60 * 60 * 1000);
            writeStore(TOKEN_KEY, { token: data.access_token, exp });
            return data.access_token;
        } finally {
            tokenPromise = null;
        }
    })();

    return tokenPromise;
}

export async function callGqlTranslation(operationName, variables, targetLang, isRetry = false) {
    const token = await fetchMobileAccessToken(isRetry);
    const payload = {
        operationName,
        variables,
        extensions: {
            persistedQuery: {
                version: 1,
                sha256Hash: API_CONFIG.PERSISTED_QUERIES[operationName],
            },
        },
    };

    try {
        const { data } = await gmPostJson(API_CONFIG.GQL_URL, payload, {
            Authorization: `Bearer ${token}`,
            'User-Agent': API_CONFIG.MOBILE_USER_AGENT,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Accept-Language': targetLang,
            'X-Reddit-Translations': 'enabled, initiated',
        });

        if (data && Array.isArray(data.errors) && data.errors.length > 0 && !data.data) {
            throw new Error(data.errors[0].message || 'GraphQL 接口返回错误');
        }
        resetRateLimitStreak();
        return data ? data.data : null;
    } catch (err) {
        if (!isRetry && (err?.status === 401 || err?.status === 403)) {
            clearTokenCache();
            return callGqlTranslation(operationName, variables, targetLang, true);
        }
        throw err;
    }
}

export class TranslationBatcher {
    constructor(maxBatchSize, delayMs, executor) {
        this.maxBatchSize = maxBatchSize;
        this.delayMs = delayMs;
        this.executor = executor;
        this.queues = new Map();
        this.timers = new Map();
    }

    enqueue(id, lang) {
        return new Promise((resolve, reject) => {
            let langMap = this.queues.get(lang);
            if (!langMap) {
                langMap = new Map();
                this.queues.set(lang, langMap);
            }
            let waiters = langMap.get(id);
            if (!waiters) {
                waiters = [];
                langMap.set(id, waiters);
            }
            waiters.push({ resolve, reject });

            if (langMap.size >= this.maxBatchSize) {
                this.flush(lang);
            } else if (!this.timers.has(lang)) {
                const tid = setTimeout(() => this.flush(lang), this.delayMs);
                this.timers.set(lang, tid);
            }
        });
    }

    async flush(lang) {
        const tid = this.timers.get(lang);
        if (tid) {
            clearTimeout(tid);
            this.timers.delete(lang);
        }
        const langMap = this.queues.get(lang);
        if (!langMap || langMap.size === 0) return;

        const allEntries = Array.from(langMap.entries());
        langMap.clear();

        for (let offset = 0; offset < allEntries.length; offset += this.maxBatchSize) {
            const slice = allEntries.slice(offset, offset + this.maxBatchSize);
            const ids = slice.map(([id]) => id);
            try {
                const resultMap = await this.executor(ids, lang);
                for (const [id, waiters] of slice) {
                    const value = resultMap.get(id) || null;
                    for (const w of waiters) w.resolve(value);
                }
            } catch (err) {
                for (const [, waiters] of slice) {
                    for (const w of waiters) w.reject(err);
                }
            }
        }
    }
}

const postBatcher = new TranslationBatcher(
    API_CONFIG.MAX_POSTS_PER_BATCH,
    API_CONFIG.BATCH_DELAY_MS,
    async (postIds, lang) => {
        const data = await callGqlTranslation(
            'TranslationsPosts',
            {
                postIds,
                includeStillMediaAltText: false,
                includePlaybackMp4s: false,
                includeGalleryAdUrl: false,
            },
            lang,
        );
        const map = new Map();
        const items = (data && data.postsInfoByIds) || [];
        for (const item of items) {
            if (!item || !item.id) continue;
            const content = item.content || {};
            const parsed = {
                id: item.id,
                isTranslated: Boolean(item.isTranslated),
                translatedLanguage: item.translatedLanguage || lang,
                title: item.title ? decodeHtmlEntities(item.title) : '',
                markdown: content.markdown || content.html || '',
            };
            cacheSet(`p|${item.id}|${lang}`, parsed);
            map.set(item.id, parsed);
        }
        return map;
    },
);

const commentBatcher = new TranslationBatcher(
    API_CONFIG.MAX_COMMENTS_PER_BATCH,
    API_CONFIG.BATCH_DELAY_MS,
    async (commentIds, lang) => {
        const data = await callGqlTranslation(
            'TranslationsComments',
            {
                commentIds,
                includeCommentsHtmlField: true,
            },
            lang,
        );
        const map = new Map();
        const items = (data && data.commentsByIds) || [];
        for (const item of items) {
            if (!item || !item.id) continue;
            const content = item.content || {};
            const info = content.translationInfo || {};
            const parsed = {
                id: item.id,
                isTranslated: Boolean(info.isTranslated),
                translatedLanguage: lang,
                title: '',
                markdown: content.markdown || content.html || '',
            };
            cacheSet(`c|${item.id}|${lang}`, parsed);
            map.set(item.id, parsed);
        }
        return map;
    },
);

export function getPostTranslation(postId, lang, force = false) {
    const key = `p|${postId}|${lang}`;
    if (!force) {
        const hit = cacheGet(key);
        if (hit) return Promise.resolve(hit);
    }
    return dedupe(force ? `${key}|f` : key, () => postBatcher.enqueue(postId, lang));
}

export function getCommentTranslation(commentId, lang, force = false) {
    const key = `c|${commentId}|${lang}`;
    if (!force) {
        const hit = cacheGet(key);
        if (hit) return Promise.resolve(hit);
    }
    return dedupe(force ? `${key}|f` : key, () => commentBatcher.enqueue(commentId, lang));
}

export function friendlyError(err) {
    if (!err) return '未知错误';
    if (err.status === 429) return '请求过于频繁 (429)，请稍后再试';
    if (err.status === 403) return '官方接口拒绝访问 (403)，请确认脚本管理器允许修改 User-Agent';
    if (err.status === 401) return '匿名凭证失效 (401)，请重试或重置 Token';
    if (err.status >= 500) return `Reddit 服务暂时异常 (${err.status})`;
    return err.message || '网络请求失败';
}
