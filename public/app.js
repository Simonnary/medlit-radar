import {
  TRIAGE_STATES,
  TRIAGE_LABELS,
  escapeHtml,
  filterPapers,
  sortPapers,
  formatCasLabel,
  formatIfLabel,
  buildExportMarkdown,
  buildExportCsv,
} from './lib/filters.js';

const STORAGE_STATE_KEY = 'medlit-radar:state:v1';
const STORAGE_TRIAGE_KEY = 'medlit-radar:triage:v1';
const VALID_DAYS = [7, 30, 90, 365];
const VALID_LIMITS = [10, 15, 20];
const VALID_CAS = ['all', '1', '2', '3', '4', 'none'];
const VALID_IF = ['all', '5', '10', '20'];
const VALID_TRIAGE = ['all', 'favorite', 'readlater', 'read', 'ignored'];
const VALID_SORTS = ['date', 'if-desc', 'cas-asc'];
const DEFAULT_STATE = {
  query: 'semaglutide',
  days: 30,
  limit: 10,
  cas: 'all',
  ifMin: 'all',
  triage: 'all',
  sort: 'date',
};

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_STATE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATE };
    return {
      query: typeof raw.query === 'string' && raw.query.trim() ? raw.query.trim().slice(0, 160) : DEFAULT_STATE.query,
      days: VALID_DAYS.includes(Number(raw.days)) ? Number(raw.days) : DEFAULT_STATE.days,
      limit: VALID_LIMITS.includes(Number(raw.limit)) ? Number(raw.limit) : DEFAULT_STATE.limit,
      cas: VALID_CAS.includes(String(raw.cas)) ? String(raw.cas) : 'all',
      ifMin: VALID_IF.includes(String(raw.ifMin)) ? String(raw.ifMin) : 'all',
      triage: VALID_TRIAGE.includes(String(raw.triage)) ? String(raw.triage) : 'all',
      sort: VALID_SORTS.includes(String(raw.sort)) ? String(raw.sort) : 'date',
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function loadTriageMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_TRIAGE_KEY) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const clean = {};
    for (const [pmid, state] of Object.entries(raw)) {
      if (/^\d{1,12}$/.test(pmid) && TRIAGE_STATES.includes(state)) clean[pmid] = state;
    }
    return clean;
  } catch {
    return {};
  }
}

const state = {
  ...loadState(),
  items: [],
  meta: null,
  loading: false,
  enriching: false,
  error: '',
  warnings: [],
  insights: {},
  expanded: new Set(),
  triageMap: loadTriageMap(),
  searchSeq: 0,
};

const health = {
  loaded: false,
  ok: false,
  features: { translation: false, easyscholar: false },
};

const els = {
  searchForm: document.getElementById('searchForm'),
  queryInput: document.getElementById('queryInput'),
  searchBtn: document.getElementById('searchBtn'),
  refreshBtn: document.getElementById('refreshBtn'),
  daysGroup: document.getElementById('daysGroup'),
  limitSelect: document.getElementById('limitSelect'),
  casGroup: document.getElementById('casGroup'),
  ifGroup: document.getElementById('ifGroup'),
  triageGroup: document.getElementById('triageGroup'),
  sortSelect: document.getElementById('sortSelect'),
  resetFiltersBtn: document.getElementById('resetFiltersBtn'),
  exportMdBtn: document.getElementById('exportMdBtn'),
  exportCsvBtn: document.getElementById('exportCsvBtn'),
  alertArea: document.getElementById('alertArea'),
  resultMeta: document.getElementById('resultMeta'),
  statTotal: document.getElementById('statTotal'),
  statShown: document.getElementById('statShown'),
  statTriage: document.getElementById('statTriage'),
  results: document.getElementById('results'),
  emptyState: document.getElementById('emptyState'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyText: document.getElementById('emptyText'),
  emptyActions: document.getElementById('emptyActions'),
  featureBadges: document.getElementById('featureBadges'),
  toast: document.getElementById('toast'),
};

function saveState() {
  try {
    localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify({
      query: state.query,
      days: state.days,
      limit: state.limit,
      cas: state.cas,
      ifMin: state.ifMin,
      triage: state.triage,
      sort: state.sort,
    }));
  } catch {
    // Storage can be unavailable in private modes; keep in-memory state.
  }
}

function saveTriageMap() {
  try {
    localStorage.setItem(STORAGE_TRIAGE_KEY, JSON.stringify(state.triageMap));
  } catch {
    // ignore
  }
}

let toastTimer = 0;
function showToast(message) {
  if (!els.toast) return;
  els.toast.textContent = String(message || '');
  els.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2300);
}

async function apiPost(url, body) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('无法连接到本地服务，请确认 MedLit Radar 已启动');
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // handled below
  }
  if (!response.ok || !payload || payload.ok === false) {
    const message = payload && payload.error && payload.error.message
      ? payload.error.message
      : `请求失败（HTTP ${response.status}）`;
    const err = new Error(message);
    err.code = payload && payload.error ? payload.error.code : 'HTTP_ERROR';
    throw err;
  }
  return payload;
}

async function fetchHealth() {
  try {
    const response = await fetch('/api/health', { headers: { Accept: 'application/json' } });
    const data = await response.json();
    if (!response.ok || !data || !data.ok) throw new Error('health');
    health.loaded = true;
    health.ok = true;
    health.features = {
      translation: !!(data.features && data.features.translation),
      easyscholar: !!(data.features && data.features.easyscholar),
    };
  } catch {
    health.loaded = true;
    health.ok = false;
    health.features = { translation: false, easyscholar: false };
  }
  renderFeatureBadges();
}

function setFeatures(features) {
  if (!features || typeof features !== 'object') return;
  health.loaded = true;
  health.ok = true;
  health.features = {
    translation: !!features.translation,
    easyscholar: !!features.easyscholar,
  };
  renderFeatureBadges();
}

function renderFeatureBadges() {
  if (!els.featureBadges) return;
  const badges = [];
  if (!health.loaded) {
    badges.push('<span class="status-pill is-neutral">正在连接服务…</span>');
  } else if (!health.ok) {
    badges.push('<span class="status-pill is-warn">服务连接异常</span>');
  } else {
    badges.push('<span class="status-pill is-ok">PubMed 已连接</span>');
    badges.push(`<span class="status-pill ${health.features.translation ? 'is-ok' : 'is-warn'}">${health.features.translation ? '中文标题已开启' : '标题翻译未配置'}</span>`);
    badges.push(`<span class="status-pill ${health.features.easyscholar ? 'is-ok' : 'is-warn'}">${health.features.easyscholar ? 'EasyScholar 已连接' : '期刊指标未配置'}</span>`);
  }
  els.featureBadges.innerHTML = badges.join('');
}

function setBusy(busy, refresh) {
  if (els.searchBtn) {
    els.searchBtn.disabled = busy;
    const label = els.searchBtn.querySelector('.btn-label');
    if (label) label.textContent = busy && !refresh ? '检索中…' : '搜索';
  }
  if (els.refreshBtn) {
    els.refreshBtn.disabled = busy;
    const label = els.refreshBtn.querySelector('.btn-label');
    if (label) label.textContent = busy && refresh ? '刷新中…' : '刷新最新';
  }
}

function markActive(container, attr, value) {
  if (!container) return;
  container.querySelectorAll(`[data-${attr}]`).forEach((btn) => {
    const active = String(btn.dataset[attr]) === String(value);
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function formatClock(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function updateQueryInput() {
  if (els.queryInput && document.activeElement !== els.queryInput) {
    els.queryInput.value = state.query;
  }
}

async function startSearch(refresh) {
  const query = els.queryInput.value.trim();
  if (!query) {
    showToast('请输入检索关键词');
    els.queryInput.focus();
    return;
  }
  state.query = query.slice(0, 160);
  saveState();
  await runFeed(refresh);
}

async function runFeed(refresh) {
  const seq = ++state.searchSeq;
  state.loading = true;
  state.enriching = false;
  state.error = '';
  state.warnings = [];
  state.meta = null;
  state.items = [];
  state.insights = {};
  state.expanded = new Set();
  render();
  setBusy(true, refresh);

  try {
    const data = await apiPost('/api/feed', {
      query: state.query,
      days: state.days,
      limit: state.limit,
      refresh: !!refresh,
    });
    if (seq !== state.searchSeq) return;

    state.items = Array.isArray(data.items) ? data.items : [];
    state.meta = data.meta || null;
    state.loading = false;
    if (state.meta && state.meta.features) setFeatures(state.meta.features);
    for (const paper of state.items) {
      if (paper.insight) state.insights[paper.pmid] = { loading: false, text: paper.insight };
    }
    render();

    const needs = state.meta && Array.isArray(state.meta.needsEnrich) ? state.meta.needsEnrich : [];
    if (needs.length) {
      await runEnrich(seq, needs, refresh);
    }
  } catch (err) {
    if (seq !== state.searchSeq) return;
    state.loading = false;
    state.enriching = false;
    state.error = (err && err.message) || '检索失败，请稍后重试';
    render();
  } finally {
    if (seq === state.searchSeq) {
      setBusy(false, refresh);
      render();
    }
  }
}

async function runEnrich(seq, pmids, retryErrors) {
  state.enriching = true;
  render();

  try {
    const data = await apiPost('/api/enrich', { pmids, retryErrors: !!retryErrors });
    if (seq !== state.searchSeq) return;
    const patches = new Map();
    for (const patch of Array.isArray(data.patches) ? data.patches : []) {
      if (patch && patch.pmid) patches.set(String(patch.pmid), patch);
    }
    for (const paper of state.items) {
      const patch = patches.get(String(paper.pmid));
      if (!patch) continue;
      if (patch.titleZh !== undefined) paper.titleZh = patch.titleZh;
      if (patch.translationStatus) paper.translationStatus = patch.translationStatus;
      if (patch.rank) paper.rank = patch.rank;
      if (patch.insight) {
        paper.insight = patch.insight;
        state.insights[paper.pmid] = { loading: false, text: patch.insight };
      }
    }
    const warnings = data.warnings || {};
    state.warnings = [warnings.translation, warnings.metrics].filter(Boolean);
    state.enriching = false;
    render();
  } catch (err) {
    if (seq !== state.searchSeq) return;
    state.enriching = false;
    state.warnings = [{ code: 'ENRICH_FAILED', message: `中文标题或期刊指标补充失败：${(err && err.message) || '请稍后刷新重试'}` }];
    for (const paper of state.items) {
      if (paper.translationStatus === 'pending') paper.translationStatus = 'error';
      if (paper.rank && paper.rank.status === 'pending') {
        paper.rank = { status: 'error', casZone: 0, casText: '', casTop: false, impactFactor: null, jcrQuartile: '' };
      }
    }
    render();
  }
}

function getVisiblePapers() {
  const filtered = filterPapers(state.items, {
    cas: state.cas,
    ifMin: state.ifMin,
    triage: state.triage,
    triageMap: state.triageMap,
  });
  return sortPapers(filtered, state.sort);
}

function casTone(rank) {
  if (!rank || rank.status === 'pending' || !rank.status) return 'is-pending';
  if (rank.status === 'unconfigured' || rank.status === 'error') return 'is-muted';
  if (rank.status === 'ok' && Number(rank.casZone)) return 'is-ok';
  return 'is-neutral';
}

function ifTone(rank) {
  if (!rank || rank.status === 'pending' || !rank.status) return 'is-pending';
  if (rank.status === 'unconfigured' || rank.status === 'error') return 'is-muted';
  if (rank.status === 'ok' && typeof rank.impactFactor === 'number') return 'is-ok';
  return 'is-neutral';
}

function renderZhBlock(paper) {
  if (paper.titleZh) {
    return `<div class="title-zh"><span class="zh-tag">中文标题</span><span>${escapeHtml(paper.titleZh)}</span></div>`;
  }
  if (paper.translationStatus === 'pending') {
    return '<div class="title-zh title-zh-pending"><span class="zh-tag">中文标题</span><span>正在生成中文标题…</span></div>';
  }
  if (paper.translationStatus === 'error') {
    return '<div class="title-zh title-zh-muted"><span class="zh-tag">中文标题</span><span>中文标题暂不可用</span></div>';
  }
  return '';
}

function renderInsightBox(paper, insight) {
  if (!insight) return '';
  if (insight.loading) {
    return '<div class="insight-box"><div class="insight-head"><span>AI 速读</span><small>生成中</small></div><div class="insight-text is-loading">AI 正在阅读标题与摘要，生成速读要点…</div></div>';
  }
  if (insight.error) {
    return `<div class="insight-box"><div class="insight-head"><span>AI 速读</span><small>暂不可用</small></div><div class="insight-text insight-error">${escapeHtml(insight.error)}</div></div>`;
  }
  if (insight.text) {
    const html = escapeHtml(insight.text).replace(/\r?\n/g, '<br />');
    return `<div class="insight-box"><div class="insight-head"><span>AI 速读</span><small>基于标题与摘要 · 仅供参考</small></div><div class="insight-text">${html}</div></div>`;
  }
  return '';
}

function renderPaperCard(paper, index) {
  const pmid = /^\d{1,12}$/.test(String(paper.pmid)) ? String(paper.pmid) : '';
  if (!pmid) return '';

  const rank = paper.rank || { status: 'pending' };
  const triage = state.triageMap[pmid] || '';
  const insight = state.insights[pmid];
  const expanded = state.expanded.has(pmid);
  const journal = paper.journal || paper.journalAbbr || '未知期刊';
  const pubDate = paper.pubDate || '日期未知';
  const casLabel = formatCasLabel(rank);
  const ifLabel = formatIfLabel(rank);
  const jcr = rank.status === 'ok' && rank.jcrQuartile ? `<span class="metric-pill jcr-pill">JCR ${escapeHtml(rank.jcrQuartile)}</span>` : '';

  let triageBadge = '';
  if (triage) {
    const icon = triage === 'favorite' ? '★' : triage === 'readlater' ? '◷' : triage === 'read' ? '✓' : '✕';
    triageBadge = `<span class="triage-badge is-${triage}">${icon} ${escapeHtml(TRIAGE_LABELS[triage] || triage)}</span>`;
  }

  const metaBits = [];
  if (paper.authorText) metaBits.push(`<span>${escapeHtml(paper.authorText)}</span>`);
  if (paper.doi) metaBits.push(`<span class="meta-doi">DOI: ${escapeHtml(paper.doi)}</span>`);
  const metaHtml = metaBits.length
    ? `<p class="paper-meta">${metaBits.join('<span class="meta-sep">·</span>')}</p>`
    : '';

  let abstractHtml = '';
  if (paper.abstract) {
    const long = String(paper.abstract).length > 180;
    abstractHtml = `<div class="abstract-wrap">
      <span class="abstract-label">ABSTRACT</span>
      <p class="abstract-text ${expanded ? 'is-expanded' : ''}" id="abs-${pmid}">${escapeHtml(paper.abstract)}</p>
      ${long ? `<button type="button" class="toggle-abstract" data-action="toggle-abstract" data-pmid="${pmid}" aria-expanded="${expanded ? 'true' : 'false'}" aria-controls="abs-${pmid}">${expanded ? '收起摘要' : '展开摘要'}</button>` : ''}
    </div>`;
  }

  const insightHtml = renderInsightBox(paper, insight);

  const triageButtons = [
    ['favorite', triage === 'favorite' ? '★' : '☆', '收藏'],
    ['readlater', '◷', '待读'],
    ['read', '✓', '已读'],
    ['ignored', '✕', '忽略'],
  ].map(([key, icon, label]) => `<button type="button" class="action-btn ${triage === key ? 'is-active' : ''}" data-action="triage" data-pmid="${pmid}" data-state="${key}" aria-pressed="${triage === key ? 'true' : 'false'}"><span aria-hidden="true">${icon}</span>${label}</button>`).join('');

  let insightButton = '';
  if (health.features.translation) {
    const loading = !!(insight && insight.loading);
    const hasText = !!(insight && insight.text) || !!paper.insight;
    const label = loading ? '速读中…' : hasText ? '已生成速读' : (insight && insight.error ? '重试速读' : 'AI 速读');
    insightButton = `<button type="button" class="action-btn insight-btn" data-action="insight" data-pmid="${pmid}" ${loading || hasText ? 'disabled' : ''}>${label}</button>`;
  }

  return `<article class="paper-card" data-pmid="${pmid}">
    <div class="paper-topline">
      <span class="paper-number">${String(index + 1).padStart(2, '0')}</span>
      <span class="journal-badge" title="${escapeHtml(journal)}">${escapeHtml(journal)}</span>
      <span class="paper-date">${escapeHtml(pubDate)}</span>
      ${triageBadge}
    </div>
    <a class="paper-title" href="https://pubmed.ncbi.nlm.nih.gov/${pmid}/" target="_blank" rel="noopener noreferrer">${escapeHtml(paper.title || '(无标题)')}</a>
    ${renderZhBlock(paper)}
    ${metaHtml}
    <div class="metric-row">
      <span class="metric-pill cas-pill ${casTone(rank)}">${escapeHtml(casLabel)}</span>
      <span class="metric-pill if-pill ${ifTone(rank)}">${escapeHtml(ifLabel)}</span>
      ${jcr}
    </div>
    ${abstractHtml}
    ${insightHtml}
    <div class="paper-actions">
      ${triageButtons}
      ${insightButton}
      <button type="button" class="action-btn" data-action="copy" data-pmid="${pmid}">复制 PMID</button>
      <span class="action-spacer"></span>
      <a class="action-link" href="https://pubmed.ncbi.nlm.nih.gov/${pmid}/" target="_blank" rel="noopener noreferrer">PubMed ↗</a>
    </div>
  </article>`;
}

function skeletonHtml(count = 3) {
  return Array.from({ length: count }).map(() => `<div class="skeleton-card" aria-hidden="true">
    <div class="skeleton-line is-short"></div>
    <div class="skeleton-line is-title"></div>
    <div class="skeleton-line is-mid"></div>
    <div class="skeleton-line is-short-2"></div>
  </div>`).join('');
}

function suggestButtons() {
  return ['semaglutide', 'hypertension', 'lung cancer immunotherapy']
    .map((q) => `<button type="button" class="btn btn-small btn-outline" data-action="suggest" data-query="${escapeHtml(q)}">试试 ${escapeHtml(q)}</button>`)
    .join('');
}

function errorCardHtml(message) {
  return `<div class="error-card">
    <h3>暂时没有拿到文献</h3>
    <p>${escapeHtml(message || '检索失败，请稍后重试')}</p>
    <button type="button" class="btn btn-primary" data-action="retry">重新搜索</button>
  </div>`;
}

function renderAlerts() {
  const alerts = [];
  if (health.loaded && health.ok) {
    if (!health.features.translation) {
      alerts.push({ type: 'info', text: '标题翻译未配置：设置 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL 后，可自动生成中文标题与 AI 速读。' });
    }
    if (!health.features.easyscholar) {
      alerts.push({ type: 'info', text: 'EasyScholar 未配置：设置 EASYSCHOLAR_SECRET_KEY 后，可显示中科院分区、Top 标记与影响因子。' });
    }
  }
  for (const warning of state.warnings) {
    if (!warning || !warning.message) continue;
    if (warning.code === 'EASYSCHOLAR_NOT_CONFIGURED' && !health.features.easyscholar) continue;
    if (warning.code === 'LLM_NOT_CONFIGURED' && !health.features.translation) continue;
    alerts.push({ type: 'warn', text: warning.message });
  }
  els.alertArea.innerHTML = alerts
    .map((alert) => `<div class="alert is-${alert.type}">${escapeHtml(alert.text)}</div>`)
    .join('');
}

function render() {
  const visible = getVisiblePapers();
  const filtersActive = state.cas !== 'all' || state.ifMin !== 'all' || state.triage !== 'all' || state.sort !== 'date';

  markActive(els.daysGroup, 'days', state.days);
  markActive(els.casGroup, 'cas', state.cas);
  markActive(els.ifGroup, 'if', state.ifMin);
  markActive(els.triageGroup, 'triage', state.triage);
  if (els.sortSelect) els.sortSelect.value = state.sort;
  if (els.limitSelect) els.limitSelect.value = String(state.limit);
  if (els.resetFiltersBtn) els.resetFiltersBtn.classList.toggle('hidden', !filtersActive);
  if (els.exportMdBtn) els.exportMdBtn.disabled = state.loading || visible.length === 0;
  if (els.exportCsvBtn) els.exportCsvBtn.disabled = state.loading || visible.length === 0;

  els.statTotal.textContent = state.loading ? '…' : String(state.items.length);
  els.statShown.textContent = state.loading ? '…' : String(visible.length);
  els.statTriage.textContent = String(Object.keys(state.triageMap).length);

  if (state.loading) {
    els.resultMeta.textContent = `正在向 PubMed 检索「${state.query}」…`;
  } else if (state.error) {
    els.resultMeta.textContent = '检索失败';
  } else if (state.meta) {
    const bits = [
      `共 ${state.items.length} 篇`,
      state.meta.cached ? '来自 10 分钟缓存' : '实时检索 PubMed',
    ];
    if (state.meta.updatedAt) bits.push(`更新于 ${formatClock(state.meta.updatedAt)}`);
    if (state.meta.days) bits.push(`近 ${state.meta.days} 天`);
    if (state.enriching) bits.push('正在补充中文标题与期刊指标…');
    if (state.items.length && visible.length !== state.items.length) bits.push(`筛选后显示 ${visible.length} 篇`);
    els.resultMeta.textContent = bits.join(' · ');
  } else {
    els.resultMeta.textContent = '准备就绪';
  }

  renderAlerts();

  if (state.loading) {
    els.emptyState.classList.add('hidden');
    els.results.innerHTML = skeletonHtml(3);
    return;
  }

  if (state.error) {
    els.emptyState.classList.add('hidden');
    els.results.innerHTML = errorCardHtml(state.error);
    return;
  }

  if (!state.items.length) {
    els.results.innerHTML = '';
    els.emptyState.classList.remove('hidden');
    els.emptyTitle.textContent = state.meta ? '没有找到匹配的文献' : '开始检索医学文献';
    els.emptyText.textContent = state.meta
      ? '试试更短的关键词、同义词，或把时间范围放宽到近 90 天 / 近 1 年。'
      : '输入关键词并点击「搜索」，即可获得带中文标题、期刊分区与影响因子的文献速递。';
    els.emptyActions.innerHTML = suggestButtons();
    return;
  }

  if (!visible.length) {
    els.results.innerHTML = '';
    els.emptyState.classList.remove('hidden');
    els.emptyTitle.textContent = '当前筛选条件下没有文献';
    els.emptyText.textContent = '可以重置筛选，或放宽中科院分区 / 影响因子 / 阅读分诊条件。';
    els.emptyActions.innerHTML = '<button type="button" class="btn btn-primary btn-small" data-action="reset-filters">重置筛选</button>';
    return;
  }

  els.emptyState.classList.add('hidden');
  els.results.innerHTML = visible.map((paper, index) => renderPaperCard(paper, index)).join('');
}

function resetFilters() {
  state.cas = 'all';
  state.ifMin = 'all';
  state.triage = 'all';
  state.sort = 'date';
  saveState();
  render();
  showToast('已重置筛选条件');
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // fall back below
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand('copy');
  } catch {
    // ignore
  }
  document.body.removeChild(area);
}

async function requestInsight(pmid) {
  const current = state.insights[pmid];
  if (current && (current.loading || current.text)) return;
  state.insights[pmid] = { loading: true };
  render();

  try {
    const data = await apiPost('/api/insight', { pmid });
    state.insights[pmid] = { loading: false, text: data.insight || '' };
    const paper = state.items.find((item) => String(item.pmid) === String(pmid));
    if (paper) paper.insight = data.insight || '';
    render();
    showToast('AI 速读已生成');
  } catch (err) {
    state.insights[pmid] = { loading: false, error: (err && err.message) || 'AI 速读生成失败' };
    render();
    showToast((err && err.message) || 'AI 速读生成失败');
  }
}

async function handleAction(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  const pmid = target.dataset.pmid || '';

  if (action === 'reset-filters') {
    resetFilters();
    return;
  }
  if (action === 'retry') {
    await runFeed(false);
    return;
  }
  if (action === 'suggest') {
    const query = target.dataset.query || '';
    els.queryInput.value = query;
    state.query = query;
    saveState();
    await runFeed(false);
    return;
  }
  if (action === 'triage') {
    const nextState = target.dataset.state;
    if (!TRIAGE_STATES.includes(nextState)) return;
    if (state.triageMap[pmid] === nextState) {
      delete state.triageMap[pmid];
      showToast('已取消标记');
    } else {
      state.triageMap[pmid] = nextState;
      showToast(`已标记为「${TRIAGE_LABELS[nextState]}」`);
    }
    saveTriageMap();
    render();
    return;
  }
  if (action === 'toggle-abstract') {
    const wasExpanded = state.expanded.has(pmid);
    if (wasExpanded) state.expanded.delete(pmid);
    else state.expanded.add(pmid);
    const textEl = document.getElementById(`abs-${pmid}`);
    if (textEl) textEl.classList.toggle('is-expanded', !wasExpanded);
    target.textContent = wasExpanded ? '展开摘要' : '收起摘要';
    target.setAttribute('aria-expanded', wasExpanded ? 'false' : 'true');
    return;
  }
  if (action === 'copy') {
    await copyText(pmid);
    showToast(`已复制 PMID：${pmid}`);
    return;
  }
  if (action === 'insight') {
    await requestInsight(pmid);
  }
}

function exportFileName(extension) {
  const stamp = new Date();
  const date = `${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}`;
  const slug = state.query.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'search';
  return `medlit-radar-${slug}-${date}.${extension}`;
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportMarkdown() {
  const papers = getVisiblePapers();
  if (!papers.length) {
    showToast('当前没有可导出的文献');
    return;
  }
  const md = buildExportMarkdown(papers, {
    query: state.query,
    days: state.days,
    exportedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
  });
  downloadFile(exportFileName('md'), md, 'text/markdown;charset=utf-8');
  showToast(`已导出 ${papers.length} 篇文献（Markdown）`);
}

function exportCsv() {
  const papers = getVisiblePapers();
  if (!papers.length) {
    showToast('当前没有可导出的文献');
    return;
  }
  const csv = buildExportCsv(papers, { triageMap: state.triageMap });
  downloadFile(exportFileName('csv'), csv, 'text/csv;charset=utf-8');
  showToast(`已导出 ${papers.length} 篇文献（CSV）`);
}

function bindEvents() {
  els.searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    startSearch(false);
  });

  els.refreshBtn.addEventListener('click', () => startSearch(true));

  els.daysGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-days]');
    if (!btn) return;
    const days = Number(btn.dataset.days);
    if (!VALID_DAYS.includes(days) || days === state.days) return;
    state.days = days;
    saveState();
    startSearch(false);
  });

  els.limitSelect.addEventListener('change', () => {
    const limit = Number(els.limitSelect.value);
    if (!VALID_LIMITS.includes(limit)) return;
    state.limit = limit;
    saveState();
    if (state.query) startSearch(false);
  });

  els.casGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-cas]');
    if (!btn) return;
    state.cas = btn.dataset.cas;
    saveState();
    render();
  });

  els.ifGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-if]');
    if (!btn) return;
    state.ifMin = btn.dataset.if;
    saveState();
    render();
  });

  els.triageGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-triage]');
    if (!btn) return;
    state.triage = btn.dataset.triage;
    saveState();
    render();
  });

  els.sortSelect.addEventListener('change', () => {
    state.sort = els.sortSelect.value;
    saveState();
    render();
  });

  els.resetFiltersBtn.addEventListener('click', resetFilters);
  els.exportMdBtn.addEventListener('click', exportMarkdown);
  els.exportCsvBtn.addEventListener('click', exportCsv);

  document.querySelectorAll('.quick-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const query = chip.dataset.query || '';
      els.queryInput.value = query;
      state.query = query;
      saveState();
      runFeed(false);
    });
  });

  els.results.addEventListener('click', handleAction);
  els.emptyState.addEventListener('click', handleAction);
}

async function init() {
  els.queryInput.value = state.query;
  els.limitSelect.value = String(state.limit);
  els.sortSelect.value = state.sort;
  renderFeatureBadges();
  bindEvents();
  render();

  await fetchHealth();
  render();

  if (state.query) {
    runFeed(false);
  }
}

init();
