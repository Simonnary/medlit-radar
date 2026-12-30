import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRIAGE_STATES,
  TRIAGE_LABELS,
  escapeHtml,
  formatCasLabel,
  formatIfLabel,
  filterPapers,
  sortPapers,
  buildExportMarkdown,
  buildExportCsv,
} from '../public/lib/filters.js';

const papers = [
  {
    pmid: '1', title: 'Alpha', titleZh: '甲', journal: 'Lancet', pubDate: '2026 Nov 20', authorText: 'A, B',
    url: 'https://pubmed.ncbi.nlm.nih.gov/1/', doi: '10.1/a', abstract: 'Abstract "quoted"',
    rank: { status: 'ok', casZone: 1, casText: '医学1区', casTop: true, impactFactor: 50.2, jcrQuartile: 'Q1' },
  },
  {
    pmid: '2', title: 'Beta', titleZh: '', journal: 'BMJ', pubDate: '2026 Nov 19', authorText: 'C',
    rank: { status: 'ok', casZone: 3, casText: '医学3区', casTop: false, impactFactor: 4.1, jcrQuartile: 'Q2' },
  },
  { pmid: '3', title: 'Gamma', rank: { status: 'not_found' } },
  { pmid: '4', title: 'Delta', rank: { status: 'pending' } },
  { pmid: '5', title: 'Epsilon', rank: { status: 'error', code: 'RANK_HTTP_ERROR' } },
];

test('escapeHtml and labels cover all rank / triage states', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.deepEqual(TRIAGE_STATES, ['favorite', 'readlater', 'read', 'ignored']);
  assert.equal(TRIAGE_LABELS.favorite, '收藏');

  assert.equal(formatCasLabel({ status: 'pending' }), '分区查询中…');
  assert.equal(formatCasLabel({ status: 'unconfigured' }), 'EasyScholar 未配置');
  assert.equal(formatCasLabel({ status: 'error' }), '分区暂不可用');
  assert.equal(formatCasLabel({ status: 'not_found' }), '中科院未收录');
  assert.equal(formatCasLabel({ status: 'ok', casZone: 1, casText: '医学1区', casTop: true }), '中科院 医学1区 · Top');
  assert.equal(formatCasLabel({ status: 'ok', casZone: 2, casText: '' }), '中科院 2区');

  assert.equal(formatIfLabel({ status: 'pending' }), 'IF 查询中…');
  assert.equal(formatIfLabel({ status: 'unconfigured' }), 'IF 未配置');
  assert.equal(formatIfLabel({ status: 'error' }), 'IF 暂不可用');
  assert.equal(formatIfLabel({ status: 'not_found' }), 'IF 暂无');
  assert.equal(formatIfLabel({ status: 'ok', impactFactor: 5.4 }), 'IF 5.4');
  assert.equal(formatIfLabel({ status: 'ok', impactFactor: null }), 'IF 暂无');
});

test('filterPapers handles CAS, impact factor and triage combinations', () => {
  const triageMap = { '2': 'favorite', '1': 'read' };

  assert.deepEqual(filterPapers(papers, { cas: '1' }).map((p) => p.pmid), ['1']);
  assert.deepEqual(filterPapers(papers, { cas: 'none' }).map((p) => p.pmid), ['3']);
  assert.deepEqual(filterPapers(papers, { ifMin: '10' }).map((p) => p.pmid), ['1']);
  assert.deepEqual(filterPapers(papers, { ifMin: '4' }).map((p) => p.pmid), ['1', '2']);
  assert.deepEqual(filterPapers(papers, { triage: 'favorite', triageMap }).map((p) => p.pmid), ['2']);
  assert.deepEqual(filterPapers(papers, { cas: '3', ifMin: '5' }).map((p) => p.pmid), []);
  assert.equal(filterPapers(papers, {}).length, 5);
  assert.deepEqual(filterPapers(papers, { ifMin: 'not-a-number' }).length, 5);
});

test('sortPapers keeps stable ordering and sorts by IF / CAS', () => {
  assert.deepEqual(sortPapers(papers, 'date').map((p) => p.pmid), ['1', '2', '3', '4', '5']);
  assert.deepEqual(sortPapers(papers, 'if-desc').map((p) => p.pmid), ['1', '2', '3', '4', '5']);
  assert.deepEqual(sortPapers(papers, 'cas-asc').map((p) => p.pmid), ['1', '2', '3', '4', '5']);

  const shuffled = [papers[3], papers[2], papers[1], papers[0]];
  assert.deepEqual(sortPapers(shuffled, 'if-desc').map((p) => p.pmid), ['1', '2', '4', '3']);
  assert.deepEqual(sortPapers(shuffled, 'cas-asc').map((p) => p.pmid), ['1', '2', '4', '3']);
});

test('buildExportMarkdown includes bibliographic fields and metrics', () => {
  const md = buildExportMarkdown(papers.slice(0, 2), {
    query: 'semaglutide',
    days: 30,
    exportedAt: '2026/12/30 10:00:00',
  });
  assert.match(md, /^# MedLit Radar 文献速递/);
  assert.match(md, /检索词：semaglutide · 时间范围：近 30 天 · 导出时间：2026\/12\/30 10:00:00/);
  assert.match(md, /## 1\. Alpha/);
  assert.match(md, /\*\*中文标题\*\*：甲/);
  assert.match(md, /中科院 医学1区 · Top \/ IF 50\.2 \/ JCR Q1/);
  assert.match(md, /\[1\]\(https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/1\/\)/);
  assert.match(md, /Abstract "quoted"/);

  const empty = buildExportMarkdown([], {});
  assert.match(empty, /暂无符合条件的文献/);
});

test('buildExportCsv produces BOM-prefixed CSV with escaping and triage labels', () => {
  const csv = buildExportCsv(papers.slice(0, 2), { triageMap: { '1': 'favorite' } });
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^pmid,title,title_zh,journal,pub_date,authors,doi,cas,impact_factor,jcr,triage,url/);
  assert.match(lines[1], /^1,Alpha,甲,Lancet,2026 Nov 20,"A, B",10\.1\/a,中科院 医学1区 · Top,50\.2,Q1,收藏,/);
  assert.match(lines[2], /^2,Beta,,BMJ,2026 Nov 19,C,,中科院 医学3区,4\.1,Q2,,/);
});
