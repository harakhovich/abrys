import { expect, test } from 'bun:test';
import { chatWithSearch, type SearchChunk } from '../../src/web/chatWithSearch';
import { MockProvider } from '../../src/llm/mock';
import { DEFAULT_CAPS } from '../../src/llm/azureOpenAI';
import type { ChatRequest, ToolCall } from '../../src/llm/types';
import type { WebSearch, WebSearchResult } from '../../src/web/search';

const request: ChatRequest = { model: 'm', messages: [{ role: 'user', content: 'Find public docs' }] };
const call = (id: string, name = 'web_search', args = '{"query":" docs "}'): ToolCall => ({ id, name, arguments: args });
const source = { title: 'Docs', url: 'https://example.com/docs', snippet: 'untrusted snippet' };

async function collect(provider: MockProvider, search?: WebSearch, signal?: AbortSignal) {
  const events: SearchChunk[] = [];
  for await (const ev of chatWithSearch(provider, { ...request, ...(signal ? { signal } : {}) }, search)) events.push(ev);
  return events;
}
function scripted(calls: ToolCall[]) {
  const provider = new MockProvider();
  provider.capabilities = () => ({ ...DEFAULT_CAPS, tools: true });
  const seen: ChatRequest[] = [];
  provider.chat = async function* (req) {
    seen.push(req);
    if (seen.length === 1) {
      for (const c of calls) yield { type: 'tool_call', call: c };
      yield { type: 'done', finishReason: 'tool_calls' };
    } else { yield { type: 'delta', text: 'Answer' }; yield { type: 'done', finishReason: 'stop' }; }
  };
  return { provider, seen };
}

test('a tool exchange can use window left without an API output limit', async () => {
  const provider = new MockProvider();
  provider.capabilities = () => ({ ...DEFAULT_CAPS, tools: true, contextWindow: 1000, maxOutputTokens: 400 });
  provider.chat = async function* (req) {
    if (!req.messages.some((m) => m.role === 'tool')) {
      yield { type: 'tool_call', call: call('a') };
      yield { type: 'done', finishReason: 'tool_calls' };
    } else {
      yield { type: 'delta', text: 'Answer' };
      yield { type: 'done', finishReason: 'stop' };
    }
  };
  const events: SearchChunk[] = [];
  for await (const event of chatWithSearch(provider, { model: 'm', messages: [{ role: 'user', content: 'a'.repeat(1400) }] }, { async search() { return { results: [source] }; } })) events.push(event);
  expect(events.some((event) => event.type === 'error')).toBe(false);
  expect(events.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
});

test('no tool call means no search, while usage and ordinary streaming remain intact', async () => {
  const provider = new MockProvider();
  let searched = false;
  const events = await collect(provider, { async search() { searched = true; return { results: [] }; } });
  expect(searched).toBe(false);
  expect(events.some((e) => e.type === 'delta')).toBe(true);
  expect(events.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
});

test('invalid args and unknown actions return matched error results without any network access', async () => {
  const { provider, seen } = scripted([call('a', 'read_secret'), call('b', 'web_search', '{"query":" "}'), call('c', 'web_search', '{"query":"q","history":"private"}')]);
  let hits = 0;
  await collect(provider, { async search() { hits++; return { results: [] }; } });
  expect(hits).toBe(0);
  expect(seen[1]?.messages.filter((m) => m.role === 'tool')).toEqual(['a', 'b', 'c'].map((id) => ({ role: 'tool', toolCallId: id, content: '{"error":"invalid_call"}' })));
});

test('search failures and empty results reach the model as distinct tool results', async () => {
  const results: WebSearchResult[] = [{ results: [] }, { error: 'rate_limit' }, { error: 'timeout' }];
  for (const result of results) {
    const { provider, seen } = scripted([call('a')]);
    const events = await collect(provider, { async search() { return result; } });
    expect(seen[1]?.messages.at(-1)?.content).toBe(JSON.stringify(result));
    expect(events.find((e) => e.type === 'search_notice')).toEqual({ type: 'search_notice', notice: 'error' in result ? result.error : 'empty' });
    expect(events.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
  }
});

test('three-call budget disables further calls and bounds a model that keeps requesting tools', async () => {
  const provider = new MockProvider();
  provider.capabilities = () => ({ ...DEFAULT_CAPS, tools: true });
  const choices: Array<ChatRequest['toolChoice']> = [];
  provider.chat = async function* (req) {
    choices.push(req.toolChoice);
    yield { type: 'tool_call', call: call(`call-${choices.length}`) };
    yield { type: 'done', finishReason: 'tool_calls' };
  };
  let hits = 0;
  const events = await collect(provider, { async search() { hits++; return { results: [source] }; } });
  expect(hits).toBe(3);
  expect(choices).toEqual(['auto', 'auto', 'auto', 'none']);
  expect(events.at(-1)?.type).toBe('error');
});

test('repeated tool call IDs are rejected before executing them twice', async () => {
  const { provider } = scripted([call('duplicate'), call('duplicate')]);
  let hits = 0;
  const events = await collect(provider, { async search() { hits++; return { results: [] }; } });
  expect(hits).toBe(0);
  expect(events.at(-1)?.type).toBe('error');
});

test('a late search response after Stop cannot reach the model or published sources', async () => {
  const { provider, seen } = scripted([call('a')]);
  const ctrl = new AbortController();
  const events = await collect(provider, { async search(_query, signal) {
    expect(signal).toBe(ctrl.signal);
    ctrl.abort();
    return { results: [source] };
  } }, ctrl.signal);
  expect(seen).toHaveLength(1);
  expect(events.some((ev) => ev.type === 'sources')).toBe(false);
  expect(events.at(-1)).toEqual({ type: 'done', finishReason: 'abort' });
});

test('Stop before and during the final LLM request discards late deltas', async () => {
  const first = scripted([call('a')]);
  const before = new AbortController(); before.abort();
  expect((await collect(first.provider, undefined, before.signal)).at(-1)).toEqual({ type: 'done', finishReason: 'abort' });
  expect(first.seen).toHaveLength(0);
  const ctrl = new AbortController();
  const { provider } = scripted([call('a')]);
  const original = provider.chat.bind(provider);
  provider.chat = async function* (req) {
    if (req.messages.some((m) => m.role === 'tool')) ctrl.abort();
    yield* original(req);
  };
  const events = await collect(provider, { async search() { return { results: [source] }; } }, ctrl.signal);
  expect(events.some((ev) => ev.type === 'delta')).toBe(false);
  expect(events.at(-1)).toEqual({ type: 'done', finishReason: 'abort' });
});

test('book tools report search and page-reading phases in execution order', async () => {
  const provider = new MockProvider();
  provider.capabilities = () => ({ ...DEFAULT_CAPS, tools: true });
  const calls: ToolCall[] = [
    { id: 'search', name: 'search_document', arguments: '{"query":"terms"}' },
    { id: 'pages', name: 'read_pages', arguments: '{"from":1,"to":1}' },
  ];
  let rounds = 0;
  provider.chat = async function* () {
    rounds++;
    if (rounds === 1) {
      for (const call of calls) yield { type: 'tool_call', call };
      yield { type: 'done', finishReason: 'tool_calls' };
    } else {
      yield { type: 'delta', text: 'Answer' };
      yield { type: 'done', finishReason: 'stop' };
    }
  };
  const events: SearchChunk[] = [];
  for await (const event of chatWithSearch(
    provider,
    request,
    undefined,
    async () => 'book result',
    [
      { name: 'search_document', description: 'search', parameters: { type: 'object' } },
      { name: 'read_pages', description: 'read', parameters: { type: 'object' } },
    ],
  )) events.push(event);
  expect(events.flatMap((event) => event.type === 'phase' && event.phase ? [event.phase] : [])).toEqual([
    'searching_document', 'reading_document', 'generating',
  ]);
});

test('book phase is not emitted for a tool beyond the budget', async () => {
  const provider = new MockProvider();
  provider.capabilities = () => ({ ...DEFAULT_CAPS, tools: true });
  let rounds = 0;
  provider.chat = async function* () {
    rounds++;
    yield { type: 'tool_call', call: { id: `call-${rounds}`, name: 'read_pages', arguments: '{"from":1,"to":1}' } };
    yield { type: 'done', finishReason: 'tool_calls' };
  };
  const events: SearchChunk[] = [];
  for await (const event of chatWithSearch(
    provider,
    request,
    undefined,
    async () => 'book result',
    [{ name: 'read_pages', description: 'read', parameters: { type: 'object' } }],
  )) events.push(event);
  expect(events.filter((event) => event.type === 'phase' && event.phase === 'reading_document')).toHaveLength(4);
  expect(events.at(-1)?.type).toBe('error');
});

test('book phase is not emitted when the executor budget is too small', async () => {
  const provider = new MockProvider();
  provider.capabilities = () => ({ ...DEFAULT_CAPS, tools: true, contextWindow: 1100 });
  provider.chat = async function* () {
    yield { type: 'tool_call', call: { id: 'low-budget', name: 'search_document', arguments: '{"query":"terms"}' } };
    yield { type: 'done', finishReason: 'tool_calls' };
  };
  let executions = 0;
  const events: SearchChunk[] = [];
  for await (const event of chatWithSearch(
    provider,
    { ...request, messages: [{ role: 'user', content: 'x'.repeat(2800) }] },
    undefined,
    async () => { executions++; return 'should not execute'; },
    [{ name: 'search_document', description: 'search', parameters: { type: 'object' } }],
  )) events.push(event);
  expect(executions).toBe(0);
  expect(events.some((event) => event.type === 'phase' && event.phase !== null)).toBe(false);
  expect(events.at(-1)?.type).toBe('error');
});

test('reads only the user URL without search and keeps page text out of source metadata', async () => {
  const { pageReader } = await import('../../src/web/readUrl');
  const visits: string[] = [];
  const reader = pageReader('Read [this](https://example.org/docs).', async (url) => {
    visits.push(url);
    return { title: 'Docs', content: 'Private page body'.repeat(10000) };
  });
  const { provider, seen } = scripted([
    call('bad', 'read_url', '{"url":"https://example.org/other"}'),
    call('ok', 'read_url', '{"url":"https://example.org/docs"}'),
  ]);
  const events: SearchChunk[] = [];
  for await (const event of chatWithSearch(provider, request, undefined, undefined, undefined, undefined, undefined, reader)) events.push(event);
  expect(visits).toEqual(['https://example.org/docs']);
  expect(seen[0]?.tools?.map(t => t.name)).toEqual(['read_url']);
  expect(seen[1]?.messages.at(-2)?.content).toContain('invalid_call');
  expect(seen[1]?.messages.at(-1)?.content).toContain('"truncated":true');
  expect(events).toContainEqual({ type: 'phase', phase: 'reading_page' });
  expect(events).toContainEqual({ type: 'sources', sources: [{ title: 'Docs', url: 'https://example.org/docs', snippet: '' }] });
});

test('page reads require a link and return format errors without a source', async () => {
  const { pageReader, readUrl } = await import('../../src/web/readUrl');
  const read = async () => ({ error: 'unsupported_format' });
  expect(pageReader('No URL', read)).toBeUndefined();
  expect(pageReader('file:///docs', read)).toBeUndefined();
  const url = 'https://example.org/wiki/Test_(example)';
  const reader = pageReader(`[link](${url})`, read);
  if (!reader) throw new Error('Missing reader');
  expect(await readUrl(reader, JSON.stringify({ url }), 500)).toEqual({ error: 'unsupported_format' });
  expect(await readUrl(reader, '{', 500)).toEqual({ error: 'invalid_call' });
});
