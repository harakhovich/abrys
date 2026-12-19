import { normalizeThrown } from './errors';
import type { LLMError } from './types';

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Retry only until the first token. 429 / 5xx / network, at most 3 attempts. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  o: { signal?: AbortSignal; sleep?: (ms: number) => Promise<void>; attempts?: number },
): Promise<T> {
  const sleep = o.sleep ?? defaultSleep;
  const attempts = o.attempts ?? 3;
  for (let n = 1; ; n++) {
    try {
      return await fn();
    } catch (e) {
      const err: LLMError = normalizeThrown(e, o.signal);
      if (!err.retryable || n >= attempts || o.signal?.aborted) throw err;
      const backoff = Math.min(30_000, 1000 * 2 ** (n - 1)) + Math.random() * 250;
      await sleep(err.retryAfterMs ?? backoff);
    }
  }
}
