import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPubmedDate,
  buildDateWindow,
  buildEUtilsUrl,
  extractIdList,
  parseSummaryPayload,
  parseAbstractXml,
  createPubMedClient,
} from '../src/providers/pubmed.js';
import { memoryFetch, jsonResponse, textResponse } from '../scripts/test-helpers.js';

test('date helpers use UTC calendar windows', () => {
  const now = new Date('2026-12-30T10:00:00Z');
  assert.equal(formatPubmedDate(now), '2026/12/30');
  assert.deepEqual(buildDateWindow(7, now), { minDate: '2026/12/24', maxDate: '2026/12/30' });
  assert.deepEqual(buildDateWindow(1, now), { minDate: '2026/12/30', maxDate: '2026/12/30' });
});

test('buildEUtilsUrl appends non-empty parameters', () => {
  const url = new URL(buildEUtilsUrl('https://example.test/eutils/', 'esearch.fcgi', {
    db: 'pubmed',
    term: 'semaglutide',
    email: '',
    api_key: undefined,
    retmax: 10,
  }));
  assert.equal(url.pathname, '/eutils/esearch.fcgi');
  assert.equal(url.searchParams.get('term'), 'semaglutide');
  assert.equal(url.searchParams.get('retmax'), '10');
  assert.equal(url.searchParams.has('email'), false);
  assert.equal(url.searchParams.has('api_key'), false);
});

test('extractIdList validates the esearch payload', () => {
  assert.deepEqual(
    extractIdList({ esearchresult: { idlist: ['123', '456', 'bad', 789] } }),
    ['123', '456', '789'],
  );
  assert.throws(() => extractIdList({}), (err) => err.code === 'PUBMED_BAD_RESPONSE');
});

test('parseSummaryPayload normalizes markup, authors and DOI', () => {
  const payload = {
    result: {
      uids: ['111', '222'],
      '111': {
        title: 'A <i>semaglutide</i> trial &amp; follow-up',
        fulljournalname: 'The Lancet',
        source: 'Lancet',
        pubdate: '2026 Nov 20',
        authors: [{ name: 'Alice Zhang' }, { name: 'Bob Li' }, { name: 'Cara Wu' }, { name: 'Dan Xu' }],
        articleids: [{ idtype: 'pubmed' }, { idtype: 'doi', value: '10.1000/abc' }],
      },
      '222': {
        title: 'Second paper',
        source: 'BMJ',
        epubdate: '2026 Nov 19',
      },
    },
  };
  const papers = parseSummaryPayload(payload);
  assert.equal(papers.length, 2);
  assert.equal(papers[0].pmid, '111');
  assert.equal(papers[0].title, 'A semaglutide trial & follow-up');
  assert.equal(papers[0].authorText, 'Alice Zhang, Bob Li, Cara Wu et al.');
  assert.equal(papers[0].doi, '10.1000/abc');
  assert.equal(papers[0].journal, 'The Lancet');
  assert.equal(papers[1].journal, 'BMJ');
  assert.equal(papers[1].pubDate, '2026 Nov 19');
  assert.throws(() => parseSummaryPayload({}), (err) => err.code === 'PUBMED_BAD_SUMMARY');
});

test('parseAbstractXml extracts labelled and unlabelled abstracts', () => {
  const xml = `<PubmedArticleSet>
    <PubmedArticle><MedlineCitation><PMID>111</PMID></MedlineCitation>
      <Abstract><AbstractText Label="BACKGROUND">Trial <b>background</b> &amp; aim.</AbstractText>
      <AbstractText Label="RESULTS">Weight loss &lt; 5%.</AbstractText></Abstract>
    </PubmedArticle>
    <PubmedArticle><MedlineCitation><PMID>222</PMID></MedlineCitation>
      <Abstract><AbstractText Label="UNLABELLED">Plain abstract.</AbstractText></Abstract>
    </PubmedArticle>
  </PubmedArticleSet>`;
  const map = parseAbstractXml(xml);
  assert.equal(map.get('111'), 'BACKGROUND: Trial background & aim. RESULTS: Weight loss < 5%.');
  assert.equal(map.get('222'), 'Plain abstract.');
});

test('PubMed client searches, merges abstracts and keeps PubMed order', async () => {
  const fetchImpl = memoryFetch((call) => {
    const url = new URL(call.url);
    if (url.pathname.endsWith('/esearch.fcgi')) {
      return jsonResponse({ esearchresult: { idlist: ['111', '222'] } });
    }
    if (url.pathname.endsWith('/esummary.fcgi')) {
      return jsonResponse({
        result: {
          uids: ['222', '111'],
          '111': { title: 'First', fulljournalname: 'Lancet', source: 'Lancet', pubdate: '2026 Nov 20', authors: [{ name: 'A' }] },
          '222': { title: 'Second', fulljournalname: 'BMJ', source: 'BMJ', pubdate: '2026 Nov 19' },
        },
      });
    }
    if (url.pathname.endsWith('/efetch.fcgi')) {
      return textResponse('<PubmedArticleSet><PubmedArticle><PMID>111</PMID><Abstract><AbstractText>Alpha</AbstractText></Abstract></PubmedArticle></PubmedArticleSet>');
    }
    throw new Error(`unexpected ${url}`);
  });

  const client = createPubMedClient({
    baseUrl: 'https://eutils.test/entrez/eutils',
    tool: 'medlit-test',
    email: 'test@example.com',
    apiKey: 'ncbi-key',
    fetchImpl,
    sleep: async () => {},
    retryDelays: [0, 0],
  });

  const papers = await client.search({ query: 'semaglutide', days: 30, limit: 2, now: new Date('2026-12-30T00:00:00Z') });
  assert.deepEqual(papers.map((p) => p.pmid), ['111', '222']);
  assert.equal(papers[0].abstract, 'Alpha');
  assert.equal(papers[1].abstract, '');

  const searchUrl = new URL(fetchImpl.calls[0].url);
  assert.equal(searchUrl.searchParams.get('term'), 'semaglutide');
  assert.equal(searchUrl.searchParams.get('retmax'), '2');
  assert.equal(searchUrl.searchParams.get('mindate'), '2026/12/01');
  assert.equal(searchUrl.searchParams.get('maxdate'), '2026/12/30');
  assert.equal(searchUrl.searchParams.get('tool'), 'medlit-test');
  assert.equal(searchUrl.searchParams.get('email'), 'test@example.com');
  assert.equal(searchUrl.searchParams.get('api_key'), 'ncbi-key');
});

test('PubMed client keeps summaries when abstract fetch fails', async () => {
  const fetchImpl = memoryFetch((call) => {
    const url = new URL(call.url);
    if (url.pathname.endsWith('/esearch.fcgi')) {
      return jsonResponse({ esearchresult: { idlist: ['333'] } });
    }
    if (url.pathname.endsWith('/esummary.fcgi')) {
      return jsonResponse({
        result: {
          uids: ['333'],
          '333': { title: 'Survives', fulljournalname: 'JAMA', source: 'JAMA', pubdate: '2026 Nov 18' },
        },
      });
    }
    return textResponse('server error', 500);
  });

  const client = createPubMedClient({
    baseUrl: 'https://eutils.test/entrez/eutils',
    fetchImpl,
    sleep: async () => {},
    retryDelays: [0, 0],
  });
  const papers = await client.search({ query: 'test', days: 7, limit: 1 });
  assert.equal(papers.length, 1);
  assert.equal(papers[0].title, 'Survives');
  assert.equal(papers[0].abstract, '');
});
