import { AppError } from '../lib/errors.js';
import { TtlMemoryCache } from '../lib/cache.js';
import { normalizeJournalKey } from '../lib/text.js';

export const ALLOWED_DAYS = [7, 30, 90, 365];
export const MAX_LIMIT = 20;
export const MAX_QUERY_LENGTH = 160;

function clone(value) {
  if (value === undefined) return undefined;
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

function cleanRankForPaper(rank) {
  if (!rank) return { status: 'pending' };
  const status = ['pending', 'ok', 'not_found', 'error', 'unconfigured'].includes(rank.status)
    ? rank.status
    : 'error';
  return {
    status,
    casZone: Number(rank.casZone) || 0,
    casText: String(rank.casText || ''),
    casTop: !!rank.casTop,
    impactFactor: typeof rank.impactFactor === 'number' && Number.isFinite(rank.impactFactor)
      ? rank.impactFactor
      : null,
    jcrQuartile: String(rank.jcrQuartile || ''),
    ...(rank.code ? { code: String(rank.code) } : {}),
    ...(rank.message ? { message: String(rank.message) } : {}),
  };
}

/**
 * Validate and normalize POST /api/feed input.
 */
export function validateFeedInput(input) {
  const body = input && typeof input === 'object' ? input : {};
  const query = String(body.query === undefined ? '' : body.query).trim();
  if (!query) throw new AppError('请输入检索关键词', { code: 'QUERY_REQUIRED' });
  if (query.length > MAX_QUERY_LENGTH) {
    throw new AppError(`检索关键词不能超过 ${MAX_QUERY_LENGTH} 个字符`, { code: 'QUERY_TOO_LONG' });
  }

  const days = body.days === undefined ? 30 : Number(body.days);
  if (!ALLOWED_DAYS.includes(days)) {
    throw new AppError(`时间范围仅支持 ${ALLOWED_DAYS.join(' / ')} 天`, { code: 'BAD_DAYS' });
  }

  const limitRaw = body.limit === undefined ? 10 : Number(body.limit);
  const limit = Number.isInteger(limitRaw) ? limitRaw : Number.NaN;
  if (!Number.isFinite(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new AppError(`返回条数需为 1–${MAX_LIMIT} 的整数`, { code: 'BAD_LIMIT' });
  }

  return {
    query,
    days,
    limit,
    refresh: !!body.refresh,
  };
}

/**
 * Core feed orchestration:
 *   1. PubMed search + summaries + best-effort abstracts
 *   2. /api/enrich adds title translations and EasyScholar metrics
 *   3. /api/insight generates an optional AI quick-read from cached papers
 */
export function createFeedService(options = {}) {
  const pubmed = options.pubmed;
  const ranks = options.ranks;
  const translator = options.translator;
  const cacheTtlMs = Number.isFinite(options.cacheTtlMs) ? options.cacheTtlMs : 10 * 60 * 1000;
  const maxPapers = Number.isFinite(options.maxPapers) ? options.maxPapers : 800;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const logger = options.logger || console;

  const papers = new Map();
  const feedCache = new TtlMemoryCache({
    ttlMs: cacheTtlMs,
    maxEntries: 100,
    now,
  });

  function features() {
    return {
      translation: !!(translator && translator.isConfigured()),
      easyscholar: !!(ranks && ranks.isConfigured()),
    };
  }

  function putPaper(paper) {
    if (papers.has(paper.pmid)) papers.delete(paper.pmid);
    papers.set(paper.pmid, paper);
    while (papers.size > maxPapers) {
      const oldest = papers.keys().next().value;
      papers.delete(oldest);
    }
  }

  function normalizePaper(base, existing) {
    const translationEnabled = features().translation;
    let translationStatus;
    if (existing && existing.translationStatus === 'done' && existing.titleZh) {
      translationStatus = 'done';
    } else if (!translationEnabled) {
      translationStatus = 'unconfigured';
    } else if (existing && existing.translationStatus === 'error') {
      translationStatus = 'error';
    } else {
      translationStatus = existing && existing.titleZh ? 'done' : 'pending';
    }

    return {
      pmid: String(base.pmid),
      title: base.title || '',
      titleZh: existing ? existing.titleZh || '' : '',
      journal: base.journal || '',
      journalAbbr: base.journalAbbr || '',
      pubDate: base.pubDate || '',
      authors: Array.isArray(base.authors) ? base.authors : [],
      authorText: base.authorText || '',
      doi: base.doi || '',
      url: base.url || `https://pubmed.ncbi.nlm.nih.gov/${base.pmid}/`,
      abstract: base.abstract || '',
      translationStatus,
      rank: existing && existing.rank ? existing.rank : { status: 'pending' },
      insight: existing ? existing.insight || '' : '',
    };
  }

  function needsEnrich(paper) {
    if (!paper) return false;
    const translationPending = features().translation
      && paper.translationStatus !== 'done'
      && paper.translationStatus !== 'error'
      && !paper.titleZh;
    // An unconfigured rank is also "needs enrich" so the enrich response can
    // tell the UI the feature is unavailable; it makes no upstream request.
    const rankPending = !paper.rank || paper.rank.status === 'pending';
    return translationPending || rankPending;
  }

  function metaFor({ query, days, limit, count, cached }) {
    const stamp = new Date(now()).toISOString();
    return {
      query,
      days,
      limit,
      count,
      cached: !!cached,
      fetchedAt: stamp,
      updatedAt: stamp,
      features: features(),
    };
  }

  async function search(input) {
    const { query, days, limit, refresh } = validateFeedInput(input);
    const cacheKey = `feed:v1:${days}:${limit}:${query.toLowerCase()}`;

    if (!refresh) {
      const hit = feedCache.get(cacheKey);
      if (hit) {
        const items = hit.pmids.map((id) => clone(papers.get(id))).filter(Boolean);
        return {
          items,
          meta: {
            ...hit.meta,
            cached: true,
            fetchedAt: new Date(now()).toISOString(),
            count: items.length,
            needsEnrich: items.filter(needsEnrich).map((p) => p.pmid),
            features: features(),
          },
        };
      }
    }

    let basePapers;
    try {
      basePapers = await pubmed.search({ query, days, limit });
    } catch (err) {
      const message = (err && err.message) || 'PubMed 检索失败，请稍后重试';
      throw new AppError(`文献检索失败：${message}`, {
        code: 'PUBMED_UPSTREAM_ERROR',
        statusCode: 502,
        cause: err,
      });
    }

    const ordered = [];
    for (const base of basePapers) {
      const existing = papers.get(base.pmid);
      const merged = normalizePaper(base, existing);
      putPaper(merged);
      ordered.push(merged);
    }

    const meta = metaFor({ query, days, limit, count: ordered.length, cached: false });
    feedCache.set(cacheKey, { pmids: ordered.map((p) => p.pmid), meta });
    const items = ordered.map(clone);

    return {
      items,
      meta: {
        ...meta,
        needsEnrich: items.filter(needsEnrich).map((p) => p.pmid),
      },
    };
  }

  function publicPaper(paper) {
    return {
      pmid: paper.pmid,
      titleZh: paper.titleZh || '',
      translationStatus: paper.translationStatus,
      rank: cleanRankForPaper(paper.rank),
      insight: paper.insight || '',
    };
  }

  /**
   * Enrich cached papers with translations and EasyScholar metrics.
   * Never throws for partial provider failures; returns warnings instead.
   */
  async function enrich(input = {}) {
    const rawPmids = Array.isArray(input.pmids) ? input.pmids : [];
    const pmids = [...new Set(rawPmids.map((id) => String(id)).filter((id) => /^\d{1,12}$/.test(id)))].slice(0, 30);
    const retryErrors = !!input.retryErrors;
    const targets = pmids.map((id) => papers.get(id)).filter(Boolean);
    const warnings = { translation: null, metrics: null };

    if (!targets.length) {
      return { patches: [], warnings, meta: { enriched: 0, features: features() } };
    }

    const translationEnabled = features().translation;
    const rankEnabled = features().easyscholar;

    const translationTargets = translationEnabled
      ? targets.filter((p) => (!p.titleZh && p.translationStatus !== 'done')
        && (p.translationStatus === 'pending' || (retryErrors && p.translationStatus === 'error')))
      : [];

    const rankTargets = targets.filter((p) => p.rank
      && (p.rank.status === 'pending' || (retryErrors && p.rank.status === 'error')));

    const jobs = [];

    if (!translationEnabled) {
      for (const paper of targets) {
        if (paper.translationStatus === 'pending') paper.translationStatus = 'unconfigured';
      }
    } else if (translationTargets.length) {
      jobs.push(
        translator.translateTitles(translationTargets).then((map) => {
          for (const paper of translationTargets) {
            const zh = map[paper.pmid];
            if (zh) {
              paper.titleZh = zh;
              paper.translationStatus = 'done';
            } else {
              paper.translationStatus = 'error';
            }
          }
          if (!Object.keys(map).length) {
            warnings.translation = {
              code: 'TRANSLATION_EMPTY',
              message: '翻译模型没有返回可用的中文标题',
            };
          }
        }).catch((err) => {
          for (const paper of translationTargets) paper.translationStatus = 'error';
          warnings.translation = {
            code: (err && err.code) || 'TRANSLATION_FAILED',
            message: (err && err.message) || '标题翻译失败，已保留英文标题',
          };
        }),
      );
    }

    if (!rankEnabled) {
      for (const paper of targets) {
        if (paper.rank && paper.rank.status === 'pending') {
          paper.rank = cleanRankForPaper({ status: 'unconfigured' });
        }
      }
      warnings.metrics = {
        code: 'EASYSCHOLAR_NOT_CONFIGURED',
        message: '未配置 EasyScholar API Key，分区与影响因子暂不可用',
      };
    } else if (rankTargets.length) {
      const journals = [...new Set(rankTargets.map((p) => p.journal).filter(Boolean))];
      jobs.push(
        ranks.lookup(journals).then((results) => {
          const byJournal = new Map();
          for (const item of results || []) {
            if (item && item.journal) byJournal.set(normalizeJournalKey(item.journal), item);
          }
          let hasError = false;
          let firstError = null;
          for (const paper of rankTargets) {
            const result = byJournal.get(normalizeJournalKey(paper.journal));
            if (!result) {
              paper.rank = cleanRankForPaper({
                status: 'error',
                code: 'RANK_MISSING',
                message: '未返回该期刊的指标结果',
              });
              hasError = true;
              continue;
            }
            paper.rank = cleanRankForPaper(result);
            if (result.status === 'error') {
              hasError = true;
              if (!firstError) firstError = result;
            }
          }
          if (hasError) {
            warnings.metrics = {
              code: (firstError && firstError.code) || 'RANK_PARTIAL_ERROR',
              message: (firstError && firstError.message) || '部分期刊指标暂不可用，请稍后刷新重试',
            };
          }
        }).catch((err) => {
          for (const paper of rankTargets) {
            paper.rank = cleanRankForPaper({
              status: 'error',
              code: 'RANK_FAILED',
              message: '期刊指标查询失败',
            });
          }
          warnings.metrics = {
            code: (err && err.code) || 'RANK_FAILED',
            message: (err && err.message) || '期刊指标查询失败，请稍后重试',
          };
        }),
      );
    }

    if (jobs.length) await Promise.all(jobs);

    return {
      patches: targets.map(publicPaper),
      warnings,
      meta: {
        enriched: targets.length,
        features: features(),
      },
    };
  }

  async function insight(input = {}) {
    const pmid = String(input.pmid === undefined ? '' : input.pmid).trim();
    if (!/^\d{1,12}$/.test(pmid)) {
      throw new AppError('无效的 PMID', { code: 'BAD_PMID' });
    }
    const paper = papers.get(pmid);
    if (!paper) {
      throw new AppError('未找到该文献，请先搜索一次', { code: 'PAPER_NOT_FOUND', statusCode: 404 });
    }
    if (!translator || !translator.isConfigured()) {
      throw new AppError('未配置翻译模型，暂时无法生成 AI 速读', {
        code: 'LLM_NOT_CONFIGURED',
        statusCode: 503,
      });
    }
    if (paper.insight) {
      return { pmid, insight: paper.insight, cached: true };
    }

    try {
      const text = await translator.insight(paper);
      paper.insight = text;
      return { pmid, insight: text, cached: false };
    } catch (err) {
      logger.warn?.('[insight] failed:', (err && err.code) || 'LLM_ERROR');
      throw new AppError((err && err.message) || 'AI 速读生成失败，请稍后重试', {
        code: (err && err.code) || 'LLM_FAILED',
        statusCode: 502,
        cause: err,
      });
    }
  }

  return {
    search,
    enrich,
    insight,
    features,
    getPaper: (pmid) => clone(papers.get(String(pmid))),
  };
}
