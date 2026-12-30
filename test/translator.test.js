import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJson,
  parseTranslationResponse,
  buildTranslationMessages,
  createTranslator,
} from '../src/providers/translator.js';
import { memoryFetch, jsonResponse, textResponse } from '../scripts/test-helpers.js';

test('extractJson accepts plain, fenced and prose-wrapped JSON', () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(extractJson('prefix [1,2] suffix'), [1, 2]);
  assert.throws(() => extractJson('not json'), /不是有效 JSON/);
});

test('parseTranslationResponse handles arrays, maps and line fallback', () => {
  const expected = ['111', '222'];
  assert.deepEqual(
    parseTranslationResponse('{"translations":[{"pmid":"111","zh":"中文一"},{"pmid":"222","title_zh":"译文：中文二"}]}', expected),
    { '111': '中文一', '222': '中文二' },
  );
  assert.deepEqual(
    parseTranslationResponse('{"111":"映射一","333":"应忽略"}', expected),
    { '111': '映射一' },
  );
  assert.deepEqual(
    parseTranslationResponse('11111: 行格式一\n22222 - 行格式二', ['11111', '22222']),
    { '11111': '行格式一', '22222': '行格式二' },
  );
  assert.deepEqual(parseTranslationResponse('[]', expected), {});
});

test('buildTranslationMessages includes requested PMIDs and titles', () => {
  const messages = buildTranslationMessages([
    { pmid: '111', title: 'Study <i>one</i>' },
    { pmid: '', title: 'skip' },
  ]);
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /translations/);
  const payload = JSON.parse(messages[1].content);
  assert.deepEqual(payload, [{ pmid: '111', title: 'Study one' }]);
});

test('translator is unconfigured without credentials', async () => {
  const translator = createTranslator({});
  assert.equal(translator.isConfigured(), false);
  await assert.rejects(
    translator.translateTitles([{ pmid: '111', title: 'x' }]),
    (err) => err.code === 'LLM_NOT_CONFIGURED',
  );
});

test('translator calls OpenAI-compatible endpoint for titles and insight', async () => {
  let mode = 'translate';
  const fetchImpl = memoryFetch((call) => {
    const body = JSON.parse(call.options.body);
    assert.equal(call.url, 'https://llm.test/v1/chat/completions');
    assert.equal(call.options.headers.Authorization, 'Bearer llm-secret');
    assert.equal(body.model, 'model-x');
    if (mode === 'translate') {
      return jsonResponse({
        choices: [{ message: { content: '```json\n{"translations":[{"pmid":"111","zh":"司美格鲁肽研究"}]}\n```' } }],
      });
    }
    return jsonResponse({ choices: [{ message: { content: '• 要点一\n• 要点二' } }] });
  });

  const translator = createTranslator({
    baseUrl: 'https://llm.test/v1',
    apiKey: 'llm-secret',
    model: 'model-x',
    fetchImpl,
  });
  assert.equal(translator.isConfigured(), true);
  assert.equal(translator.endpoint, 'https://llm.test/v1/chat/completions');

  const titles = await translator.translateTitles([{ pmid: '111', title: 'Semaglutide study' }]);
  assert.deepEqual(titles, { '111': '司美格鲁肽研究' });

  mode = 'insight';
  const insight = await translator.insight({ title: 'Trial', abstract: 'Abstract text', journal: 'Lancet' });
  assert.equal(insight, '• 要点一\n• 要点二');
  const insightBody = JSON.parse(fetchImpl.calls[1].options.body);
  assert.match(insightBody.messages[0].content, /2–3 条/);
});

test('translator retries transient network/timeout errors once then fails cleanly', async () => {
  const sleeps = [];
  let calls = 0;
  const fetchImpl = memoryFetch(() => {
    calls++;
    if (calls === 1) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    return jsonResponse({ choices: [{ message: { content: '• 重试成功' } }] });
  });
  const translator = createTranslator({
    baseUrl: 'https://llm.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl,
    retryDelays: [5, 9],
    sleep: async (ms) => { sleeps.push(ms); },
  });
  assert.equal(await translator.insight({ title: 'x' }), '• 重试成功');
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [5]);

  const alwaysTimeout = memoryFetch(() => {
    const err = new Error('aborted');
    err.name = 'AbortError';
    throw err;
  });
  const failing = createTranslator({
    baseUrl: 'https://llm.test/v1',
    apiKey: 'k',
    model: 'm',
    fetchImpl: alwaysTimeout,
    retryDelays: [0, 0],
    sleep: async () => {},
  });
  await assert.rejects(failing.insight({ title: 'x' }), (err) => err.code === 'LLM_TIMEOUT' && /超时/.test(err.message));
  assert.equal(alwaysTimeout.calls.length, 3);
});

test('translator maps auth errors to friendly message without retrying', async () => {
  const fetchImpl = memoryFetch(() => textResponse('unauthorized', 401));
  const translator = createTranslator({
    baseUrl: 'https://llm.test/v1',
    apiKey: 'bad',
    model: 'model-x',
    fetchImpl,
  });
  await assert.rejects(
    translator.insight({ title: 'x' }),
    (err) => err.code === 'LLM_HTTP_ERROR' && /鉴权失败/.test(err.message),
  );
});
