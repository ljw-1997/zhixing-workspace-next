export const SYNC_RETRY_BASE_MS = 1000;
export const SYNC_RETRY_MAX_MS = 5 * 60 * 1000;

export function getSyncRetryDelay(attempt, randomValue = 0.5, baseMs = SYNC_RETRY_BASE_MS, maxMs = SYNC_RETRY_MAX_MS) {
  const step = Math.min(10, Math.max(0, Math.floor(Number(attempt) || 0)));
  const base = Math.max(1, Number(baseMs) || SYNC_RETRY_BASE_MS);
  const cap = Math.max(base, Number(maxMs) || SYNC_RETRY_MAX_MS);
  const raw = Math.min(cap, base * (2 ** step));
  const jitter = Math.max(0, Math.min(1, Number(randomValue) || 0));
  return Math.min(cap, Math.round(raw * (0.8 + jitter * 0.4)));
}

export function isRetryableSyncError(error) {
  const status = Number(error && (error.status || error.statusCode || (error.context && error.context.status)));
  if (status === 408 || status === 425 || status === 429 || status >= 500) return true;
  const code = String(error && error.code || '');
  if (/^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)$/i.test(code)) return true;
  const message = String(error && error.message || error || '');
  return /network|fetch failed|failed to fetch|timed?\s*out|connection reset|temporarily unavailable|websocket/i.test(message);
}

export async function retryWithBackoff(task, options = {}) {
  if (typeof task !== 'function') throw new TypeError('retry task must be a function');
  const maxAttempts = Math.max(1, Math.min(8, Math.floor(Number(options.maxAttempts) || 3)));
  const shouldRetry = typeof options.shouldRetry === 'function' ? options.shouldRetry : isRetryableSyncError;
  const sleep = typeof options.sleep === 'function'
    ? options.sleep
    : (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const random = typeof options.random === 'function' ? options.random : Math.random;
  const baseMs = Number(options.baseMs) || SYNC_RETRY_BASE_MS;
  const maxMs = Number(options.maxMs) || SYNC_RETRY_MAX_MS;
  const onRetry = typeof options.onRetry === 'function' ? options.onRetry : null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await task(attempt);
    } catch (error) {
      if (attempt >= maxAttempts || !shouldRetry(error)) throw error;
      const delay = getSyncRetryDelay(attempt - 1, random(), baseMs, maxMs);
      onRetry?.({ attempt, delay, error });
      await sleep(delay);
    }
  }
  throw new Error('retry attempts exhausted');
}

export function isNewerRemoteRevision(candidate, current) {
  const next = Number(candidate);
  const previous = current === null || current === undefined || current === '' ? Number.NaN : Number(current);
  return Number.isFinite(next) && next >= 0 && (!Number.isFinite(previous) || next > previous);
}
