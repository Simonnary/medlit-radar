import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseDotEnv, loadDotEnv } from '../src/lib/env.js';
import { loadConfig, PROJECT_ROOT, VERSION } from '../src/config.js';

test('parseDotEnv supports comments, export, quotes and inline comments', () => {
  const parsed = parseDotEnv(`\uFEFF
# comment
HOST=127.0.0.1
export PORT=8787 # trailing comment
QUOTED="line\\nvalue \\"ok\\""
SINGLE='literal # kept'
EMPTY=
EQ=a=b=c
BROKEN LINE
`);
  assert.equal(parsed.HOST, '127.0.0.1');
  assert.equal(parsed.PORT, '8787');
  assert.equal(parsed.QUOTED, 'line\nvalue "ok"');
  assert.equal(parsed.SINGLE, 'literal # kept');
  assert.equal(parsed.EMPTY, '');
  assert.equal(parsed.EQ, 'a=b=c');
  assert.equal(parsed['BROKEN LINE'], undefined);
});

test('loadDotEnv never overrides existing environment variables', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medlit-env-'));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, 'PORT=9999\nLLM_MODEL=from-file\n', 'utf8');
  const env = { PORT: '8787' };
  const result = loadDotEnv(file, env);
  assert.equal(result.loaded, true);
  assert.equal(result.count, 1);
  assert.equal(env.PORT, '8787');
  assert.equal(env.LLM_MODEL, 'from-file');
  assert.deepEqual(loadDotEnv(path.join(dir, 'missing.env'), env), { loaded: false, count: 0 });
});

test('loadConfig resolves defaults, limits and feature flags without leaking secrets', () => {
  const config = loadConfig({
    PORT: '99999',
    DATA_DIR: 'custom-data',
    REQUEST_TIMEOUT_MS: '2000',
    LLM_BASE_URL: 'https://llm.example.com/v1/',
    LLM_API_KEY: 'local-secret-key',
    LLM_MODEL: 'model-x',
  }, { cwd: '/tmp/medlit-cwd' });

  assert.equal(config.version, VERSION);
  assert.equal(config.publicDir, path.join(PROJECT_ROOT, 'public'));
  assert.equal(config.port, 65535);
  assert.equal(config.dataDir, path.resolve('/tmp/medlit-cwd', 'custom-data'));
  assert.equal(config.timeoutMs, 2000);
  assert.equal(config.feedCacheTtlMs, 10 * 60 * 1000);
  assert.equal(config.pubmed.tool, 'medlit-radar');
  assert.equal(config.easyscholar.secretKey, '');
  assert.equal(config.easyscholar.cacheFile, path.join(config.dataDir, 'easyscholar-cache.json'));
  assert.equal(config.llm.baseUrl, 'https://llm.example.com/v1');
  assert.equal(config.llm.enabled, true);

  const defaults = loadConfig({}, { cwd: '/tmp/medlit-default' });
  assert.equal(defaults.host, '127.0.0.1');
  assert.equal(defaults.port, 8787);
  assert.equal(defaults.llm.enabled, false);
  assert.equal(loadConfig({ PORT: 'not-a-number' }).port, 8787);
  assert.equal(loadConfig({ REQUEST_TIMEOUT_MS: '10' }).timeoutMs, 15000);
});
