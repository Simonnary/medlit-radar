import { fetchText, HttpError, defaultSleep } from '../lib/http.js';
import { cleanSingleLine, truncateText } from '../lib/text.js';

function stripCodeFence(text) {
  return String(text || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/^```(?:json|JSON)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

/**
 * Tolerant JSON extraction for model output: accepts fenced JSON, prose around
 * a JSON object/array, or a plain object/array.
 */
export function extractJson(content) {
  const text = stripCodeFence(content);
  if (!text) throw new Error('模型返回内容为空');

  try {
    return JSON.parse(text);
  } catch {
    // Try the outermost object, then the outermost array.
    const objectStart = text.indexOf('{');
    const objectEnd = text.lastIndexOf('}');
    if (objectStart >= 0 && objectEnd > objectStart) {
      try {
        return JSON.parse(text.slice(objectStart, objectEnd + 1));
      } catch {
        // continue below
      }
    }
    const arrayStart = text.indexOf('[');
    const arrayEnd = text.lastIndexOf(']');
    if (arrayStart >= 0 && arrayEnd > arrayStart) {
      try {
        return JSON.parse(text.slice(arrayStart, arrayEnd + 1));
      } catch {
        // continue below
      }
    }
  }

  throw new Error('模型返回内容不是有效 JSON');
}

function cleanTranslation(value) {
  return String(value === undefined || value === null ? '' : value)
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/^(?:中文翻译|中文标题|标题翻译|译文)\s*[:：]\s*/, '')
    .trim();
}

/**
 * Parse batch title translation output into a plain { pmid: zhTitle } map.
 * Only PMIDs requested by the caller are kept.
 */
export function parseTranslationResponse(content, expectedPmids) {
  const expected = new Set((Array.isArray(expectedPmids) ? expectedPmids : []).map(String));
  if (!expected.size) return {};

  let parsed;
  try {
    parsed = extractJson(content);
  } catch (err) {
    // Last-resort fallback: "12345678: 中文标题" lines.
    const out = {};
    for (const line of String(content || '').split(/\r?\n/)) {
      const match = line.match(/(\d{5,})\s*[:：\-]\s*(.+)$/);
      if (match && expected.has(match[1])) {
        const zh = cleanTranslation(match[2]);
        if (zh) out[match[1]] = zh;
      }
    }
    if (Object.keys(out).length) return out;
    throw err;
  }

  const rows = [];
  if (Array.isArray(parsed)) {
    rows.push(...parsed);
  } else if (parsed && Array.isArray(parsed.translations)) {
    rows.push(...parsed.translations);
  } else if (parsed && Array.isArray(parsed.results)) {
    rows.push(...parsed.results);
  } else if (parsed && Array.isArray(parsed.items)) {
    rows.push(...parsed.items);
  } else if (parsed && typeof parsed === 'object') {
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') rows.push({ pmid: key, zh: value });
      else if (value && typeof value === 'object') rows.push({ pmid: key, ...value });
    }
  }

  const out = {};
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const pmidRaw = row.pmid !== undefined ? row.pmid
      : row.PMID !== undefined ? row.PMID
        : row.id !== undefined ? row.id
          : row.pmid_str;
    const pmid = String(pmidRaw === undefined || pmidRaw === null ? '' : pmidRaw).trim();
    if (!expected.has(pmid)) continue;

    const zhRaw = row.zh !== undefined ? row.zh
      : row.translation !== undefined ? row.translation
        : row.titleZh !== undefined ? row.titleZh
          : row.title_zh !== undefined ? row.title_zh
            : row.zhTitle;
    const zh = cleanTranslation(zhRaw);
    if (zh) out[pmid] = zh;
  }
  return out;
}

export function buildTranslationMessages(papers) {
  const items = (Array.isArray(papers) ? papers : [])
    .map((paper) => ({
      pmid: String(paper.pmid || ''),
      title: cleanSingleLine(paper.title || ''),
    }))
    .filter((item) => item.pmid && item.title);

  return [
    {
      role: 'system',
      content: [
        '你是一名严谨的医学文献编辑，负责把 PubMed 英文论文标题翻译成简体中文。',
        '要求：',
        '1. 只翻译标题，不补充原文没有的信息，不推测研究结论；',
        '2. 疾病名、药物名、基因名、缩写等专业术语要准确，必要时使用中文通用译名并在括号内保留英文缩写；',
        '3. 译文自然、简洁，适合作为文献列表的中文标题；',
        '4. 只输出 JSON，不要 Markdown 代码块或解释。格式：',
        '{"translations":[{"pmid":"PMID","zh":"中文标题"}]}',
        '必须覆盖输入的每一个 PMID。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: JSON.stringify(items, null, 2),
    },
  ];
}

export function buildInsightMessages(paper) {
  const title = cleanSingleLine(paper.title || '');
  const abstract = truncateText(cleanSingleLine(paper.abstract || ''), 2600);
  const meta = [
    `标题：${title}`,
    paper.journal ? `期刊：${cleanSingleLine(paper.journal)}` : '',
    paper.pubDate ? `发表日期：${cleanSingleLine(paper.pubDate)}` : '',
    abstract ? `摘要：${abstract}` : '摘要：未获取到摘要，请仅基于标题做非常保守的提示。',
  ].filter(Boolean).join('\n');

  return [
    {
      role: 'system',
      content: [
        '你是医学文献速读助手。请用简体中文给出 2–3 条简洁要点，帮助医学生快速判断这篇文献是否值得读。',
        '要求：',
        '1. 只依据提供的标题与摘要，不补造数据、样本量、疗效或结论；',
        '2. 如果摘要缺失，只说明标题提示的主题，并明确“摘要未提供，结论需查阅原文”；',
        '3. 每条要点一句话，总字数控制在 180 字以内；',
        '4. 不使用 Markdown 标题，直接输出纯文本要点，每条以“• ”开头；',
        '5. 这是文献速读，不构成诊疗建议。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: meta,
    },
  ];
}

function normalizeChatEndpoint(baseUrl) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

function extractMessageText(payload) {
  const message = payload
    && Array.isArray(payload.choices)
    && payload.choices[0]
    && payload.choices[0].message;
  const content = message && message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : (part && part.text) || ''))
      .join('');
  }
  return '';
}

/**
 * OpenAI-compatible translator / insight generator (optional feature).
 */
export function createTranslator(options = {}) {
  const baseUrl = String(options.baseUrl || '').trim().replace(/\/+$/, '');
  const apiKey = String(options.apiKey || '').trim();
  const model = String(options.model || '').trim();
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 45000;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const sleep = typeof options.sleep === 'function' ? options.sleep : defaultSleep;
  const retryDelays = Array.isArray(options.retryDelays) ? options.retryDelays : [800, 1800];
  const endpoint = normalizeChatEndpoint(baseUrl);

  function isConfigured() {
    return !!(endpoint && apiKey && model);
  }

  async function requestOnce(messages, chatOptions) {
    let responseText;
    try {
      const res = await fetchText(
        fetchImpl,
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages,
            temperature: chatOptions.temperature === undefined ? 0.2 : chatOptions.temperature,
            max_tokens: chatOptions.maxTokens || 1200,
          }),
        },
        timeoutMs,
      );
      responseText = res.text;
    } catch (err) {
      if (err instanceof HttpError && err.status) {
        const e = new Error(
          err.status === 401 || err.status === 403
            ? '翻译模型鉴权失败，请检查 LLM_API_KEY'
            : err.status === 429
              ? '翻译模型请求过于频繁，请稍后重试'
              : `翻译模型请求失败（HTTP ${err.status}）`,
        );
        e.code = err.status === 429 ? 'LLM_RATE_LIMITED' : 'LLM_HTTP_ERROR';
        e.retryable = err.retryable && (err.status === 429 || err.status >= 500);
        throw e;
      }
      const timeout = err instanceof HttpError && err.code === 'TIMEOUT';
      const e = new Error(timeout ? '翻译模型响应超时，请稍后重试' : '翻译模型网络请求失败，请稍后重试');
      e.code = timeout ? 'LLM_TIMEOUT' : 'LLM_NETWORK_ERROR';
      e.retryable = true;
      throw e;
    }

    let payload;
    try {
      payload = JSON.parse(responseText);
    } catch {
      const err = new Error('翻译模型返回了无法解析的内容');
      err.code = 'LLM_BAD_RESPONSE';
      throw err;
    }

    const text = extractMessageText(payload);
    if (!text || !text.trim()) {
      const err = new Error('翻译模型返回了空内容');
      err.code = 'LLM_EMPTY_RESPONSE';
      throw err;
    }
    return text;
  }

  async function chat(messages, chatOptions = {}) {
    if (!isConfigured()) {
      const err = new Error('未配置翻译模型（LLM_BASE_URL / LLM_API_KEY / LLM_MODEL）');
      err.code = 'LLM_NOT_CONFIGURED';
      throw err;
    }

    let lastError;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        return await requestOnce(messages, chatOptions);
      } catch (err) {
        lastError = err;
        if (!err || !err.retryable || attempt >= retryDelays.length) throw err;
        const delay = retryDelays[attempt];
        if (delay > 0) await sleep(delay);
      }
    }
    throw lastError;
  }

  async function translateTitles(papers) {
    const valid = (Array.isArray(papers) ? papers : [])
      .filter((paper) => paper && paper.pmid && cleanSingleLine(paper.title));
    if (!valid.length) return {};

    const content = await chat(buildTranslationMessages(valid), { maxTokens: 1600, temperature: 0.2 });
    const parsed = parseTranslationResponse(content, valid.map((p) => p.pmid));
    if (!Object.keys(parsed).length) {
      const err = new Error('翻译模型没有返回可用的中文标题');
      err.code = 'LLM_EMPTY_TRANSLATION';
      throw err;
    }
    return parsed;
  }

  async function insight(paper) {
    const content = await chat(buildInsightMessages(paper), { maxTokens: 600, temperature: 0.25 });
    return truncateText(content.trim(), 900);
  }

  return {
    isConfigured,
    translateTitles,
    insight,
    endpoint,
  };
}
