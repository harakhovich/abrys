import { expect, test } from 'bun:test';
import { createChat, sendMessage } from '../../src/chats/chatService';
import { listChats } from '../../src/db/repos/chatsRepo';
import { closeThread, deleteThread, listThreads, markChatRead, markThreadRead, openThread, summaryQueue } from '../../src/chats/threads';
import { mergeThread } from '../../src/chats/mergeThread';
import { buildTurnContext } from '../../src/context/buildTurn';
import { getMessage } from '../../src/db/repos/messagesRepo';
import { getThread } from '../../src/db/repos/threadsRepo';
import type { ProviderRegistry } from '../../src/llm/registry';
import type { LLMProvider } from '../../src/llm/types';
import { MOCK_CAPS } from '../../src/llm/mock';
import { testCtx, testDb } from '../helpers';

test('thread context invariants: isolation, quoted source, selection focus and nested snapshots', async () => {
  const ctx = testCtx(await testDb(), { embedding: false });
  const chat = await createChat(ctx, { title: 'Groups' });
  let anchor = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, text: 'What is a group?' })) {
    if (ev.type === 'done') anchor = ev.messageId;
  }
  const anchorMessage = await getMessage(ctx.db, anchor);
  const a = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor }, kind: 'clarify' });
  const b = await openThread(ctx, {
    chatId: chat.id,
    anchor: { type: 'fragment', messageId: anchor, start: 0, end: 4, text: anchorMessage!.content.slice(0, 4) },
    kind: 'example',
  });
  const caps = MOCK_CAPS;
  const left = await buildTurnContext(ctx, { threadId: a.id, userText: 'Why closed?', caps, maxOutputTokens: 200, pathStartId: anchor });
  const right = await buildTurnContext(ctx, { threadId: b.id, userText: 'An example?', caps, maxOutputTokens: 200, pathStartId: anchor });

  expect(left.messages[0]).toEqual(right.messages[0]);
  const leftSource = left.messages.find((m) => m.content.startsWith('SAVED BRANCH CONTEXT'));
  const rightSource = right.messages.find((m) => m.content.startsWith('SAVED BRANCH CONTEXT'));
  expect(leftSource?.role).toBe('user');
  expect(leftSource?.content).toContain(anchorMessage!.content);
  expect(rightSource?.role).toBe('user');
  expect(rightSource?.content).toContain('SELECTED TEXT:');

  const leftText = left.messages.map((m) => m.content).join('\n');
  expect(leftText.includes('An example?')).toBe(false);
  expect(right.messages.some((m) => m.role === 'user' && m.content.includes(anchorMessage!.content.slice(0, 4)))).toBe(true);
  expect(right.messages.at(-1)?.content).not.toContain('FOCUS FRAGMENT');
  expect(right.messages.filter((m) => m.content.startsWith('SAVED BRANCH CONTEXT'))).toHaveLength(1);

  let sideAssistant = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, threadId: a.id, text: 'Is identity required?' })) {
    if (ev.type === 'done') sideAssistant = ev.messageId;
  }
  const nested = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: sideAssistant }, kind: 'rigor' });
  const deep = await buildTurnContext(ctx, {
    threadId: nested.id,
    userText: 'Prove it',
    caps,
    maxOutputTokens: 200,
    pathStartId: sideAssistant,
  });
  const blob = deep.messages.map((m) => m.content).join('\n');
  expect(blob.includes(anchorMessage!.content)).toBe(true);
  expect(blob.includes('Is identity required?')).toBe(true);
  expect(deep.messages.at(-1)?.content.startsWith('FOCUS:') || deep.messages.at(-1)?.content.includes('LEARNER:')).toBe(true);
});

test('many threads share one message; replies and unread counts update; summary stays within 280', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  let anchor = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, text: 'State the theorem' })) {
    if (ev.type === 'done') anchor = ev.messageId;
  }
  const first = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor } });
  const second = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor } });
  expect(await listThreads(ctx, anchor)).toHaveLength(2);
  for await (const ev of sendMessage(ctx, { chatId: chat.id, threadId: first.id, text: 'A short follow-up' })) {
    if (ev.type === 'error') throw new Error(ev.error.message);
  }
  const updated = await getThread(ctx.db, first.id);
  expect(updated?.replyCount).toBe(1);
  expect(updated?.unreadCount).toBe(1);
  const chatWithUnread = (await listChats(ctx.db)).find((row) => row.id === chat.id);
  expect(chatWithUnread?.unreadCount).toBe(1);
  await markChatRead(ctx, chat.id);
  const chatRead = (await listChats(ctx.db)).find((row) => row.id === chat.id);
  expect(chatRead?.unreadCount).toBe(0);
  expect((await getThread(ctx.db, first.id))?.unreadCount).toBe(1);
  await markThreadRead(ctx, first.id);
  expect((await getThread(ctx.db, first.id))?.unreadCount).toBe(0);
  const closed = await closeThread(ctx, first.id);
  expect(closed.summary && closed.summary.length <= 280).toBe(true);
  expect(second.id).not.toBe(first.id);
});

test('deleting a side thread removes descendants and its merged summaries from the main chat', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, { title: 'Deletion' });
  let anchor = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, text: 'Delete this thread' })) {
    if (ev.type === 'done') anchor = ev.messageId;
  }
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor } });
  let sideReply = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, threadId: side.id, text: 'Side question' })) {
    if (ev.type === 'done') sideReply = ev.messageId;
  }
  const nested = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: sideReply } });
  await mergeThread(ctx, side.id);
  const revisionBefore = (await ctx.db.select<{ context_revision: number }>('SELECT context_revision FROM threads WHERE id = $1', [chat.mainThreadId!]))[0]?.context_revision ?? 0;
  await deleteThread(ctx, side.id);

  expect(await getThread(ctx.db, side.id)).toBeNull();
  expect(await getThread(ctx.db, nested.id)).toBeNull();
  const revisionAfter = (await ctx.db.select<{ context_revision: number }>('SELECT context_revision FROM threads WHERE id = $1', [chat.mainThreadId!]))[0]?.context_revision;
  expect(revisionAfter).toBe(revisionBefore + 1);
  const summaries = await ctx.db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM messages WHERE thread_id = $1 AND kind = 'branch_merge'",
    [chat.mainThreadId!],
  );
  expect(summaries[0]?.n ?? 0).toBe(0);
  await expect(deleteThread(ctx, chat.mainThreadId!)).rejects.toThrow('main thread cannot be deleted');
});

test('summary is queued when the fast model cannot be reached', async () => {
  const ctx = testCtx(await testDb());
  const failing: LLMProvider = {
    id: 'down',
    kind: 'mock',
    capabilities: () => MOCK_CAPS,
    async listModels() {
      return [];
    },
    async *chat() {
      yield { type: 'error', error: { code: 'network', message: 'offline', retryable: true } };
    },
    async testConnection() {
      return { ok: false, latencyMs: 0, error: { code: 'network', message: 'offline', retryable: true } };
    },
  };
  const registry: ProviderRegistry = {
    get: () => failing,
    async resolve(role) {
      return { provider: failing, model: 'x', params: {}, caps: MOCK_CAPS, role };
    },
    async embedding() {
      return null;
    },
    async reload() {},
    async list() {
      return [];
    },
  };
  ctx.providers = registry;
  const chat = await createChat(ctx, {});
  let anchor = '';
  // send will fail too — open a thread against a manually inserted message instead
  const threadId = chat.mainThreadId!;
  await ctx.db.execute(
    `INSERT INTO messages (id, thread_id, role, content, status, created_at) VALUES ('anchor',$1,'assistant','stored answer','complete',$2)`,
    [threadId, ctx.now().toISOString()],
  );
  anchor = 'anchor';
  const thread = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor } });
  const closed = await closeThread(ctx, thread.id);
  expect(closed.summary).toBeNull();
  expect(await summaryQueue(ctx)).toContain(thread.id);
});
