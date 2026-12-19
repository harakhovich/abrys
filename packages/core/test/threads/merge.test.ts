import { expect, test } from 'bun:test';
import { createChat, sendMessage, activeMessages } from '../../src/chats/chatService';
import { openThread } from '../../src/chats/threads';
import { mergeThread } from '../../src/chats/mergeThread';
import { deleteMessage } from '../../src/chats/messageControls';
import { lastActiveMessage } from '../../src/db/repos/messagesRepo';
import { buildTurnContext } from '../../src/context/buildTurn';
import { rollSummary } from '../../src/compaction/rolling';
import { MOCK_CAPS } from '../../src/llm/mock';
import { testCtx, testDb } from '../helpers';

test('merge is explicit, idempotent, scoped to main chat and removed from compacted context on undo', async () => {
  const ctx = testCtx(await testDb());
  ctx.config = { recentMessages: 1 };
  const chat = await createChat(ctx, {});
  for await (const _ of sendMessage(ctx, { chatId: chat.id, text: 'topic' })) { /* drain */ }
  const anchor = (await lastActiveMessage(ctx.db, chat.mainThreadId!))!;
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor.id } });
  for await (const _ of sendMessage(ctx, { chatId: chat.id, threadId: side.id, text: 'SIDE_UNIQUE' })) { /* drain */ }
  const before = await buildTurnContext(ctx, { threadId: chat.mainThreadId!, pathStartId: anchor.id, userText: 'next', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(before.messages.map((m) => m.content).join('\n')).not.toContain('SIDE_UNIQUE');
  const added = await mergeThread(ctx, side.id);
  expect((await mergeThread(ctx, side.id)).id).toBe(added.id);
  expect(added.kind).toBe('branch_merge');
  expect(added.content).toContain('SIDE_UNIQUE');
  const after = await buildTurnContext(ctx, { threadId: chat.mainThreadId!, pathStartId: anchor.id, userText: 'next', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(after.messages.some((m) => m.content === added.content)).toBe(true);
  for await (const _ of sendMessage(ctx, { chatId: chat.id, text: 'continue' })) { /* drain */ }
  await rollSummary(ctx, { threadId: chat.mainThreadId!, force: true });
  await deleteMessage(ctx, added.id);
  const head = (await lastActiveMessage(ctx.db, chat.mainThreadId!))!;
  const undone = await buildTurnContext(ctx, { threadId: chat.mainThreadId!, pathStartId: head.id, userText: 'next', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(undone.messages.map((m) => m.content).join('\n')).not.toContain('SIDE_UNIQUE');
  expect((await activeMessages(ctx, chat.mainThreadId!)).filter((m) => m.kind === 'branch_merge')).toHaveLength(0);
});
