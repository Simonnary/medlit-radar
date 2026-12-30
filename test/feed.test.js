import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFeedInput, createFeedService } from '../src/services/feed.js';
import { basePaper } from '../scripts/test-helpers.js';

const logger = { warn() {}, error() {} };

function createFakes(overrides = {}) {
  const calls = { search: 0, lookup: 0, translate: 0, insight: 0 };
  const pubmed = {
    search: async () => {
      calls.search++;
      return [basePaper()];
    },
    ...overrides.pubmed,
  };
  const ranks = {
    isConfigured: () => true,
    lookup: async (journals) => {
      calls.lookup++;
      return journals.map((journal) => ({
        journal,
        status: 'ok',
        casZone: 1,
        casText: '医学1区',
        casTop: true,
        impactFactor: 50,
        jcrQuartile: 'Q1',
      }));
    },
    ...overrides.ranks,
  };
  const translator = {
    isConfigured: () => true,
    translateTitles: async (papers) => {
      calls.translate++;
      return Object.fromEntries(papers.map((paper) => [paper.pmid, '司美格鲁肽与肥胖']));
    },
    insight: async () => {
      calls.insight++;
      return '• 速读要点一\n• 速读要点二';
    },
    ...overrides.translator,
  };
  return { calls, pubmed, ranks, translator };
}

test('validateFeedInput enforces query, days and limit bounds', () => {
  assert.deepEqual(validateFeedInput({ query: '  semaglutide ' }), {
    query: 'semaglutide',
    days: 30,
    limit: 10,
    refresh: false,
  });
  assert.equal(validateFeedInput({ query: 'x', days: 7, limit: 20, refresh: 1 }).refresh, true);

  const cases = [
    [{}, 'QUERY_REQUIRED'],
    [{ query: 'x'.repeat(161) }, 'QUERY_TOO_LONG'],
    [{ query: 'x', days: 14 }, 'BAD_DAYS'],
    [{ query: 'x', limit: 0 }, 'BAD_LIMIT'],
    [{ query: 'x', limit: 21 }, 'BAD_LIMIT'],
    [{ query: 'x', limit: 1.5 }, 'BAD_LIMIT'],
  ];
  for (const [input, code] of cases) {
    assert.throws(() => validateFeedInput(input), (err) => err.code === code && err.statusCode === 400);
  }
});

test('feed search, enrich, cache and refresh preserve metadata', async () => {
  const { calls, pubmed, ranks, translator } = createFakes();
  let clock = new Date('2026-12-30T00:00:00Z').getTime();
  const service = createFeedService({
    pubmed,
    ranks,
    translator,
    cacheTtlMs: 60_000,
    now: () => clock,
    logger,
  });

  assert.deepEqual(service.features(), { translation: true, easyscholar: true });

  const first = await service.search({ query: 'semaglutide', days: 30, limit: 10 });
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].translationStatus, 'pending');
  assert.deepEqual(first.items[0].rank, { status: 'pending' });
  assert.deepEqual(first.meta.needsEnrich, ['100001']);
  assert.equal(first.meta.cached, false);

  const enriched = await service.enrich({ pmids: ['100001', '100001', 'bad'] });
  assert.equal(enriched.meta.enriched, 1);
  assert.equal(enriched.warnings.translation, null);
  assert.equal(enriched.warnings.metrics, null);
  assert.equal(enriched.patches[0].titleZh, '司美格鲁肽与肥胖');
  assert.equal(enriched.patches[0].translationStatus, 'done');
  assert.equal(enriched.patches[0].rank.status, 'ok');
  assert.equal(enriched.patches[0].rank.casZone, 1);
  assert.equal(calls.translate, 1);
  assert.equal(calls.lookup, 1);

  clock += 1000;
  const cached = await service.search({ query: 'Semaglutide', days: 30, limit: 10 });
  assert.equal(cached.meta.cached, true);
  assert.equal(cached.meta.needsEnrich.length, 0);
  assert.equal(cached.items[0].titleZh, '司美格鲁肽与肥胖');
  assert.equal(cached.items[0].rank.status, 'ok');
  assert.equal(calls.search, 1);

  const refreshed = await service.search({ query: 'semaglutide', days: 30, limit: 10, refresh: true });
  assert.equal(refreshed.meta.cached, false);
  assert.equal(calls.search, 2);
  assert.equal(refreshed.items[0].titleZh, '司美格鲁肽与肥胖');
  assert.equal(refreshed.meta.needsEnrich.length, 0);
});

test('feed enrich reports translation and metric failures without throwing', async () => {
  const failures = { translate: 1, lookup: 1 };
  const { calls, pubmed, ranks, translator } = createFakes();
  translator.translateTitles = async () => {
    calls.translate++;
    if (failures.translate-- > 0) {
      const err = new Error('翻译服务不可用');
      err.code = 'LLM_HTTP_ERROR';
      throw err;
    }
    return { '100001': '重试成功的中文标题' };
  };
  ranks.lookup = async (journals) => {
    calls.lookup++;
    if (failures.lookup-- > 0) {
      return journals.map((journal) => ({
        journal,
        status: 'error',
        code: 'RANK_QUOTA_EXCEEDED',
        message: 'EasyScholar 接口额度不足（402）',
      }));
    }
    return journals.map((journal) => ({
      journal,
      status: 'ok',
      casZone: 2,
      casText: '医学2区',
      casTop: false,
      impactFactor: 12.5,
      jcrQuartile: 'Q1',
    }));
  };

  const service = createFeedService({ pubmed, ranks, translator, logger });
  await service.search({ query: 'semaglutide', days: 30, limit: 10 });
  const first = await service.enrich({ pmids: ['100001'] });
  assert.equal(first.patches[0].translationStatus, 'error');
  assert.equal(first.patches[0].rank.status, 'error');
  assert.equal(first.warnings.translation.code, 'LLM_HTTP_ERROR');
  assert.equal(first.warnings.metrics.code, 'RANK_QUOTA_EXCEEDED');

  const retry = await service.enrich({ pmids: ['100001'], retryErrors: true });
  assert.equal(retry.patches[0].translationStatus, 'done');
  assert.equal(retry.patches[0].titleZh, '重试成功的中文标题');
  assert.equal(retry.patches[0].rank.status, 'ok');
  assert.equal(retry.patches[0].rank.impactFactor, 12.5);
  assert.equal(retry.warnings.translation, null);
  assert.equal(retry.warnings.metrics, null);
  assert.equal(calls.translate, 2);
  assert.equal(calls.lookup, 2);
});

test('feed reports unconfigured providers without calling them', async () => {
  const { calls, pubmed } = createFakes();
  let lookupCalls = 0;
  let translateCalls = 0;
  const service = createFeedService({
    pubmed,
    ranks: { isConfigured: () => false, lookup: async () => { lookupCalls++; return []; } },
    translator: { isConfigured: () => false, translateTitles: async () => { translateCalls++; return {}; }, insight: async () => '' },
    logger,
  });

  assert.deepEqual(service.features(), { translation: false, easyscholar: false });
  const result = await service.search({ query: 'semaglutide' });
  assert.equal(result.items[0].translationStatus, 'unconfigured');
  assert.deepEqual(result.meta.needsEnrich, ['100001']);

  const enriched = await service.enrich({ pmids: ['100001'] });
  assert.equal(enriched.warnings.metrics.code, 'EASYSCHOLAR_NOT_CONFIGURED');
  assert.equal(enriched.warnings.translation, null);
  assert.equal(enriched.patches[0].rank.status, 'unconfigured');
  assert.equal(lookupCalls, 0);
  assert.equal(translateCalls, 0);
  assert.equal(calls.search, 1);
});

test('feed insight validates input, caches result and handles failures', async () => {
  const { calls, pubmed, ranks, translator } = createFakes();
  const service = createFeedService({ pubmed, ranks, translator, logger });

  await assert.rejects(service.insight({ pmid: 'abc' }), (err) => err.code === 'BAD_PMID');
  await assert.rejects(service.insight({ pmid: '999' }), (err) => err.code === 'PAPER_NOT_FOUND' && err.statusCode === 404);

  await service.search({ query: 'semaglutide' });
  const first = await service.insight({ pmid: '100001' });
  assert.equal(first.cached, false);
  assert.match(first.insight, /速读要点/);
  const second = await service.insight({ pmid: '100001' });
  assert.equal(second.cached, true);
  assert.equal(calls.insight, 1);

  const noTranslator = createFeedService({
    pubmed,
    ranks,
    translator: { isConfigured: () => false },
    logger,
  });
  await noTranslator.search({ query: 'semaglutide' });
  await assert.rejects(noTranslator.insight({ pmid: '100001' }), (err) => err.code === 'LLM_NOT_CONFIGURED' && err.statusCode === 503);

  const failing = createFeedService({
    pubmed,
    ranks,
    translator: { isConfigured: () => true, insight: async () => { throw new Error('模型超时'); } },
    logger,
  });
  await failing.search({ query: 'semaglutide' });
  await assert.rejects(failing.insight({ pmid: '100001' }), (err) => err.statusCode === 502 && /模型超时/.test(err.message));
});

test('feed wraps upstream PubMed failures as 502 AppError', async () => {
  const service = createFeedService({
    pubmed: { search: async () => { throw new Error('upstream down'); } },
    ranks: { isConfigured: () => false, lookup: async () => [] },
    translator: { isConfigured: () => false },
    logger,
  });
  await assert.rejects(
    service.search({ query: 'semaglutide' }),
    (err) => err.code === 'PUBMED_UPSTREAM_ERROR' && err.statusCode === 502 && /upstream down/.test(err.message),
  );
});
