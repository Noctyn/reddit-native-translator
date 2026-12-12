import { CACHE_KEY } from './constants.js';
import { config, readStore, writeStore } from './config.js';
import { debounce } from './dom.js';

/* =====================================================================
 * 本地持久化 LRU 译文缓存（最多 1000 条，有效期 3 天，紧凑数组序列化）
 * 键格式：p|<t3_id>|<lang>（帖子） · c|<t1_id>|<lang>（评论）
 * ===================================================================== */
export const CACHE_LIMIT = 1000;
export const CACHE_TTL = 3 * 24 * 3600 * 1000;

export const cache = new Map();
export const inflight = new Map();
let cacheDirty = false;

export const isCacheDirty = () => cacheDirty;

export function unpackCacheVal(raw) {
    if (!raw) return null;
    if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
    if (Array.isArray(raw)) {
        // [title, markdown, isTranslated(0/1), timestamp, targetLang]
        return {
            title: raw[0] || '',
            markdown: raw[1] || '',
            isTranslated: Boolean(raw[2]),
            t: raw[3] || 0,
            translatedLanguage: raw[4] || '',
        };
    }
    return null;
}

export function packCacheVal(v) {
    if (!v) return null;
    return [
        v.title || '',
        v.markdown || '',
        v.isTranslated ? 1 : 0,
        v.t || Date.now(),
        v.translatedLanguage || '',
    ];
}

export const validCacheItem = (item, now) => {
    if (!Array.isArray(item) || typeof item[0] !== 'string' || !item[1]) return false;
    const t = Array.isArray(item[1]) ? (item[1][3] || 0) : (item[1].t || 0);
    return now - t < CACHE_TTL;
};

export function loadPersistedCache() {
    if (!config.persistCache) return;
    const arr = readStore(CACHE_KEY, null);
    if (!Array.isArray(arr)) return;
    const now = Date.now();
    for (const item of arr) {
        if (validCacheItem(item, now)) {
            const val = unpackCacheVal(item[1]);
            if (val) cache.set(item[0], val);
        }
    }
}

export const flushCache = () => {
    if (!config.persistCache || !cacheDirty) return;
    cacheDirty = false;
    const now = Date.now();
    const merged = new Map();
    const stored = readStore(CACHE_KEY, null);
    if (Array.isArray(stored)) {
        for (const item of stored) if (validCacheItem(item, now)) merged.set(item[0], item[1]);
    }
    for (const [k, v] of cache) {
        merged.delete(k);
        merged.set(k, packCacheVal(v));
    }
    writeStore(CACHE_KEY, Array.from(merged.entries()).slice(-CACHE_LIMIT));
};

export const flushCacheIdle = () => {
    if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(() => flushCache(), { timeout: 2000 });
    } else {
        flushCache();
    }
};

// 10s 防抖 + 30s 最大等待时间，避免连续自动翻译时缓存长期不落盘
export const persistCacheSoon = debounce(flushCacheIdle, 10000, 30000);

export function cacheGet(key) {
    const v = cache.get(key);
    if (!v) return null;
    cache.delete(key);
    cache.set(key, v);
    return v;
}

export function cacheSet(key, value) {
    const stored = { ...value, t: Date.now() };
    cache.delete(key);
    cache.set(key, stored);
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cacheDirty = true;
    persistCacheSoon();
}

export function clearCaches() {
    cache.clear();
    cacheDirty = false;
    writeStore(CACHE_KEY, []);
}

export function dedupe(key, factory) {
    if (inflight.has(key)) return inflight.get(key);
    const p = Promise.resolve().then(factory).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
}
