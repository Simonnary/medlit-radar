#!/usr/bin/env node
/**
 * Live smoke test: starts MedLit Radar on an ephemeral port using the local
 * .env, runs a real PubMed search + enrichment + AI insight, and prints a
 * secret-free summary. Requires network access.
 */
import path from 'node:path';
import { loadDotEnv } from '../src/lib/env.js';
import { loadConfig } from '../src/config.js';
import { createRuntime } from '../src/runtime.js';
import { createApp } from '../src/app.js';

const cwd = process.cwd();
loadDotEnv(path.join(cwd, '.env'));
const config = loadConfig(process.env, { cwd });
const runtime = createRuntime(config);
const app = createApp({
  config,
  feedService: runtime.feedService,
  logger: { error() {}, warn() {} },
});
const server = app.createServer();

const port = await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const base = `http://127.0.0.1:${port}`;

async function post(pathname, body) {
  const res = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // leave null
  }
  if (!res.ok || !data || data.ok === false) {
    const message = data && data.error && data.error.message ? data.error.message : `HTTP ${res.status}`;
    throw new Error(`${pathname} 失败：${message}`);
  }
  return data;
}

try {
  const health = await (await fetch(`${base}/api/health`)).json();
  console.log(`health: ok=${health.ok}, version=${health.version}, translation=${health.features.translation}, easyscholar=${health.features.easyscholar}`);

  const query = process.env.SMOKE_QUERY || 'semaglutide';
  const days = Number(process.env.SMOKE_DAYS) || 30;
  const limit = Math.min(Math.max(Number(process.env.SMOKE_LIMIT) || 5, 1), 10);
  const started = Date.now();
  const feed = await post('/api/feed', { query, days, limit, refresh: true });
  console.log(`feed: query="${query}" days=${days} items=${feed.items.length} cached=${feed.meta.cached} needsEnrich=${feed.meta.needsEnrich.length} (${Date.now() - started}ms)`);

  if (!feed.items.length) {
    throw new Error('检索结果为空，请尝试 SMOKE_DAYS=90 或更换 SMOKE_QUERY');
  }

  let items = feed.items;
  if (feed.meta.needsEnrich.length) {
    const enrich = await post('/api/enrich', { pmids: feed.meta.needsEnrich, retryErrors: true });
    const patchMap = new Map(enrich.patches.map((patch) => [String(patch.pmid), patch]));
    items = items.map((paper) => ({ ...paper, ...(patchMap.get(String(paper.pmid)) || {}) }));
    console.log(`enrich: enriched=${enrich.meta.enriched}, translationWarn=${enrich.warnings.translation ? enrich.warnings.translation.code : 'none'}, metricsWarn=${enrich.warnings.metrics ? enrich.warnings.metrics.code : 'none'}`);
  }

  const zhCount = items.filter((paper) => paper.titleZh).length;
  const rankOk = items.filter((paper) => paper.rank && paper.rank.status === 'ok').length;
  const rankNotFound = items.filter((paper) => paper.rank && paper.rank.status === 'not_found').length;
  const rankError = items.filter((paper) => paper.rank && paper.rank.status === 'error').length;
  console.log(`result: zhTitles=${zhCount}/${items.length}, rankOk=${rankOk}, rankNotFound=${rankNotFound}, rankError=${rankError}`);

  const first = items[0];
  console.log(`first: PMID=${first.pmid} | 期刊=${first.journal || '未知'} | CAS=${first.rank && first.rank.casText ? first.rank.casText : '-'} | IF=${first.rank && first.rank.impactFactor !== null && first.rank.impactFactor !== undefined ? first.rank.impactFactor : '-'} | 中文标题=${first.titleZh || '(未生成)'} | 摘要=${first.abstract ? `${first.abstract.length} chars` : '0'}`);

  if (health.features.translation) {
    const insight = await post('/api/insight', { pmid: first.pmid });
    console.log(`insight: cached=${insight.cached}, chars=${insight.insight.length}, preview=${insight.insight.replace(/\s+/g, ' ').slice(0, 80)}…`);
  }

  if (health.features.easyscholar && rankError > 0) {
    console.log('提示：部分期刊指标查询报错，可能是 EasyScholar 限流或额度问题；可在 UI 中稍后刷新重试。');
  }
  if (health.features.translation && zhCount === 0) {
    console.log('提示：中文标题全部未生成，请检查 LLM 配置或上游模型状态。');
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`smoke failed: ${err && err.message ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await new Promise((resolve) => server.close(resolve));
}
