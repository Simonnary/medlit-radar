import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { AppError } from './lib/errors.js';

const MAX_BODY_BYTES = 64 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  );
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    function fail(err) {
      if (settled) return;
      settled = true;
      reject(err);
    }

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        fail(new AppError('请求体过大', { code: 'BODY_TOO_LARGE', statusCode: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!chunks.length) {
        resolve({});
        return;
      }
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new AppError('请求体必须是 JSON 对象', { code: 'BAD_JSON_BODY' }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new AppError('请求体不是有效 JSON', { code: 'BAD_JSON_BODY' }));
      }
    });

    req.on('error', (err) => fail(new AppError('读取请求失败', { code: 'REQUEST_READ_FAILED', cause: err })));
  });
}

function resolveStaticPath(publicDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;

  const relative = decoded === '/' ? '/index.html' : decoded;
  const candidate = path.resolve(publicDir, `.${relative}`);
  const root = path.resolve(publicDir);
  const withSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (candidate !== root && !candidate.startsWith(withSep)) return null;
  return candidate;
}

/**
 * Create the HTTP handler and server factory for the app.
 */
export function createApp(options = {}) {
  const config = options.config;
  const feedService = options.feedService;
  const logger = options.logger || console;
  if (!config) throw new Error('createApp requires config');
  if (!feedService) throw new Error('createApp requires feedService');

  async function handleApi(req, res, pathname) {
    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        name: 'medlit-radar',
        version: config.version,
        features: feedService.features(),
      });
      return;
    }

    if (pathname === '/api/feed' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await feedService.search(body);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (pathname === '/api/enrich' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await feedService.enrich(body);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (pathname === '/api/insight' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await feedService.insight(body);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (['/api/health', '/api/feed', '/api/enrich', '/api/insight'].includes(pathname)) {
      sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法' } });
      return;
    }

    sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } });
  }

  async function handleStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
      res.end('Method Not Allowed');
      return;
    }

    const filePath = resolveStaticPath(config.publicDir, pathname);
    if (!filePath) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    let stat;
    try {
      stat = await fs.promises.stat(filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const data = await fs.promises.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  }

  const handler = async (req, res) => {
    applySecurityHeaders(res);

    let pathname;
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      pathname = url.pathname;
    } catch {
      sendJson(res, 400, { ok: false, error: { code: 'BAD_URL', message: '请求地址无效' } });
      return;
    }

    try {
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname);
      } else {
        await handleStatic(req, res, pathname);
      }
    } catch (err) {
      if (res.headersSent) {
        res.end();
        return;
      }

      if (err instanceof AppError) {
        sendJson(res, err.statusCode, { ok: false, error: { code: err.code, message: err.message } });
        return;
      }

      logger.error?.('[http] unhandled error:', err && err.message ? err.message : String(err));
      sendJson(res, 500, {
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试' },
      });
    }
  };

  return {
    handler,
    createServer: () => http.createServer((req, res) => { handler(req, res); }),
  };
}
