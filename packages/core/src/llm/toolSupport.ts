import { LLMRequestError, type LLMProvider } from './types';

/** A tiny protocol check; it never executes the requested search. */
export async function probeToolSupport(provider: LLMProvider, model: string, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), 15_000);
  let called = false;
  try {
    for await (const chunk of provider.chat({ model, maxOutputTokens: 1024, signal: controller.signal,
      messages: [{ role: 'user', content: 'Call web_search with query public docs. This is a capability check; do not answer in text.' }],
      tools: [{ name: 'web_search', description: 'Check support for a web-search tool.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } }],
      toolChoice: { name: 'web_search' },
    })) {
      signal?.throwIfAborted();
      if (chunk.type === 'tool_call') {
        try {
          const args: unknown = JSON.parse(chunk.call.arguments);
          called = chunk.call.name === 'web_search' && Boolean(chunk.call.id) && Boolean(args && typeof args === 'object' && 'query' in args && typeof args.query === 'string');
        } catch { called = false; }
      }
      if (chunk.type === 'error') {
        if (chunk.error.code === 'bad_request') return false;
        throw new LLMRequestError(chunk.error);
      }
      if (chunk.type === 'done') {
        if (chunk.finishReason === 'abort') throw new LLMRequestError({ code: 'network', message: 'Tool capability check timed out.', retryable: true });
        if (chunk.finishReason === 'length' || chunk.finishReason === 'content_filter') throw new LLMRequestError({ code: 'network', message: 'Tool capability check did not complete.', retryable: true });
        return called && chunk.finishReason === 'tool_calls';
      }
    }
    return false;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.abort(); }
}
