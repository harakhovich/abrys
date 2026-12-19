import { expect, test } from 'bun:test';
import { createChat, activeMessages } from '../../src/chats/chatService';
import { deleteMessage, setMessageExcluded } from '../../src/chats/messageControls';
import { openThread } from '../../src/chats/threads';
import { buildTurnContext } from '../../src/context/buildTurn';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import { rollSummary } from '../../src/compaction/rolling';
import { MOCK_CAPS } from '../../src/llm/mock';
import { testCtx, testDb } from '../helpers';

test('exclude/delete invalidate own summary while preserving a previously captured side chat', async () => {
  const ctx = testCtx(await testDb());
  ctx.config = { recentMessages: 2 };
  const chat = await createChat(ctx, {});
  for (let i = 1; i <= 6; i++) await insertMessage(ctx.db, { id: `m${i}`, threadId: chat.mainThreadId!, parentId: i > 1 ? `m${i - 1}` : null, role: i % 2 ? 'user' : 'assistant', content: i === 1 ? 'UNIQUE_REMOVED_FACT' : `message ${i}`, now: ctx.now().toISOString() });
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: 'm4' } });
  await rollSummary(ctx, { threadId: chat.mainThreadId!, force: true });
  await setMessageExcluded(ctx, 'm1', true);
  const built = await buildTurnContext(ctx, { threadId: chat.mainThreadId!, pathStartId: 'm6', userText: 'continue', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(built.messages.map((m) => m.content).join('\n')).not.toContain('UNIQUE_REMOVED_FACT');
  expect(await activeMessages(ctx, chat.mainThreadId!)).toHaveLength(6);
  await deleteMessage(ctx, 'm3');
  expect(await activeMessages(ctx, chat.mainThreadId!)).toHaveLength(5);
  const sideBuilt = await buildTurnContext(ctx, { threadId: side.id, pathStartId: null, userText: 'clarify', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(sideBuilt.messages.map((m) => m.content).join('\n')).toContain('UNIQUE_REMOVED_FACT');
  await setMessageExcluded(ctx, 'm1', false);
  const restored = await buildTurnContext(ctx, { threadId: chat.mainThreadId!, pathStartId: 'm6', userText: 'continue', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(restored.messages.map((m) => m.content).join('\n')).toContain('UNIQUE_REMOVED_FACT');
});
