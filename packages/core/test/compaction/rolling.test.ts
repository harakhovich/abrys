import { expect, test } from 'bun:test';
import { createChat, editUserMessage } from '../../src/chats/chatService';
import { activeMessages } from '../../src/chats/chatService';
import { buildTurnContext } from '../../src/context/buildTurn';
import { MOCK_CAPS } from '../../src/llm/mock';
import { getMessage, insertMessage, listMessages } from '../../src/db/repos/messagesRepo';
import { openThread } from '../../src/chats/threads';
import { setMessageExcluded } from '../../src/chats/messageControls';
import { rollSummary } from '../../src/compaction/rolling';
import { confirmMemory, extractMemory, listMemory } from '../../src/projects/memory';
import { ulid } from '../../src/domain/ulid';
import { testCtx, testDb } from '../helpers';

test('rolling summaries cover a long chat without gaps, and an edit replaces the summary', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const chat = await createChat(ctx, { title: 'Long' });
  const threadId = chat.mainThreadId;
  if (!threadId) throw new Error('no thread');
  const ids: string[] = [];
  let parent: string | null = null;
  for (let i = 0; i < 300; i++) {
    const id = ulid(Date.UTC(2026, 3, 1, 0, 0, i));
    const now = new Date(Date.UTC(2026, 3, 1, 0, 0, i)).toISOString();
    await insertMessage(db, {
      id,
      threadId,
      parentId: parent,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `turn ${i} about groups`,
      now,
    });
    ids.push(id);
    parent = id;
  }
  const kept = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM messages WHERE thread_id = $1', [threadId]);
  expect(kept[0]?.n).toBe(300);
  const first = await rollSummary(ctx, { threadId });
  expect(first.created).toBeGreaterThan(0);
  const second = await rollSummary(ctx, { threadId });
  expect(second.created).toBe(0);
  const compact = await db.select<{ id: string; metadata_json: string; history_seq: number }>(
    "SELECT id, metadata_json, history_seq FROM messages WHERE kind='compact_context' AND thread_id=$1", [threadId],
  );
  expect(compact).toHaveLength(1);
  expect(compact[0]?.history_seq).toBe(301);
  expect(JSON.parse(compact[0]!.metadata_json).coveredThroughMessageId).toBe(ids[293]);
  expect(await activeMessages(ctx, threadId)).toHaveLength(300);
  const built = await buildTurnContext(ctx, { threadId, pathStartId: ids.at(-1)!, userText: 'next', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(built.messages.filter((m) => m.content.startsWith('SAVED CONVERSATION CONTEXT:'))).toHaveLength(1);
  for (let i = 294; i < 300; i++) expect(built.messages.some((m) => m.content === `turn ${i} about groups`)).toBe(true);
  expect(built.messages.some((m) => m.content === 'turn 0 about groups')).toBe(false);
  expect(ctx.provider.calls.some((call) => call.metadata?.task === 'compact')).toBe(true);
  const target = ids[2]!;
  for await (const event of editUserMessage(ctx, { messageId: target, text: 'revised condition' })) {
    if (event.type === 'error') throw new Error(event.error.message);
  }
  const revised = ctx.provider.calls.at(-1)!;
  expect(revised.messages.some((m) => m.content.startsWith('SAVED CONVERSATION CONTEXT:'))).toBe(false);
  expect(revised.messages.some((m) => m.content === 'revised condition')).toBe(true);
});

test('remember-that lines become suggested memory and can be confirmed', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await (await import('../../src/chats/chatService')).createProject(ctx, { title: 'Memory' });
  const created = await extractMemory(ctx, {
    projectId: project.id,
    transcript: 'Remember that groups are closed. Then we moved on.',
  });
  expect(created[0]?.status).toBe('suggested');
  const id = created[0]?.id;
  if (!id) throw new Error('no memory');
  await confirmMemory(ctx, id);
  const items = await listMemory(ctx, project.id);
  expect(items[0]?.status).toBe('active');
  expect(items[0]?.content).toContain('groups are closed');
});

test('compacting a branch preserves inherited pinned conditions verbatim', async () => {
  const ctx = testCtx(await testDb());
  ctx.config = { recentMessages: 2 };
  const chat = await createChat(ctx, {});
  await insertMessage(ctx.db, { id: 'background', threadId: chat.mainThreadId!, parentId: null, role: 'user', content: 'Background. '.repeat(100), now: ctx.now().toISOString() });
  await insertMessage(ctx.db, { id: 'pin', threadId: chat.mainThreadId!, parentId: 'background', role: 'assistant', content: 'PINNED_CONDITION: k = 137', pinnedContext: true, now: ctx.now().toISOString() });
  await insertMessage(ctx.db, { id: 'anchor', threadId: chat.mainThreadId!, parentId: 'pin', role: 'user', content: 'Explain this step', now: ctx.now().toISOString() });
  const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: 'anchor' } });
  for (let i = 0; i < 10; i++) await insertMessage(ctx.db, { id: `side${i}`, threadId: side.id, parentId: i ? `side${i - 1}` : null, role: i % 2 ? 'assistant' : 'user', content: `discussion ${i}`, now: ctx.now().toISOString() });
  const result = await rollSummary(ctx, { threadId: side.id, force: true });
  const saved = await getMessage(ctx.db, result.summaryId!);
  expect(saved?.content).not.toContain('PINNED_CONDITION: k = 137');
  const built = await buildTurnContext(ctx, { threadId: side.id, pathStartId: 'side9', userText: 'continue', caps: MOCK_CAPS, maxOutputTokens: 100 });
  expect(built.messages.find((m) => m.role === 'user' && m.content.startsWith('SAVED BRANCH CONTEXT'))?.content).toContain('PINNED_CONDITION: k = 137');
});

test('a concurrent edit prevents stale compaction publication and allows a fresh retry', async () => {
  const ctx = testCtx(await testDb());
  ctx.config = { recentMessages: 1 };
  const chat = await createChat(ctx, {});
  for (let i = 0; i < 3; i++) await insertMessage(ctx.db, { id: `m${i}`, threadId: chat.mainThreadId!, parentId: i ? `m${i - 1}` : null, role: i % 2 ? 'assistant' : 'user', content: `condition ${i}`, now: ctx.now().toISOString() });
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const beginning = new Promise<void>((resolve) => { started = resolve; });
  const original = ctx.provider.chat.bind(ctx.provider);
  ctx.provider.chat = async function* (request) { started(); await gate; yield* original(request); };
  const pending = rollSummary(ctx, { threadId: chat.mainThreadId!, force: true });
  await beginning;
  await setMessageExcluded(ctx, 'm0', true);
  release();
  await expect(pending).rejects.toThrow('history changed');
  expect((await listMessages(ctx.db, chat.mainThreadId!)).filter((m) => m.kind === 'compact_context')).toHaveLength(0);
  ctx.provider.chat = original;
  expect((await rollSummary(ctx, { threadId: chat.mainThreadId!, force: true })).created).toBe(1);
});
