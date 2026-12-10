// Retry helper with exponential backoff + jitter. Contract reverts are never retried.

const TRANSIENT = [
  /timed? ?out/i, /timeout/i, /ECONNRESET/, /ECONNREFUSED/, /ETIMEDOUT/, /EAI_AGAIN/, /socket hang up/i,
  /fetch failed/i, /HTTP request failed/i, /rate limit/i, /\b429\b/, /\b50[234]\b/, /network error/i,
  /header not found/i, /replacement transaction underpriced/i, /already known/i, /nonce too low/i,
];
const PERMANENT = [/revert/i, /insufficient funds/i, /invalid private key/i, /chain ?id/i];

export function isRetryable(err) {
  const msg = collectMessages(err);
  if (PERMANENT.some((r) => r.test(msg))) return false;
  return TRANSIENT.some((r) => r.test(msg));
}

function collectMessages(err) {
  const parts = [];
  let e = err;
  for (let i = 0; e && i < 8; i++) {
    parts.push(String(e.shortMessage ?? ''), String(e.message ?? ''), String(e.details ?? ''), String(e.name ?? ''));
    e = e.cause;
  }
  return parts.join(' | ');
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @template T
 * @param {(attempt:number)=>Promise<T>} fn
 * @param {{retries?:number, baseMs?:number, maxMs?:number, retryable?:(e:any)=>boolean,
 *          onRetry?:(info:{attempt:number, delayMs:number, error:any})=>void, sleepFn?:(ms:number)=>Promise<void>,
 *          random?:()=>number}} [opts]
 * @returns {Promise<T>}
 */
export async function withRetry(fn, opts = {}) {
  const { retries = 4, baseMs = 500, maxMs = 8000, retryable = isRetryable, onRetry, sleepFn = sleep, random = Math.random } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt >= retries || !retryable(error)) throw error;
      const delayMs = Math.min(maxMs, baseMs * 2 ** attempt) * (0.5 + random() / 2);
      onRetry?.({ attempt: attempt + 1, delayMs: Math.round(delayMs), error });
      await sleepFn(delayMs);
    }
  }
}
