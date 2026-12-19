import { expect, test } from 'bun:test';
import { createChat, activeMessages, sendMessage } from '../../src/chats/chatService';
import { openThread, closeThread } from '../../src/chats/threads';
import { insertMessage, lastActiveMessage, recoverStreaming } from '../../src/db/repos/messagesRepo';
import { buildTurnContext } from '../../src/context/buildTurn';
import { readContextConfig } from '../../src/context/config';
import { setSetting } from '../../src/db/repos/settingsRepo';
import { MOCK_CAPS } from '../../src/llm/mock';
import { testCtx, testDb } from '../helpers';

test('context config defaults and accepts only positive whole numbers', () => {
  expect(readContextConfig({}).recentMessages).toBe(6);
  expect(readContextConfig({ CHAT_RECENT_MESSAGES: ' 12 ' }).recentMessages).toBe(12);
  for (const value of ['0', '-1', '1.5', 'NaN', '1e2']) {
    expect(() => readContextConfig({ CHAT_RECENT_MESSAGES: value })).toThrow('positive integer');
  }
});

test('hidden history records never become dialogue, latest reply, or recovered response', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  const user = await insertMessage(ctx.db, { id: 'u', threadId: chat.mainThreadId!, parentId: null, role: 'user', content: 'question', now: ctx.now().toISOString() });
  await insertMessage(ctx.db, { id: 'c', threadId: user.threadId, parentId: null, kind: 'compact_context', role: 'assistant', content: 'hidden', status: 'streaming', now: ctx.now().toISOString() });
  expect((await activeMessages(ctx, user.threadId)).map((m) => m.id)).toEqual(['u']);
  expect((await lastActiveMessage(ctx.db, user.threadId))?.id).toBe('u');
  expect(await recoverStreaming(ctx.db)).toBe(0);
  const rows = await ctx.db.select<{ history_seq: number }>('SELECT history_seq FROM messages ORDER BY history_seq');
  expect(rows.map((r) => r.history_seq)).toEqual([1, 2]);
});

test('closed sibling summaries do not enter any conversation even with legacy setting enabled', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  for await (const _event of sendMessage(ctx, { chatId: chat.id, text: 'original topic' })) { /* drain */ }
  const anchor = (await lastActiveMessage(ctx.db, chat.mainThreadId!))!;
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor.id } });
  for await (const _event of sendMessage(ctx, { chatId: chat.id, threadId: side.id, text: 'UNIQUE_SIDE_CONCLUSION' })) { /* drain */ }
  await closeThread(ctx, side.id);
  await setSetting(ctx.db, 'threads.include_summaries', true);
  const context = await buildTurnContext(ctx, { threadId: chat.mainThreadId!, pathStartId: anchor.id, userText: 'continue', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(context.messages.map((m) => m.content).join('\n')).not.toContain('UNIQUE_SIDE_CONCLUSION');
  const other = await createChat(ctx, {});
  await expect(openThread(ctx, { chatId: other.id, anchor: { type: 'message', messageId: anchor.id } })).rejects.toThrow('invalid thread anchor');
});
