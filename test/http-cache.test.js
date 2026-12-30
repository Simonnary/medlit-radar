import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withRetry, isRetryableStatus, HttpError } from '../src/lib/http.js';
import { TtlMemoryCache, JsonFileCache } from '../src/lib/cache.js';

test('isRetryableStatus classifies transient failures', () => {
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(500), true);
  assert.equal(isRetryableStatus(408), true);
  assert.equal(isRetryableStatus(400), false);
  assert.equal(isRetryableStatus(404), false);
});

test('withRetry retries retryable errors with configured delays', async () => {
  const delays = [];
  let attempts = 0;
  const value = await withRetry(async () => {
    attempts++;
    if (attempts < 3) {
      const err = new Error('temporary');
      err.retryable = true;
      throw err;
    }
    return 'ok';
  }, { delays: [5, 7], retries: 2, sleep: async (ms) => { delays.push(ms); } });

  assert.equal(value, 'ok');
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [5, 7]);
});

test('withRetry does not retry non-retryable errors', async () => {
  let attempts = 0;
  await assert.rejects(
    withRetry(async () => {
      attempts++;
      throw new HttpError('bad request', { status: 400, retryable: false });
    }, { delays: [1], sleep: async () => {} }),
    /bad request/,
  );
  assert.equal(attempts, 1);
});

test('TtlMemoryCache expires entries and evicts oldest', () => {
  let clock = 1000;
  const cache = new TtlMemoryCache({ ttlMs: 100, maxEntries: 2, now: () => clock });
  cache.set('a', 1);
  assert.equal(cache.get('a'), 1);
  clock += 100;
  assert.equal(cache.get('a'), undefined);

  cache.set('x', 1);
  cache.set('y', 2);
  cache.set('z', 3);
  assert.equal(cache.get('x'), undefined);
  assert.equal(cache.get('y'), 2);
  assert.equal(cache.size, 2);
});

test('JsonFileCache persists, expires and tolerates corrupt files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medlit-cache-'));
  const file = path.join(dir, 'cache.json');
  let clock = 5000;
  const cache = new JsonFileCache(file, { now: () => clock });
  cache.set('k', { status: 'ok', value: 3 });
  assert.deepEqual(cache.get('k', 100), { status: 'ok', value: 3 });

  const reloaded = new JsonFileCache(file, { now: () => clock + 10 });
  assert.deepEqual(reloaded.get('k', 1000), { status: 'ok', value: 3 });
  assert.equal(reloaded.get('k', 5), undefined);

  fs.writeFileSync(file, '{broken', 'utf8');
  const broken = new JsonFileCache(file);
  assert.equal(broken.get('anything', 100), undefined);
});
