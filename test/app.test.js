import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { PROJECT_ROOT } from '../src/config.js';
import { AppError } from '../src/lib/errors.js';

const config = {
  version: '0.1.0-test',
  publicDir: `${PROJECT_ROOT}/public`,
};

function stubService(overrides = {}) {
  return {
    features: () => ({ translation: true, easyscholar: false }),
    search: async (body) => ({
      items: [{ pmid: '100001', title: 'Test paper' }],
      meta: { query: body.query, days: body.days ?? 30, limit: body.limit ?? 10, count: 1, cached: false },
    }),
    enrich: async (body) => ({
      patches: (body.pmids || []).map((pmid) => ({ pmid, titleZh: '中文', translationStatus: 'done', rank: { status: 'pending' } })),
      warnings: { translation: null, metrics: null },
      meta: { enriched: (body.pmids || []).length },
    }),
    insight: async (body) => ({ pmid: body.pmid, insight: '• 要点', cached: false }),
    ...overrides,
  };
}

async function withServer(feedService, fn) {
  const app = createApp({
    config,
    feedService: feedService || stubService(),
    logger: { error() {}, warn() {} },
  });
  const server = app.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('health endpoint returns feature flags and security headers', async () => {
  await withServer(null, async (base) => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
    const body = await res.json();
    assert.deepEqual(body, {
      ok: true,
      name: 'medlit-radar',
      version: '0.1.0-test',
      features: { translation: true, easyscholar: false },
    });
  });
});

test('API routes validate method, JSON body and forward payloads', async () => {
  await withServer(null, async (base) => {
    const feed = await fetch(`${base}/api/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'semaglutide', days: 30, limit: 5 }),
    });
    assert.equal(feed.status, 200);
    const feedBody = await feed.json();
    assert.equal(feedBody.ok, true);
    assert.equal(feedBody.items[0].pmid, '100001');
    assert.equal(feedBody.meta.limit, 5);

    const enrich = await fetch(`${base}/api/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pmids: ['100001'] }),
    });
    assert.equal(enrich.status, 200);
    assert.equal((await enrich.json()).patches[0].titleZh, '中文');

    const insight = await fetch(`${base}/api/insight`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pmid: '100001' }),
    });
    assert.equal(insight.status, 200);
    assert.equal((await insight.json()).insight, '• 要点');

    const wrongMethod = await fetch(`${base}/api/feed`);
    assert.equal(wrongMethod.status, 405);
    assert.equal((await wrongMethod.json()).error.code, 'METHOD_NOT_ALLOWED');

    const badJson = await fetch(`${base}/api/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad',
    });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).error.code, 'BAD_JSON_BODY');

    const arrayBody = await fetch(`${base}/api/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '[1,2]',
    });
    assert.equal(arrayBody.status, 400);
    assert.equal((await arrayBody.json()).error.code, 'BAD_JSON_BODY');

    const unknown = await fetch(`${base}/api/unknown`);
    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).error.code, 'NOT_FOUND');
  });
});

test('API rejects oversized bodies and surfaces AppError status codes', async () => {
  const service = stubService({
    search: async (body) => {
      if (body.query === 'fail') throw new AppError('检索参数有问题', { code: 'BAD_QUERY', statusCode: 422 });
      if (body.query === 'boom') throw new Error('secret internal detail');
      return { items: [], meta: { query: body.query } };
    },
  });
  await withServer(service, async (base) => {
    const huge = await fetch(`${base}/api/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'x'.repeat(70 * 1024) }),
    });
    assert.equal(huge.status, 413);
    assert.equal((await huge.json()).error.code, 'BODY_TOO_LARGE');

    const failed = await fetch(`${base}/api/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'fail' }),
    });
    assert.equal(failed.status, 422);
    assert.deepEqual((await failed.json()).error, { code: 'BAD_QUERY', message: '检索参数有问题' });

    const boom = await fetch(`${base}/api/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'boom' }),
    });
    assert.equal(boom.status, 500);
    const boomBody = await boom.json();
    assert.equal(boomBody.error.code, 'INTERNAL_ERROR');
    assert.equal(JSON.stringify(boomBody).includes('secret internal detail'), false);
  });
});

test('static files serve with correct types and reject traversal', async () => {
  await withServer(null, async (base) => {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    const html = await home.text();
    assert.match(html, /MedLit Radar/);
    assert.match(html, /id="searchForm"/);

    const css = await fetch(`${base}/styles.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);

    const js = await fetch(`${base}/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /text\/javascript/);

    const favicon = await fetch(`${base}/favicon.svg`);
    assert.equal(favicon.status, 200);
    assert.match(favicon.headers.get('content-type'), /image\/svg\+xml/);

    const head = await fetch(`${base}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    const missing = await fetch(`${base}/missing-file.js`);
    assert.equal(missing.status, 404);

    const traversal = await fetch(`${base}/..%2f..%2fsrc%2fconfig.js`);
    assert.equal(traversal.status, 400);

    const postStatic = await fetch(`${base}/`, { method: 'POST' });
    assert.equal(postStatic.status, 405);
  });
});
