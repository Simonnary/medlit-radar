import { fetchJson, fetchText, withRetry, HttpError } from '../lib/http.js';
import { cleanMarkup, cleanSingleLine, splitAuthors } from '../lib/text.js';

const DAY_MS = 24 * 3600 * 1000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * PubMed E-utilities expect YYYY/MM/DD.
 */
export function formatPubmedDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getUTCFullYear()}/${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())}`;
}

/**
 * Inclusive publication-date window for the last `days` days (UTC calendar).
 */
export function buildDateWindow(days, now = new Date()) {
  const end = now instanceof Date ? now : new Date(now);
  const start = new Date(end.getTime() - (Math.max(1, days) - 1) * DAY_MS);
  return {
    minDate: formatPubmedDate(start),
    maxDate: formatPubmedDate(end),
  };
}

export function buildEUtilsUrl(baseUrl, endpoint, params) {
  const url = new URL(`${String(baseUrl).replace(/\/+$/, '')}/${endpoint}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

export function extractIdList(payload) {
  const result = payload && payload.esearchresult;
  if (!result || !Array.isArray(result.idlist)) {
    throw new HttpError('PubMed 返回了无法识别的检索结果', {
      code: 'PUBMED_BAD_RESPONSE',
      retryable: false,
    });
  }
  return result.idlist.map((id) => String(id)).filter((id) => /^\d+$/.test(id));
}

/**
 * Convert an ESummary payload into compact, UI-ready paper objects.
 */
export function parseSummaryPayload(payload) {
  if (!payload || !payload.result || typeof payload.result !== 'object') {
    throw new HttpError('PubMed 返回了无法识别的文献摘要', {
      code: 'PUBMED_BAD_SUMMARY',
      retryable: false,
    });
  }

  const result = payload.result;
  const order = Array.isArray(result.uids) && result.uids.length
    ? result.uids.map(String)
    : Object.keys(result).filter((key) => /^\d+$/.test(key));

  const papers = [];
  for (const pmid of order) {
    const doc = result[pmid];
    if (!doc || typeof doc !== 'object') continue;

    const authors = Array.isArray(doc.authors)
      ? doc.authors.map((a) => cleanSingleLine(a && a.name)).filter(Boolean)
      : [];
    const authorInfo = splitAuthors(authors, 3);
    const doiEntry = Array.isArray(doc.articleids)
      ? doc.articleids.find((item) => item && String(item.idtype || '').toLowerCase() === 'doi')
      : null;

    papers.push({
      pmid,
      title: cleanSingleLine(doc.title) || '(无标题)',
      journal: cleanSingleLine(doc.fulljournalname || doc.source || ''),
      journalAbbr: cleanSingleLine(doc.source || ''),
      pubDate: cleanSingleLine(doc.pubdate || doc.epubdate || ''),
      authors,
      authorText: authorInfo.text,
      doi: doiEntry ? cleanSingleLine(doiEntry.value) : '',
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      abstract: '',
    });
  }
  return papers;
}

/**
 * Extract plain-text abstracts from PubMed efetch XML.
 * Returns a Map<pmid, abstract>.
 */
export function parseAbstractXml(xml) {
  const map = new Map();
  const input = String(xml || '');
  const articles = input.split(/<PubmedArticle\b/i).slice(1);

  for (const article of articles) {
    const pmidMatch = article.match(/<PMID\b[^>]*>(\d+)<\/PMID>/i);
    if (!pmidMatch) continue;
    const pmid = pmidMatch[1];

    const parts = [];
    const regex = /<AbstractText\b([^>]*)>([\s\S]*?)<\/AbstractText>/gi;
    let match;
    while ((match = regex.exec(article)) !== null) {
      const attrs = match[1] || '';
      const labelMatch = attrs.match(/\bLabel\s*=\s*"([^"]+)"/i);
      const label = labelMatch ? cleanSingleLine(labelMatch[1]) : '';
      const text = cleanMarkup(match[2]);
      if (!text) continue;
      parts.push(label && label.toUpperCase() !== 'UNLABELLED' ? `${label}: ${text}` : text);
    }

    if (parts.length) map.set(pmid, parts.join(' '));
  }

  return map;
}

/**
 * Create a PubMed E-utilities client.
 */
export function createPubMedClient(options = {}) {
  const baseUrl = String(options.baseUrl || 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils').replace(/\/+$/, '');
  const tool = options.tool || 'medlit-radar';
  const email = options.email || '';
  const apiKey = options.apiKey || '';
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const sleep = options.sleep;
  const retryDelays = Array.isArray(options.retryDelays) ? options.retryDelays : [300, 900];
  const now = typeof options.now === 'function' ? options.now : () => new Date();

  function commonParams() {
    return {
      tool,
      email,
      api_key: apiKey,
    };
  }

  function getJson(url) {
    return withRetry(
      () => fetchJson(fetchImpl, url, { method: 'GET', headers: { Accept: 'application/json' } }, timeoutMs),
      { delays: retryDelays, sleep, retries: 2 },
    ).then((result) => result.data);
  }

  function getText(url) {
    return withRetry(
      () => fetchText(fetchImpl, url, { method: 'GET', headers: { Accept: 'application/xml, text/xml' } }, timeoutMs),
      { delays: retryDelays, sleep, retries: 2 },
    ).then((result) => result.text);
  }

  async function searchIds({ query, days = 30, limit = 10, now: nowOverride }) {
    const { minDate, maxDate } = buildDateWindow(days, nowOverride || now());
    const url = buildEUtilsUrl(baseUrl, 'esearch.fcgi', {
      db: 'pubmed',
      term: query,
      retmode: 'json',
      retmax: limit,
      sort: 'pub date',
      datetype: 'pdat',
      mindate: minDate,
      maxdate: maxDate,
      ...commonParams(),
    });
    const payload = await getJson(url);
    return extractIdList(payload);
  }

  async function fetchSummaries(ids) {
    if (!ids.length) return [];
    const url = buildEUtilsUrl(baseUrl, 'esummary.fcgi', {
      db: 'pubmed',
      id: ids.join(','),
      retmode: 'json',
      ...commonParams(),
    });
    const payload = await getJson(url);
    return parseSummaryPayload(payload);
  }

  async function fetchAbstracts(ids) {
    if (!ids.length) return new Map();
    const url = buildEUtilsUrl(baseUrl, 'efetch.fcgi', {
      db: 'pubmed',
      id: ids.join(','),
      retmode: 'xml',
      rettype: 'abstract',
      ...commonParams(),
    });
    const xml = await getText(url);
    return parseAbstractXml(xml);
  }

  /**
   * Search PubMed and return normalized papers in PubMed's relevance/date order.
   * Abstract retrieval is best-effort: a failure never discards summaries.
   */
  async function search({ query, days = 30, limit = 10, now: nowOverride }) {
    const ids = await searchIds({ query, days, limit, now: nowOverride });
    if (!ids.length) return [];

    const [summaries, abstractsResult] = await Promise.all([
      fetchSummaries(ids),
      fetchAbstracts(ids).catch(() => new Map()),
    ]);

    const byPmid = new Map();
    for (const paper of summaries) byPmid.set(paper.pmid, paper);

    const ordered = [];
    for (const id of ids) {
      const paper = byPmid.get(id);
      if (!paper) continue;
      if (abstractsResult && abstractsResult.has(id)) paper.abstract = abstractsResult.get(id);
      ordered.push(paper);
    }
    return ordered;
  }

  return {
    search,
    searchIds,
    fetchSummaries,
    fetchAbstracts,
    baseUrl,
  };
}
