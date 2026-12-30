import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseImpactFactor,
  parseCasZone,
  parseTopFlag,
  parseJcrQuartile,
  normalizeRankPayload,
  createRankClient,
} from '../src/providers/easyscholar.js';
import { memoryFetch, jsonResponse, textResponse } from '../scripts/test-helpers.js';

const SECRET = 'test-secret-key-value';

function okPayload(overrides = {}) {
  return {
    code: 200,
    msg: 'success',
    data: {
      officialRank: {
        all: {
          sciUp: '医学1区',
          sciUpTop: '是',
          sciif: '168.9',
          sci: 'Q1',
          ...overrides,
        },
      },
    },
  };
}

test('rank field parsers handle numeric and textual variants', () => {
  assert.equal(parseImpactFactor('168.9'), 168.9);
  assert.equal(parseImpactFactor('IF 5.4'), 5.4);
  assert.equal(parseImpactFactor('N/A'), null);
  assert.equal(parseImpactFactor(null), null);
  assert.deepEqual(parseCasZone('医学1区'), { zone: 1, text: '医学1区' });
  assert.deepEqual(parseCasZone(''), { zone: 0, text: '' });
  assert.equal(parseTopFlag('是'), true);
  assert.equal(parseTopFlag('否'), false);
  assert.equal(parseTopFlag(''), false);
  assert.equal(parseJcrQuartile('Q2'), 'Q2');
  assert.equal(parseJcrQuartile(''), '');
});

test('normalizeRankPayload maps official ranks and empty results', () => {
  const ok = normalizeRankPayload(okPayload(), 'Lancet');
  assert.deepEqual(ok, {
    status: 'ok',
    casZone: 1,
    casText: '医学1区',
    casTop: true,
    impactFactor: 168.9,
    jcrQuartile: 'Q1',
  });

  const empty = normalizeRankPayload({ code: 200, data: { officialRank: { all: {} } } }, 'Unknown');
  assert.equal(empty.status, 'not_found');

  assert.throws(
    () => normalizeRankPayload({ code: 40006, msg: '请求频繁' }, 'Lancet'),
    (err) => err.code === 'RANK_RATE_LIMITED',
  );
  assert.throws(
    () => normalizeRankPayload({ code: 402, msg: '额度不足' }, 'Lancet'),
    (err) => err.code === 'RANK_QUOTA_EXCEEDED',
  );
});

test('unconfigured client never calls upstream and marks unconfigured', async () => {
  const fetchImpl = memoryFetch(() => { throw new Error('should not fetch'); });
  const client = createRankClient({ secretKey: '', fetchImpl });
  assert.equal(client.isConfigured(), false);
  const results = await client.lookup(['Lancet', 'BMJ']);
  assert.equal(fetchImpl.calls.length, 0);
  assert.deepEqual(results.map((r) => r.status), ['unconfigured', 'unconfigured']);
  assert.equal(results[0].code, 'EASYSCHOLAR_NOT_CONFIGURED');
});

test('client retries 40006 rate limits then succeeds and never exposes secret', async () => {
  const sleeps = [];
  const fetchImpl = memoryFetch((call, index) => {
    if (index < 2) return jsonResponse({ code: 40006, msg: '请求频繁' });
    return jsonResponse(okPayload());
  });
  const client = createRankClient({
    secretKey: SECRET,
    fetchImpl,
    sleep: async (ms) => { sleeps.push(ms); },
  });

  const results = await client.lookup(['The Lancet']);
  assert.equal(fetchImpl.calls.length, 3);
  assert.deepEqual(sleeps, [700, 1500]);
  assert.equal(results[0].status, 'ok');
  assert.equal(results[0].impactFactor, 168.9);
  assert.equal(results[0].fromCache, false);
  assert.equal(JSON.stringify(results).includes(SECRET), false);
  assert.equal(new URL(fetchImpl.calls[0].url).searchParams.get('secretKey'), SECRET);
});

test('client caches successful and not_found results in JSON file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medlit-rank-'));
  const cacheFile = path.join(dir, 'rank-cache.json');
  let response = jsonResponse(okPayload());
  const fetchImpl = memoryFetch(() => response);

  const client = createRankClient({ secretKey: SECRET, cacheFile, fetchImpl });
  const first = await client.lookup(['Lancet', 'lancet', 'BMJ']);
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(first.length, 2);
  assert.equal(first[0].fromCache, false);
  assert.equal(cacheFile.length > 0, true);
  assert.equal(fs.readFileSync(cacheFile, 'utf8').includes(SECRET), false);

  response = jsonResponse({ code: 200, data: { officialRank: { all: {} } } });
  const second = await client.lookup(['Lancet']);
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(second[0].fromCache, true);
  assert.equal(second[0].status, 'ok');

  const client2 = createRankClient({ secretKey: SECRET, cacheFile, fetchImpl });
  const notFound = await client2.lookup(['Unknown Journal']);
  assert.equal(notFound[0].status, 'not_found');
  const third = await client2.lookup(['unknown journal']);
  assert.equal(third[0].fromCache, true);
  assert.equal(third[0].status, 'not_found');
});

test('client does not cache quota errors and reports HTTP errors safely', async () => {
  const fetchImpl = memoryFetch(() => textResponse('quota', 402));
  const client = createRankClient({
    secretKey: SECRET,
    fetchImpl,
    retryDelays: [],
    sleep: async () => {},
  });

  const first = await client.lookup(['Lancet']);
  const second = await client.lookup(['Lancet']);
  assert.equal(first[0].status, 'error');
  assert.equal(first[0].code, 'RANK_QUOTA_EXCEEDED');
  assert.equal(second[0].status, 'error');
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(JSON.stringify(first).includes(SECRET), false);
});

test('client caps unique journals at 15 and skips empty names', async () => {
  const fetchImpl = memoryFetch(() => jsonResponse(okPayload()));
  const client = createRankClient({ secretKey: SECRET, fetchImpl, retryDelays: [] });
  const names = ['  ', ...Array.from({ length: 20 }, (_, i) => `Journal ${i}`)];
  const results = await client.lookup(names);
  assert.equal(fetchImpl.calls.length, 15);
  assert.equal(results.length, 15);
});
