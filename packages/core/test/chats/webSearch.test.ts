import { expect, test } from 'bun:test';
import { createChat, createProject, sendMessage, listMessages } from '../../src/chats/chatService';
import { setSetting } from '../../src/db/repos/settingsRepo';
import { MOCK_CAPS } from '../../src/llm/mock';
import type { ChatRequest, LLMProvider } from '../../src/llm/types';
import { ingestMaterial, resumeIndexQueue } from '../../src/materials/ingest';
import { readerFor } from '../../src/materials/reader';
import { testCtx, testDb } from '../helpers';

test('chat executes web_search and returns its result to the chosen model with matching call ID', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const calls: ChatRequest[] = [];
  const queries: string[] = [];
  ctx.provider.capabilities = () => ({ ...MOCK_CAPS, tools: true });
  ctx.provider.chat = async function* (request) {
    calls.push(request);
    if (!request.messages.some((m) => m.role === 'tool')) {
      yield { type: 'tool_call', call: { id: 'find-1', name: 'web_search', arguments: '{"query":"latest docs"}' } };
      yield { type: 'done', finishReason: 'tool_calls', reasoningContent: 'Need a public source.' };
    } else {
      yield { type: 'delta', text: 'See [Docs](https://example.com/docs).' };
      yield { type: 'done', finishReason: 'stop' };
    }
  };
  ctx.webSearch = { async search(query: string) {
    queries.push(query);
    return { results: [{ title: 'Docs', url: 'https://example.com/docs', snippet: 'Current docs' }] };
  } };
  await setSetting(db, 'search.enabled', true);
  const chat = await createChat(ctx, {});
  const events = [];
  for await (const event of sendMessage(ctx, { chatId: chat.id, text: 'Find current docs' })) events.push(event);
  expect(queries).toEqual(['latest docs']);
  expect(calls[1]?.messages.at(-2)).toMatchObject({ role: 'assistant', reasoningContent: 'Need a public source.' });
  expect(calls[1]?.messages.at(-1)).toEqual({ role: 'tool', toolCallId: 'find-1', content: JSON.stringify({ results: [{ title: 'Docs', url: 'https://example.com/docs', snippet: 'Current docs' }] }) });
  expect(events.some((e) => e.type === 'delta')).toBe(true);
  const answer = (await listMessages(db, chat.mainThreadId!)).at(-1)!;
  expect(answer.content).toContain('https://example.com/docs');
  expect(answer.status).toBe('complete');
  expect(answer.content).not.toContain('Need a public source.');
  expect(answer.metadata.webSources).toEqual([{ title: 'Docs', url: 'https://example.com/docs', snippet: 'Current docs' }]);
});

test('search-disabled and models without tools keep ordinary chat without Tavily access', async () => {
  const ctx = testCtx(await testDb());
  let hits = 0;
  ctx.webSearch = { async search() { hits++; return { results: [] }; } };
  for (const enabled of [false, true]) {
    await setSetting(ctx.db, 'search.enabled', enabled);
    const chat = await createChat(ctx, {});
    const events = [];
    for await (const e of sendMessage(ctx, { chatId: chat.id, text: 'hello' })) events.push(e);
    expect(events.some((e) => e.type === 'search_notice' && e.notice === 'unsupported')).toBe(enabled);
    expect((await listMessages(ctx.db, chat.mainThreadId!)).at(-1)?.content).toContain('Echo:');
    expect(ctx.provider.calls.at(-1)?.tools).toBeUndefined();
  }
  expect(hits).toBe(0);
});

test('a whole-book chat without book tools answers from context without pre-search', async () => {
  const ctx = testCtx(await testDb(), { tools: false });
  const project = await createProject(ctx, { title: 'Indexed' });
  const { id: materialId } = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'book.txt', bytes: new TextEncoder().encode('Indexed book evidence.') },
  });
  await resumeIndexQueue(ctx);
  expect(await ctx.db.select('SELECT chunk_id FROM chunk_vectors')).not.toHaveLength(0);
  const chat = await readerFor(ctx, project.id, materialId).startChat();
  let probes = 0;
  const provider: LLMProvider = ctx.provider;
  provider.testToolSupport = async () => { probes++; return false; };
  const select = ctx.db.select.bind(ctx.db);
  let lookups = 0;
  ctx.db.select = async <T>(sql: string, params?: Parameters<typeof select>[1]) => {
    if (/chunks_fts|chunk_vectors/i.test(sql)) lookups++;
    return select<T>(sql, params);
  };
  const events = [];
  for await (const event of sendMessage(ctx, { chatId: chat.id, text: 'What supports indexed book evidence?' })) events.push(event);
  const answer = (await listMessages(ctx.db, chat.mainThreadId!)).at(-1)!;
  expect(events).toContainEqual({ type: 'search_notice', notice: 'book_tools_unavailable' });
  expect(answer.metadata.searchNotices).toEqual(['book_tools_unavailable']);
  expect(answer.content).toContain('Echo:');
  expect(probes).toBe(1);
  expect(lookups).toBe(0);
  expect(ctx.provider.calls.at(-1)?.tools).toBeUndefined();
  expect(ctx.provider.calls.at(-1)?.messages.some((message) => message.content.includes('search_document'))).toBe(false);
});

test('side-chat search sources remain attached only to its own saved answer', async () => {
  const { openThread } = await import('../../src/chats/threads');
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  for await (const _ of sendMessage(ctx, { chatId: chat.id, text: 'anchor' })) { /* consume */ }
  const anchor = (await listMessages(ctx.db, chat.mainThreadId!)).at(-1)!;
  const thread = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor.id } });
  ctx.provider.capabilities = () => ({ ...MOCK_CAPS, tools: true });
  ctx.provider.chat = async function* (req) {
    if (!req.messages.some((m) => m.role === 'tool')) {
      yield { type: 'tool_call', call: { id: 'side-call', name: 'web_search', arguments: '{"query":"side topic"}' } };
      yield { type: 'done', finishReason: 'tool_calls' };
    } else { yield { type: 'delta', text: 'Side answer' }; yield { type: 'done', finishReason: 'stop' }; }
  };
  ctx.webSearch = { async search() { return { results: [{ title: 'Side docs', url: 'https://example.com/side', snippet: 'side-only' }] }; } };
  await setSetting(ctx.db, 'search.enabled', true);
  for await (const _ of sendMessage(ctx, { chatId: chat.id, threadId: thread.id, text: 'find side docs' })) { /* consume */ }
  expect((await listMessages(ctx.db, thread.id)).at(-1)?.metadata.webSources).toEqual([{ title: 'Side docs', url: 'https://example.com/side', snippet: 'side-only' }]);
  expect((await listMessages(ctx.db, chat.mainThreadId!)).at(-1)?.metadata.webSources).toBeUndefined();
});

test('the model can use the web for current facts and keep book citations in a book chat', async () => {
  const ctx = testCtx(await testDb(), { tools: true });
  const project = await createProject(ctx, { title: 'Field notes' });
  const { id } = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'notes.txt', bytes: new TextEncoder().encode('The book records that seals return at dusk.') },
  });
  const chat = await readerFor(ctx, project.id, id).startChat();
  await setSetting(ctx.db, 'search.enabled', true);
  const queries: string[] = [];
  ctx.webSearch = { async search(query) {
    queries.push(query);
    return { results: [{ title: 'Survey', url: 'https://example.com/survey', snippet: 'Recent survey data.' }] };
  } };
  const requests: ChatRequest[] = [];
  ctx.provider.chat = async function* (request) {
    requests.push(request);
    const question = request.messages.findLast((message) => message.role === 'user')?.content ?? '';
    if (!question.includes('Are seals still returning to this coast today?')) {
      yield { type: 'delta', text: 'Book answer.' };
      yield { type: 'done', finishReason: 'stop' };
    } else if (request.messages.at(-1)?.role !== 'tool') {
      yield { type: 'tool_call', call: { id: 'book', name: 'search_document', arguments: '{"query":"seals","mode":"keyword"}' } };
      yield { type: 'tool_call', call: { id: 'web', name: 'web_search', arguments: '{"query":"seal survey"}' } };
      yield { type: 'done', finishReason: 'tool_calls' };
    } else {
      yield { type: 'delta', text: 'The book says dusk [S100]. See the [survey](https://example.com/survey).' };
      yield { type: 'done', finishReason: 'stop' };
    }
  };

  for (const text of ['What does the book say about the internet?', 'Не проверяй в интернете.']) {
    for await (const _ of sendMessage(ctx, { chatId: chat.id, text })) { /* consume */ }
  }
  expect(requests.map((request) => request.tools?.map((tool) => tool.name))).toEqual([
    ['read_pages', 'search_document', 'web_search'], ['read_pages', 'search_document', 'web_search'],
  ]);
  expect(requests[0]?.messages.some((message) => message.content.includes('Treat the current book as the primary source'))).toBe(true);
  expect(requests[0]?.messages.some((message) => message.content.includes('Use web_search when the question needs current facts'))).toBe(true);
  expect(queries).toEqual([]);

  for await (const _ of sendMessage(ctx, { chatId: chat.id, text: 'Are seals still returning to this coast today?' })) { /* consume */ }
  expect(queries).toEqual(['seal survey']);
  const results = requests.at(-1)?.messages.filter((message) => message.role === 'tool');
  expect(results).toHaveLength(2);
  expect(results?.[0]?.content).toContain('seals return at dusk');
  expect(results?.[1]?.content).toContain('https://example.com/survey');
  const answer = (await listMessages(ctx.db, chat.mainThreadId!)).at(-1)!;
  expect(answer.content).toContain('[S100]');
  expect(answer.metadata.webSources).toEqual([{ title: 'Survey', url: 'https://example.com/survey', snippet: 'Recent survey data.' }]);
});

test('main and side chats read a supplied link without a search key', async () => {
  const { openThread } = await import('../../src/chats/threads');
  const ctx = testCtx(await testDb(), { tools: true });
  const chat = await createChat(ctx, {});
  const url = 'https://example.org/article';
  ctx.readPage = async () => ({ title: 'Article', content: 'Extracted text' });
  ctx.provider.chat = async function* (request) {
    const last = request.messages.at(-1);
    if (last?.role !== 'tool') {
      expect(request.tools?.some(tool => tool.name === 'read_url')).toBe(true);
      yield { type: 'tool_call', call: { id: 'page', name: 'read_url', arguments: JSON.stringify({ url }) } };
      yield { type: 'done', finishReason: 'tool_calls' };
    } else {
      expect(last.content).toContain('Extracted text');
      yield { type: 'delta', text: 'Article summary' };
      yield { type: 'done', finishReason: 'stop' };
    }
  };
  async function ask(threadId: string) {
    const events = [];
    for await (const event of sendMessage(ctx, { chatId: chat.id, threadId, text: `Summarize ${url}` })) events.push(event);
    expect(events).toContainEqual({ type: 'phase', phase: 'reading_page' });
    const answer = (await listMessages(ctx.db, threadId)).at(-1)!;
    expect(answer.content).toBe('Article summary');
    expect(answer.metadata.webSources).toEqual([{ url, title: 'Article', snippet: '' }]);
    return answer.id;
  }
  const messageId = await ask(chat.mainThreadId!);
  const thread = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId } });
  await ask(thread.id);
});
