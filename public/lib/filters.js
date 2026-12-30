/**
 * Pure presentation / triage / export helpers shared by the browser app and
 * Node tests. No DOM APIs are used here.
 */

export const TRIAGE_STATES = ['favorite', 'readlater', 'read', 'ignored'];

export const TRIAGE_LABELS = {
  favorite: '收藏',
  readlater: '待读',
  read: '已读',
  ignored: '忽略',
};

export function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

export function formatImpactFactor(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  return Number.isInteger(value) ? String(value) : String(value);
}

export function formatCasLabel(rank) {
  const r = rank || {};
  if (r.status === 'pending' || !r.status) return '分区查询中…';
  if (r.status === 'unconfigured') return 'EasyScholar 未配置';
  if (r.status === 'error') return '分区暂不可用';
  if (r.status === 'not_found' || !Number(r.casZone)) return '中科院未收录';
  let text = String(r.casText || `${r.casZone}区`).trim();
  if (text && !text.includes('中科院')) text = `中科院 ${text}`;
  if (r.casTop) text += ' · Top';
  return text;
}

export function formatIfLabel(rank) {
  const r = rank || {};
  if (r.status === 'pending' || !r.status) return 'IF 查询中…';
  if (r.status === 'unconfigured') return 'IF 未配置';
  if (r.status === 'error') return 'IF 暂不可用';
  if (r.status === 'not_found') return 'IF 暂无';
  const text = formatImpactFactor(r.impactFactor);
  return text ? `IF ${text}` : 'IF 暂无';
}

/**
 * Filter papers by CAS zone, minimum impact factor and triage state.
 * Pending / errored metrics never accidentally pass an active metric filter.
 */
export function filterPapers(papers, filters = {}) {
  const list = Array.isArray(papers) ? papers : [];
  const cas = String(filters.cas === undefined ? 'all' : filters.cas);
  const ifMinRaw = String(filters.ifMin === undefined ? 'all' : filters.ifMin);
  const ifMin = ifMinRaw === 'all' ? null : Number(ifMinRaw);
  const triage = String(filters.triage === undefined ? 'all' : filters.triage);
  const triageMap = filters.triageMap || {};

  return list.filter((paper) => {
    const rank = paper && paper.rank ? paper.rank : { status: 'pending' };

    if (cas !== 'all') {
      const resolved = rank.status === 'ok' || rank.status === 'not_found';
      if (!resolved) return false;
      if (cas === 'none') {
        if (rank.status !== 'not_found') return false;
      } else if (rank.status !== 'ok' || Number(rank.casZone) !== Number(cas)) {
        return false;
      }
    }

    if (ifMinRaw !== 'all') {
      if (!Number.isFinite(ifMin)) return true;
      if (rank.status !== 'ok' || typeof rank.impactFactor !== 'number') return false;
      if (rank.impactFactor < ifMin) return false;
    }

    if (triage !== 'all') {
      const state = triageMap[String(paper.pmid)] || '';
      if (state !== triage) return false;
    }

    return true;
  });
}

/**
 * Sort a copy of the list. The default 'date' preserves PubMed's order.
 */
export function sortPapers(papers, sort = 'date') {
  const list = Array.isArray(papers) ? papers.slice() : [];
  const indexed = list.map((paper, index) => ({ paper, index }));

  if (sort === 'if-desc') {
    indexed.sort((a, b) => {
      const av = a.paper.rank && a.paper.rank.status === 'ok' && typeof a.paper.rank.impactFactor === 'number'
        ? a.paper.rank.impactFactor : -Infinity;
      const bv = b.paper.rank && b.paper.rank.status === 'ok' && typeof b.paper.rank.impactFactor === 'number'
        ? b.paper.rank.impactFactor : -Infinity;
      if (bv !== av) return bv - av;
      return a.index - b.index;
    });
  } else if (sort === 'cas-asc') {
    indexed.sort((a, b) => {
      const az = a.paper.rank && a.paper.rank.status === 'ok' && a.paper.rank.casZone
        ? Number(a.paper.rank.casZone) : 99;
      const bz = b.paper.rank && b.paper.rank.status === 'ok' && b.paper.rank.casZone
        ? Number(b.paper.rank.casZone) : 99;
      if (az !== bz) return az - bz;
      const av = a.paper.rank && typeof a.paper.rank.impactFactor === 'number' ? a.paper.rank.impactFactor : -Infinity;
      const bv = b.paper.rank && typeof b.paper.rank.impactFactor === 'number' ? b.paper.rank.impactFactor : -Infinity;
      if (bv !== av) return bv - av;
      return a.index - b.index;
    });
  }

  return indexed.map((entry) => entry.paper);
}

function oneLine(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildExportMarkdown(papers, options = {}) {
  const list = Array.isArray(papers) ? papers : [];
  const lines = [];
  lines.push('# MedLit Radar 文献速递');
  lines.push('');
  const headerBits = [];
  if (options.query) headerBits.push(`检索词：${oneLine(options.query)}`);
  if (options.days) headerBits.push(`时间范围：近 ${options.days} 天`);
  if (options.exportedAt) headerBits.push(`导出时间：${oneLine(options.exportedAt)}`);
  if (headerBits.length) {
    lines.push(`> ${headerBits.join(' · ')}`);
    lines.push('');
  }

  if (!list.length) {
    lines.push('暂无符合条件的文献。');
    return `${lines.join('\n')}\n`;
  }

  list.forEach((paper, index) => {
    const rank = paper.rank || {};
    const metricBits = [
      formatCasLabel(rank),
      formatIfLabel(rank),
      rank.jcrQuartile ? `JCR ${rank.jcrQuartile}` : '',
    ].filter(Boolean);
    lines.push(`## ${index + 1}. ${oneLine(paper.title) || '(无标题)'}`);
    lines.push('');
    if (paper.titleZh) lines.push(`- **中文标题**：${oneLine(paper.titleZh)}`);
    lines.push(`- **期刊**：${oneLine(paper.journal) || '未知'}${metricBits.length ? `（${metricBits.join(' / ')}）` : ''}`);
    if (paper.pubDate) lines.push(`- **发表日期**：${oneLine(paper.pubDate)}`);
    if (paper.authorText) lines.push(`- **作者**：${oneLine(paper.authorText)}`);
    lines.push(`- **PMID**：[${paper.pmid}](${paper.url || `https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/`})${paper.doi ? ` · DOI: ${oneLine(paper.doi)}` : ''}`);
    if (paper.abstract) lines.push(`- **摘要**：${oneLine(paper.abstract)}`);
    lines.push('');
  });

  return `${lines.join('\n').trimEnd()}\n`;
}

function csvCell(value) {
  const text = oneLine(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildExportCsv(papers, options = {}) {
  const list = Array.isArray(papers) ? papers : [];
  const triageMap = options.triageMap || {};
  const headers = [
    'pmid',
    'title',
    'title_zh',
    'journal',
    'pub_date',
    'authors',
    'doi',
    'cas',
    'impact_factor',
    'jcr',
    'triage',
    'url',
  ];
  const rows = list.map((paper) => {
    const rank = paper.rank || {};
    return [
      paper.pmid,
      paper.title,
      paper.titleZh,
      paper.journal,
      paper.pubDate,
      paper.authorText,
      paper.doi,
      formatCasLabel(rank),
      rank.status === 'ok' && typeof rank.impactFactor === 'number' ? rank.impactFactor : '',
      rank.status === 'ok' ? rank.jcrQuartile || '' : '',
      TRIAGE_LABELS[triageMap[String(paper.pmid)]] || '',
      paper.url || `https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/`,
    ].map(csvCell).join(',');
  });
  return `\uFEFF${[headers.join(','), ...rows].join('\r\n')}\r\n`;
}
