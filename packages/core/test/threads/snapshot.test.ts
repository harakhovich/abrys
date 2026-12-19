import { expect, test } from 'bun:test';
import { activeMessages, createChat, regenerate, sendMessage } from '../../src/chats/chatService';
import { openThread } from '../../src/chats/threads';
import { mergeThread } from '../../src/chats/mergeThread';
import { getMessage, insertMessage, listMessages, updateMessage } from '../../src/db/repos/messagesRepo';
import { testCtx, testDb } from '../helpers';

test('the five-message history ends at the clicked message and freezes the parent context', async () => {
  const ctx = testCtx(await testDb());
  ctx.config = { recentMessages: 2 };
  const chat = await createChat(ctx, {});
  for (let i = 1; i <= 8; i++) await insertMessage(ctx.db, {
    id: `m${i}`, threadId: chat.mainThreadId!, parentId: i === 1 ? null : `m${i - 1}`, role: i % 2 ? 'user' : 'assistant', content: `source_${i}`, now: ctx.now().toISOString(),
  });
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'fragment', messageId: 'm6', start: 0, end: 8, text: 'source_6' } });
  const captured = (await listMessages(ctx.db, side.id))[0]!;
  const snapshot = captured.metadata.snapshot as { recent: Array<{ id: string; role: string }> };
  expect(snapshot.recent.map((m) => m.id)).toEqual(['m2', 'm3', 'm4', 'm5', 'm6']);
  expect(snapshot.recent.map((m) => m.role)).toEqual(['assistant', 'user', 'assistant', 'user', 'assistant']);
  // Mutate the parent before the first side question: preparation must use the copy.
  await ctx.db.execute("UPDATE messages SET content='CHANGED_PARENT' WHERE id='m6'");
  for await (const event of sendMessage(ctx, { chatId: chat.id, threadId: side.id, text: 'explain selected text' })) {
    if (event.type === 'error') throw new Error(event.error.message);
  }
  const request = ctx.provider.calls.filter((call) => call.metadata?.task === 'tutor').at(-1)!;
  const seed = request.messages.find((m) => m.content.startsWith('SAVED BRANCH CONTEXT'))!;
  expect(seed.role).toBe('user');
  expect(request.messages[0]?.content).toContain('quoted evidence supplied for context');
  expect(request.messages.at(-1)?.role).toBe('user');
  expect(request.messages.at(-1)?.content).toContain('explain selected text');
  expect(request.messages.at(-1)?.content).not.toContain('source_6');
  expect(seed.content).toContain('PARENT CONVERSATION HISTORY (context only, speakers preserved):');
  expect(seed.content).toContain('assistant:\nsource_2');
  expect(seed.content).toContain('source_6');
  expect(seed.content).not.toContain('source_1');
  expect(ctx.provider.calls.map((call) => call.metadata?.task)).toEqual(['tutor']);
  expect(seed.content).not.toContain('CHANGED_PARENT');
  expect(seed.content).not.toContain('source_7');
  expect(seed.content).not.toContain('source_8');
  expect(await activeMessages(ctx, side.id)).toHaveLength(2);
  const user = (await activeMessages(ctx, side.id))[0]!;
  expect(user.parentId).toBeNull();
  await ctx.db.execute("DELETE FROM messages WHERE id='m6'");
  expect(await getMessage(ctx.db, user.id)).not.toBeNull();
});

test('a short parent needs no network call to capture an immediately usable snapshot', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  await insertMessage(ctx.db, { id: 'source', threadId: chat.mainThreadId!, parentId: null, role: 'assistant', content: 'formula x²', now: ctx.now().toISOString() });
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: 'source' } });
  expect(ctx.provider.calls).toHaveLength(0);
  const records = await listMessages(ctx.db, side.id);
  expect(records).toHaveLength(1);
  expect(records[0]?.kind).toBe('compact_context');
  expect(records[0]?.metadata.ready).toBe(true);
  expect(records[0]?.content).toContain('formula x²');
});

test.each([true, false])('an old branch with ready=%s uses the frozen messages without requesting a summary', async (ready) => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  const now = ctx.now().toISOString();
  await insertMessage(ctx.db, { id: 'condition', threadId: chat.mainThreadId!, parentId: null, role: 'user', content: 'Assume x is positive.', now });
  await insertMessage(ctx.db, { id: 'source', threadId: chat.mainThreadId!, parentId: 'condition', role: 'assistant', content: 'Use x².', now });
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'fragment', messageId: 'source', start: 4, end: 6, text: 'x²' } });
  const [seed] = await listMessages(ctx.db, side.id);
  const metadata = { ...seed!.metadata };
  delete metadata.historyFormat;
  const snapshot = metadata.snapshot as { recent: Array<{ id: string }> };
  await updateMessage(ctx.db, seed!.id, {
    content: ready ? 'OLD GENERATED SUMMARY' : '',
    metadata: {
      ...metadata,
      ready,
      snapshot: { ...snapshot, summary: 'OLD GENERATED SUMMARY', older: snapshot.recent.slice(0, 1), recent: snapshot.recent.slice(1) },
    },
  });
  await insertMessage(ctx.db, {
    id: 'legacy-checkpoint', threadId: side.id, parentId: null, role: 'assistant', kind: 'compact_context',
    content: 'OLD GENERATED SUMMARY', now,
    metadata: { origin: 'compaction', schemaVersion: 1, ready: true, contextRevision: 0, coveredThroughHistorySeq: 0, coveredThroughMessageId: null },
  });
  for await (const event of sendMessage(ctx, { chatId: chat.id, threadId: side.id, text: 'Why square x?' })) {
    if (event.type === 'error') throw new Error(event.error.message);
  }
  expect(ctx.provider.calls.map((call) => call.metadata?.task)).toEqual(['tutor']);
  const prefix = ctx.provider.calls[0]?.messages.find((m) => m.content.startsWith('SAVED BRANCH CONTEXT'))?.content;
  expect(prefix).toContain('Assume x is positive.');
  expect(prefix).toContain('x²');
  expect(ctx.provider.calls[0]?.messages.some((m) => m.content.includes('OLD GENERATED SUMMARY'))).toBe(false);
});

test('a side question about a selection fits without the oversized parent reply', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  const now = ctx.now().toISOString();
  const source = `x² ${'Long background passage. '.repeat(1600)}`;
  await insertMessage(ctx.db, { id: 'condition', threadId: chat.mainThreadId!, parentId: null, role: 'user', content: 'Assume x is positive.', pinnedContext: true, now });
  await insertMessage(ctx.db, { id: 'source', threadId: chat.mainThreadId!, parentId: 'condition', role: 'assistant', content: source, now });
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'fragment', messageId: 'source', start: 0, end: 2, text: 'x²' } });
  let completed = false;
  for await (const event of sendMessage(ctx, { chatId: chat.id, threadId: side.id, text: 'Why square x?' })) {
    if (event.type === 'error') throw new Error(`${event.error.code}: ${event.error.message}`);
    if (event.type === 'done') completed = true;
  }
  expect(completed).toBe(true);
  const request = ctx.provider.calls.filter((call) => call.metadata?.task === 'tutor').at(-1)!;
  const prefix = request.messages.find((m) => m.content.startsWith('SAVED BRANCH CONTEXT'))!.content;
  expect(prefix).toContain('DISCUSSION FOCUS — SELECTED TEXT:\nassistant:\nx²');
  expect(prefix).toContain('Assume x is positive.');
  expect(prefix).not.toContain('Long background passage.');
  const saved = (await listMessages(ctx.db, side.id)).find((m) => m.metadata.origin === 'branch');
  expect(saved?.metadata.sourceMessageText).toBe(source);
  const whole = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: 'source' } });
  const errors = [];
  for await (const event of sendMessage(ctx, { chatId: chat.id, threadId: whole.id, text: 'Explain this' })) {
    if (event.type === 'error') errors.push(event.error.code);
  }
  expect(errors).toEqual(['context_length']);
  expect(ctx.provider.calls.filter((call) => call.metadata?.task === 'tutor')).toHaveLength(1);
});

test('retrying failed side-history compaction uses the original question and the fitted branch context', async () => {
  const ctx = testCtx(await testDb());
  ctx.config = { recentMessages: 1 };
  const chat = await createChat(ctx, {});
  const now = ctx.now().toISOString();
  const source = `x² ${'Long parent answer. '.repeat(2000)}`;
  await insertMessage(ctx.db, { id: 'source', threadId: chat.mainThreadId!, parentId: null, role: 'assistant', content: source, now });
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'fragment', messageId: 'source', start: 0, end: 2, text: 'x²' } });
  const earlier = 'Earlier side discussion. '.repeat(760);
  const recent = 'Recent calculation. '.repeat(650);
  await insertMessage(ctx.db, { id: 'older', threadId: side.id, parentId: null, role: 'user', content: earlier, now });
  await insertMessage(ctx.db, { id: 'recent', threadId: side.id, parentId: 'older', role: 'assistant', content: recent, now });
  const original = ctx.provider.chat.bind(ctx.provider);
  ctx.provider.chat = async function* (request) {
    if (request.metadata?.task === 'compact') yield { type: 'done', finishReason: 'length' };
    else yield* original(request);
  };
  const errors = [];
  let failedReplyId = '';
  for await (const event of sendMessage(ctx, { chatId: chat.id, threadId: side.id, text: 'Why square x?' })) {
    if (event.type === 'started') failedReplyId = event.assistantMessageId;
    if (event.type === 'error') errors.push(event.error.code);
  }
  expect(errors).toEqual(['server']);
  expect((await getMessage(ctx.db, failedReplyId))?.status).toBe('error');
  expect(ctx.provider.calls).toHaveLength(0);

  ctx.provider.chat = original;
  let completed = false;
  for await (const event of regenerate(ctx, { messageId: failedReplyId })) {
    if (event.type === 'error') throw new Error(event.error.message);
    if (event.type === 'done') completed = true;
  }
  expect(completed).toBe(true);
  const summaryInput = ctx.provider.calls.find((call) => call.metadata?.task === 'compact')?.messages.at(-1)?.content;
  expect(summaryInput).toContain(earlier);
  expect(summaryInput).not.toContain('Long parent answer.');
  const request = ctx.provider.calls.find((call) => call.metadata?.task === 'tutor')!;
  expect(request.messages.find((m) => m.role === 'user' && m.content.startsWith('SAVED BRANCH CONTEXT'))?.content).toContain('x²');
  expect(request.messages.some((m) => m.content === recent)).toBe(true);
  expect(request.messages.at(-1)?.content).toContain('Why square x?');
  expect((await activeMessages(ctx, side.id)).filter((m) => m.role === 'user' && m.content === 'Why square x?')).toHaveLength(1);
});

test('a recent Merge is inherited in the parent history block', async () => {
  const ctx = testCtx(await testDb());
  ctx.config = { recentMessages: 1 };
  const chat = await createChat(ctx, {});
  await insertMessage(ctx.db, { id: 'first', threadId: chat.mainThreadId!, parentId: null, role: 'assistant', content: 'original', now: ctx.now().toISOString() });
  const firstSide = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: 'first' } });
  for await (const event of sendMessage(ctx, { chatId: chat.id, threadId: firstSide.id, text: 'GAP_MERGE_FACT' })) {
    if (event.type === 'error') throw new Error(event.error.message);
  }
  const merged = await mergeThread(ctx, firstSide.id);
  await insertMessage(ctx.db, { id: 'next', threadId: chat.mainThreadId!, parentId: 'first', role: 'user', content: 'next topic', now: ctx.now().toISOString() });
  const nextSide = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: 'next' } });
  const seed = (await listMessages(ctx.db, nextSide.id))[0]!;
  const snapshot = seed.metadata.snapshot as { recent: Array<{ id: string }> };
  expect(snapshot.recent.some((m) => m.id === merged.id)).toBe(true);
  for await (const event of sendMessage(ctx, { chatId: chat.id, threadId: nextSide.id, text: 'clarify' })) {
    if (event.type === 'error') throw new Error(event.error.message);
  }
  const request = ctx.provider.calls.filter((call) => call.metadata?.task === 'tutor').at(-1)!;
  expect(request.messages.map((m) => m.content).join('\n')).toContain('GAP_MERGE_FACT');
});
