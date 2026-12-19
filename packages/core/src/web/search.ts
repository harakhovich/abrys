export const TAVILY_SECRET_ID = 'tavily-search';
export const SEARCH_LIMITS = { callsPerTurn: 3, results: 5, queryChars: 400, snippetChars: 600, titleChars: 200, urlChars: 2048, timeoutMs: 15_000 } as const;

export interface WebSource { title: string; url: string; snippet: string }
export type SearchError = 'auth' | 'rate_limit' | 'network' | 'timeout' | 'server' | 'invalid_response';
export type WebSearchResult = { results: WebSource[] } | { error: SearchError };
export interface WebSearch { search(query: string, signal?: AbortSignal): Promise<WebSearchResult> }

export function httpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && value.length <= SEARCH_LIMITS.urlChars ? url.href : null;
  } catch { return null; }
}

/** Treat the response as untrusted data, including values loaded from message metadata. */
export function webSources(value: unknown, limit: number = SEARCH_LIMITS.results): WebSource[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const results: WebSource[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { title, url, snippet } = item as Record<string, unknown>;
    if (typeof title !== 'string' || typeof url !== 'string' || typeof snippet !== 'string') continue;
    const safe = httpUrl(url);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    results.push({ title: title.slice(0, SEARCH_LIMITS.titleChars), url: safe, snippet: snippet.slice(0, SEARCH_LIMITS.snippetChars) });
    if (results.length >= Math.min(limit, SEARCH_LIMITS.results * SEARCH_LIMITS.callsPerTurn)) break;
  }
  return results;
}

/** REST only. Credentials are requested lazily, only when the model actually searches. */
export function tavilySearch(deps: { fetch: typeof fetch; getSecret: (id: string) => Promise<string | null> }): WebSearch {
  return { async search(query, signal) {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), SEARCH_LIMITS.timeoutMs);
    try {
      let key: string | null;
      try { key = await deps.getSecret(TAVILY_SECRET_ID); } catch { return { error: 'auth' }; }
      signal?.throwIfAborted();
      if (!key) return { error: 'auth' };
      const res = await deps.fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ query, topic: 'general', search_depth: 'basic', max_results: SEARCH_LIMITS.results, include_answer: false, include_raw_content: false, include_images: false, auto_parameters: false }),
        signal: controller.signal,
      });
      if (!res.ok) {
        // Never surface remote error bodies: they can echo credentials/query data.
        void res.body?.cancel();
        return { error: res.status === 401 || res.status === 403 ? 'auth' : [429, 432, 433].includes(res.status) ? 'rate_limit' : 'server' };
      }
      // The requested result size is bounded, but do not accept an unbounded server body.
      const reader = res.body?.getReader();
      if (!reader) return { error: 'invalid_response' };
      const decoder = new TextDecoder();
      let body = '';
      let size = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 256_000) { await reader.cancel(); return { error: 'invalid_response' }; }
          body += decoder.decode(part.value, { stream: true });
        }
        body += decoder.decode();
      } finally { reader.releaseLock(); }
      signal?.throwIfAborted();
      const json: unknown = JSON.parse(body);
      if (!json || typeof json !== 'object' || !('results' in json) || !Array.isArray(json.results)) return { error: 'invalid_response' };
      const results = webSources(json.results.map((result: unknown) => {
        if (!result || typeof result !== 'object') return null;
        const row = result as Record<string, unknown>;
        return { title: row.title, url: row.url, snippet: row.content };
      }));
      // Invalid entries are ignored; a wholly malformed nonempty response is an error.
      return json.results.length && !results.length ? { error: 'invalid_response' } : { results };
    } catch {
      if (signal?.aborted) signal.throwIfAborted();
      return { error: controller.signal.aborted ? 'timeout' : 'network' };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  } };
}
