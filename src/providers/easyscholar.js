import { fetchText, HttpError, defaultSleep } from '../lib/http.js';
import { JsonFileCache } from '../lib/cache.js';
import { normalizeJournalKey, cleanSingleLine } from '../lib/text.js';

export const EASYSCHOLAR_ENDPOINT = 'https://www.easyscholar.cc/open/getPublicationRank';
export const MAX_JOURNALS = 15;
export const RANK_CACHE_TTL_MS = 30 * 24 * 3600 * 1000;
export const RATE_RETRY_DELAYS = [700, 1500];

export function parseImpactFactor(raw) {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (!text || /^(n\/a|na|无|暂无|null|-|--)$/i.test(text)) return null;
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number(match[0]);
  return Number.isFinite(value) ? value : null;
}

export function parseCasZone(raw) {
  const text = String(raw || '').trim();
  if (!text) return { zone: 0, text: '' };
  const match = text.match(/([1-4])\s*区/);
  return { zone: match ? Number(match[1]) : 0, text: cleanSingleLine(text) };
}

export function parseTopFlag(raw) {
  const text = String(raw || '').trim();
  if (!text) return false;
  return !/^(无|否|非|不是|false|0|no|n|none)$/i.test(text);
}

export function parseJcrQuartile(raw) {
  const text = String(raw || '').trim();
  const match = text.match(/Q([1-4])/i);
  return match ? `Q${match[1]}` : '';
}

function emptyRank(status, extra = {}) {
  return {
    status,
    casZone: 0,
    casText: '',
    casTop: false,
    impactFactor: null,
    jcrQuartile: '',
    ...extra,
  };
}

/**
 * Normalize an EasyScholar API payload. Throws an Error with `code` set when
 * the upstream application-level status is not 200.
 */
export function normalizeRankPayload(payload, journal) {
  const code = payload && payload.code !== undefined ? Number(payload.code) : Number.NaN;
  if (!payload || !Number.isFinite(code) || code !== 200) {
    const msg = String((payload && (payload.msg || payload.message)) || '返回格式异常');
    const err = new Error(`EasyScholar 返回错误（code=${payload ? payload.code : 'unknown'}）：${msg}`);
    if (code === 40006 || code === 429 || /频繁|rate\s*limit|too\s*many/i.test(msg)) {
      err.code = 'RANK_RATE_LIMITED';
    } else if (/额度|quota|次数|balance/i.test(msg)) {
      err.code = 'RANK_QUOTA_EXCEEDED';
    } else {
      err.code = 'RANK_API_ERROR';
    }
    throw err;
  }

  const official = payload && payload.data && payload.data.officialRank
    ? payload.data.officialRank.all
    : null;

  if (!official || typeof official !== 'object' || Object.keys(official).length === 0) {
    return emptyRank('not_found');
  }

  // Prefer the CAS upgraded classification; fall back to the legacy/base field.
  const cas = parseCasZone(official.sciUp || official.sciBase || '');
  return {
    status: 'ok',
    casZone: cas.zone,
    casText: cas.text,
    casTop: parseTopFlag(official.sciUpTop),
    impactFactor: parseImpactFactor(official.sciif),
    jcrQuartile: parseJcrQuartile(official.sci),
  };
}

function errorResult(journal, code, message) {
  return {
    journal,
    ...emptyRank('error', { code, message }),
  };
}

function statusToError(status) {
  if (status === 402) return ['RANK_QUOTA_EXCEEDED', 'EasyScholar 接口额度不足（402）'];
  if (status === 429) return ['RANK_RATE_LIMITED', 'EasyScholar 请求过于频繁（429）'];
  if (status === 401 || status === 403) return ['RANK_AUTH_FAILED', 'EasyScholar API Key 无效或没有权限'];
  return ['RANK_HTTP_ERROR', `EasyScholar 请求失败（HTTP ${status}）`];
}

/**
 * EasyScholar client with per-journal cache and polite sequential requests.
 * The secret key is only used in upstream request URLs; it is never included
 * in return values, errors, or cache entries.
 */
export function createRankClient(options = {}) {
  const endpoint = options.endpoint || EASYSCHOLAR_ENDPOINT;
  const secretKey = String(options.secretKey || '').trim();
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 12000;
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : RANK_CACHE_TTL_MS;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const sleep = typeof options.sleep === 'function' ? options.sleep : defaultSleep;
  const retryDelays = Array.isArray(options.retryDelays) ? options.retryDelays : RATE_RETRY_DELAYS;
  const cache = new JsonFileCache(options.cacheFile || '', {
    persist: !!options.cacheFile,
    now: options.now,
  });

  function isConfigured() {
    return !!secretKey;
  }

  async function queryOnce(journal) {
    let url;
    try {
      url = new URL(endpoint);
      url.searchParams.set('secretKey', secretKey);
      url.searchParams.set('publicationName', journal);
    } catch {
      return errorResult(journal, 'RANK_BAD_CONFIG', 'EasyScholar 接口地址配置无效');
    }

    let body;
    try {
      const res = await fetchText(
        fetchImpl,
        url.toString(),
        { method: 'GET', headers: { Accept: 'application/json' } },
        timeoutMs,
      );
      body = res.text;
    } catch (err) {
      if (err instanceof HttpError && err.status) {
        const [code, message] = statusToError(err.status);
        return errorResult(journal, code, message);
      }
      return errorResult(journal, 'RANK_NETWORK_ERROR', 'EasyScholar 网络请求失败，请稍后重试');
    }

    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return errorResult(journal, 'RANK_BAD_RESPONSE', 'EasyScholar 返回了无法解析的内容');
    }

    try {
      return { journal, ...normalizeRankPayload(payload, journal) };
    } catch (err) {
      return errorResult(journal, err.code || 'RANK_API_ERROR', err.message || 'EasyScholar 查询失败');
    }
  }

  async function queryWithRetry(journal) {
    let result = await queryOnce(journal);
    for (let attempt = 0; result.code === 'RANK_RATE_LIMITED' && attempt < retryDelays.length; attempt++) {
      const delay = retryDelays[attempt];
      if (delay > 0) await sleep(delay);
      result = await queryOnce(journal);
    }
    return result;
  }

  /**
   * Look up metrics for up to MAX_JOURNALS unique journal names.
   * Returns entries in first-seen order; duplicate names collapse to one entry.
   */
  async function lookup(journalNames) {
    const input = Array.isArray(journalNames) ? journalNames : [];
    const unique = [];
    const seen = new Set();

    for (const raw of input) {
      const name = cleanSingleLine(raw);
      if (!name) continue;
      const key = normalizeJournalKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push({ name, key });
      if (unique.length >= MAX_JOURNALS) break;
    }

    if (!secretKey) {
      return unique.map(({ name }) => ({
        journal: name,
        ...emptyRank('unconfigured', {
          code: 'EASYSCHOLAR_NOT_CONFIGURED',
          message: '未配置 EasyScholar API Key',
        }),
      }));
    }

    const results = [];
    for (const { name, key } of unique) {
      const cacheKey = `rank:v1:${key}`;
      const cached = cache.get(cacheKey, ttlMs);
      if (cached && (cached.status === 'ok' || cached.status === 'not_found')) {
        results.push({ ...cached, journal: name, fromCache: true });
        continue;
      }

      const fresh = await queryWithRetry(name);
      if (fresh.status === 'ok' || fresh.status === 'not_found') {
        cache.set(cacheKey, fresh);
      }
      results.push({ ...fresh, journal: name, fromCache: false });
    }

    return results;
  }

  return {
    lookup,
    isConfigured,
    endpoint,
  };
}
