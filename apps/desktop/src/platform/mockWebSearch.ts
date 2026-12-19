import type { WebSearch } from '@abrys/core';

/** Offline search fixture for the existing browser practice/demo mode. */
export const mockWebSearch: WebSearch = { async search(query, signal) {
  await new Promise<void>((resolve) => {
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve(); };
    const timer = setTimeout(finish, query.includes('slow') ? 6000 : 1200);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
  });
  signal?.throwIfAborted();
  if (query.includes('error')) return { error: 'rate_limit' };
  return { results: query.includes('empty') ? [] : [{ title: 'Example documentation', url: 'https://example.com/docs', snippet: 'A public search snippet for the requested topic.' }] };
} };
