import { expect, test } from 'bun:test';
import { createChat, sendMessage } from '../../src/chats/chatService';
import { setMessageExcluded } from '../../src/chats/messageControls';
import { openThread } from '../../src/chats/threads';
import { lastActiveMessage } from '../../src/db/repos/messagesRepo';
import { createChatStudyNote, listChatStudyNotes } from '../../src/materials/chatStudyNote';
import { testCtx, testDb } from '../helpers';

test('study notes persist as materials and use only selected, permitted source messages', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  for await (const _ of sendMessage(ctx, { chatId: chat.id, text: 'MAIN_FACT' })) { /* drain */ }
  const anchor = (await lastActiveMessage(ctx.db, chat.mainThreadId!))!;
  const chosen = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor.id } });
  for await (const _ of sendMessage(ctx, { chatId: chat.id, threadId: chosen.id, text: 'CHOSEN_SIDE' })) { /* drain */ }
  const ignored = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor.id } });
  for await (const _ of sendMessage(ctx, { chatId: chat.id, threadId: ignored.id, text: 'IGNORED_SIDE' })) { /* drain */ }
  await setMessageExcluded(ctx, anchor.id, true);
  const note = await createChatStudyNote(ctx, { chatId: chat.id, title: 'Review', threadIds: [chosen.id] });
  const calls = ctx.provider.calls.filter((call) => call.metadata?.task === 'knowledge_note');
  const input = calls.map((call) => call.messages.at(-1)?.content).join('\n');
  expect(input).toContain('CHOSEN_SIDE');
  expect(input).not.toContain('IGNORED_SIDE');
  expect(note.body).toContain(`threadId=${chosen.id}`);
  expect(await listChatStudyNotes({ ...ctx }, chat.id)).toEqual([note]);
  const material = await ctx.db.select<{ kind: string }>('SELECT kind FROM materials WHERE id=$1', [note.id]);
  expect(material[0]?.kind).toBe('knowledge_note');
  const other = await createChat(ctx, {});
  await expect(createChatStudyNote(ctx, { chatId: other.id, title: 'invalid', threadIds: [chosen.id] })).rejects.toThrow('another chat');
});
