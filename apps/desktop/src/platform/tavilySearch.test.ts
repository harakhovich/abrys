import { tavilySearch, SEARCH_LIMITS } from '@abrys/core';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.useRealTimers());
it('times out a stalled search and returns a sanitized tool result', async () => {
  vi.useFakeTimers();
  const driver = tavilySearch({ getSecret: async () => 'test-key', fetch: async (_url, options) => new Promise<Response>((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }) });
  const result = driver.search('public docs');
  await vi.advanceTimersByTimeAsync(SEARCH_LIMITS.timeoutMs);
  await expect(result).resolves.toEqual({ error: 'timeout' });
});
