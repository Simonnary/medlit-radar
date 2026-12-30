function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Sleep helper shared by retry logic and tests.
 */
export function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

export class HttpError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = options.status || 0;
    this.code = options.code || 'HTTP_ERROR';
    this.retryable = !!options.retryable;
    if (options.cause) this.cause = options.cause;
  }
}

/**
 * fetch with an AbortController timeout. Converts network / timeout failures
 * into HttpError so callers can use one error shape.
 */
export async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = 15000) {
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') {
    throw new HttpError('当前运行环境不支持 fetch', { code: 'FETCH_UNAVAILABLE' });
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller && timeoutMs > 0
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    return await doFetch(url, {
      ...options,
      signal: controller ? controller.signal : options.signal,
    });
  } catch (err) {
    const aborted = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
    throw new HttpError(
      aborted ? `请求超时（${timeoutMs}ms）` : `网络请求失败：${(err && err.message) || String(err)}`,
      {
        code: aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
        retryable: true,
        cause: err,
      },
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchText(fetchImpl, url, options = {}, timeoutMs = 15000) {
  const response = await fetchWithTimeout(fetchImpl, url, options, timeoutMs);
  let text = '';
  try {
    text = await response.text();
  } catch (err) {
    throw new HttpError('读取响应内容失败', {
      code: 'READ_BODY_FAILED',
      status: response.status,
      retryable: true,
      cause: err,
    });
  }

  if (!response.ok) {
    throw new HttpError(`上游服务返回 HTTP ${response.status}`, {
      code: 'HTTP_ERROR',
      status: response.status,
      retryable: isRetryableStatus(response.status),
    });
  }

  return { text, status: response.status, headers: response.headers };
}

export async function fetchJson(fetchImpl, url, options = {}, timeoutMs = 15000) {
  const { text, status, headers } = await fetchText(fetchImpl, url, options, timeoutMs);
  try {
    return { data: JSON.parse(text), status, headers, text };
  } catch (err) {
    throw new HttpError('上游服务返回的不是有效 JSON', {
      code: 'BAD_JSON',
      status,
      retryable: false,
      cause: err,
    });
  }
}

/**
 * Retry an async operation using a fixed list of delays.
 * shouldRetry defaults to `err.retryable === true`.
 */
export async function withRetry(operation, options = {}) {
  const retries = Number.isInteger(options.retries) ? Math.max(0, options.retries) : 2;
  const delays = Array.isArray(options.delays) && options.delays.length
    ? options.delays
    : [300, 900];
  const sleep = typeof options.sleep === 'function' ? options.sleep : defaultSleep;
  const shouldRetry = typeof options.shouldRetry === 'function'
    ? options.shouldRetry
    : (err) => !!(err && err.retryable);

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= retries || !shouldRetry(err, attempt)) throw err;
      const delay = delays[Math.min(attempt, delays.length - 1)];
      if (delay > 0) await sleep(delay);
    }
  }
  throw lastError;
}

export { isPlainObject };
