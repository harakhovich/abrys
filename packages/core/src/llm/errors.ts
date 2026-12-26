import type { LLMError } from './types';
import { isLLMError } from './types';

/**
 * True when a 400 means the model is reasoning-like: it rejects `temperature`
 * and/or `max_tokens` (wants `max_completion_tokens`). Used to retry with
 * reasoning semantics for models saved without the `reasoning` capability.
 */
export function isReasoningModelError(e: unknown): boolean {
  if (!isLLMError(e) || e.code !== 'bad_request') return false;
  return /temperature|max_tokens/i.test(e.message) && /not supported|unsupported/i.test(e.message);
}

/** Try the other chat API after an HTTP 400 or 404. */
export function isChatApiFallback(e: unknown): boolean {
  return isLLMError(e) && (e.code === 'bad_request' || e.code === 'not_found');
}

export function normalizeThrown(e: unknown, signal?: AbortSignal): LLMError {
  if (signal?.aborted) return { code: 'aborted', message: 'Aborted', retryable: false };
  if (isLLMError(e)) return e;
  if (e instanceof Error && e.name === 'AbortError') return { code: 'aborted', message: 'Aborted', retryable: false };
  const message = e instanceof Error ? e.message : String(e);
  return { code: 'network', message, retryable: true };
}

export async function toLLMError(res: Response): Promise<LLMError> {
  let body: { error?: { code?: string; message?: string; innererror?: unknown } } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* not JSON */
  }
  const code = body.error?.code ?? '';
  const message = body.error?.message ?? `HTTP ${res.status}`;
  const httpStatus = res.status;
  const headerMs = res.headers.get('retry-after-ms');
  const headerSec = res.headers.get('retry-after');
  const ra = headerMs ?? (headerSec ? String(Number(headerSec) * 1000) : null);
  const retryAfterMs = ra && !Number.isNaN(Number(ra)) ? Number(ra) : undefined;
  if (res.status === 400 && code === 'content_filter') {
    return { code: 'content_filter', message, httpStatus, retryable: false, details: body.error?.innererror };
  }
  if (res.status === 400 && code === 'context_length_exceeded') return { code: 'context_length', message, httpStatus, retryable: false };
  if (res.status === 401 || res.status === 403) return { code: 'auth', message, httpStatus, retryable: false };
  if (res.status === 404) return { code: 'not_found', message, httpStatus, retryable: false };
  if (res.status === 429) {
    return { code: 'rate_limit', message, httpStatus, retryable: true, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
  }
  if (res.status >= 500) return { code: 'server', message, httpStatus, retryable: true };
  return { code: 'bad_request', message, httpStatus, retryable: false };
}
