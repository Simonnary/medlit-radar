import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(SRC_DIR, '..');

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    return String(pkg.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}

export const VERSION = readVersion();

function toPositiveInt(value, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.trunc(n);
  if (rounded < min) return fallback;
  return Math.min(rounded, max);
}

function cleanUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

/**
 * Build the runtime configuration from environment variables.
 * No secret value is logged or returned to API clients.
 */
export function loadConfig(env = process.env, options = {}) {
  const cwd = options.cwd || process.cwd();
  const dataDir = path.resolve(cwd, env.DATA_DIR || '.data');
  const port = toPositiveInt(env.PORT, 8787, 1, 65535);
  const timeoutMs = toPositiveInt(env.REQUEST_TIMEOUT_MS, 15000, 1000, 60000);
  const feedCacheTtlMs = toPositiveInt(env.FEED_CACHE_TTL_MS, 10 * 60 * 1000, 0, 24 * 3600 * 1000);

  const llmBaseUrl = cleanUrl(env.LLM_BASE_URL);
  const llmApiKey = String(env.LLM_API_KEY || '').trim();
  const llmModel = String(env.LLM_MODEL || '').trim();
  const llmTimeoutMs = toPositiveInt(env.LLM_TIMEOUT_MS, 45000, 5000, 120000);

  return {
    version: VERSION,
    projectRoot: PROJECT_ROOT,
    publicDir: path.join(PROJECT_ROOT, 'public'),
    host: String(env.HOST || '127.0.0.1').trim() || '127.0.0.1',
    port,
    dataDir,
    timeoutMs,
    feedCacheTtlMs,
    pubmed: {
      baseUrl: cleanUrl(env.PUBMED_BASE_URL) || 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
      tool: String(env.NCBI_TOOL || 'medlit-radar').trim() || 'medlit-radar',
      email: String(env.NCBI_EMAIL || '').trim(),
      apiKey: String(env.NCBI_API_KEY || '').trim(),
      timeoutMs,
    },
    easyscholar: {
      secretKey: String(env.EASYSCHOLAR_SECRET_KEY || '').trim(),
      endpoint: cleanUrl(env.EASYSCHOLAR_ENDPOINT)
        || 'https://www.easyscholar.cc/open/getPublicationRank',
      timeoutMs: Math.min(timeoutMs, 12000),
      cacheFile: path.join(dataDir, 'easyscholar-cache.json'),
      cacheTtlMs: 30 * 24 * 3600 * 1000,
    },
    llm: {
      baseUrl: llmBaseUrl,
      apiKey: llmApiKey,
      model: llmModel,
      timeoutMs: llmTimeoutMs,
      enabled: !!(llmBaseUrl && llmApiKey && llmModel),
    },
  };
}
