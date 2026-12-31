import { expect, test } from 'bun:test';
import { createProject, moveChat } from '../../src';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import { insertThread } from '../../src/db/repos/threadsRepo';
import type { MessageRole } from '../../src/domain/types';
import {
  listChatKnowledgeSources,
  resolveKnowledgeMessage,
  selectKnowledgeQuote,
  type KnowledgeSource,
} from '../../src/knowledge/sources';
import type { KnowledgeSourceRef } from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const LATER = '2026-01-02T00:00:00.000Z';

async function addMessage(
  db: Parameters<typeof insertMessage>[0],
  input: {
    id: string;
    threadId: string;
    parentId?: string | null;
    role: MessageRole;
    content: string;
    kind?: 'dialogue' | 'compact_context' | 'branch_merge';
    status?: 'streaming' | 'complete' | 'stopped' | 'error';
    versionOf?: string | null;
    editOf?: string | null;
  },
) {
  return insertMessage(db, {
    id: input.id,
    threadId: input.threadId,
    parentId: input.parentId ?? null,
    role: input.role,
    content: input.content,
    now: NOW,
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.versionOf !== undefined ? { versionOf: input.versionOf } : {}),
    ...(input.editOf !== undefined ? { editOf: input.editOf } : {}),
  });
}

async function addChat(db: Parameters<typeof createChat>[0], projectId: string, now: string, sourceMaterialId?: string) {
  return createChat(db, { projectId, title: 'Chat', now, ...(sourceMaterialId ? { sourceMaterialId } : {}) });
}

function refWith(source: KnowledgeSource, overrides: Partial<Extract<KnowledgeSourceRef, { kind: 'message' }>>): KnowledgeSourceRef {
  return { ...source.ref, ...overrides };
}

test('enumerates eligible dialogue from two chats in one project in stable order', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Interview' });
  const other = await createProject(ctx, { title: 'Other' });
  const chatA = await addChat(db, project.id, NOW);
  const chatB = await addChat(db, project.id, LATER);
  const foreign = await addChat(db, other.id, NOW);
  const materialChat = await addChat(db, project.id, LATER, 'material-1');

  await addMessage(db, { id: 'a-q', threadId: chatA.mainThreadId!, role: 'user', content: 'A question about flags.' });
  await addMessage(db, { id: 'a-a', threadId: chatA.mainThreadId!, parentId: 'a-q', role: 'assistant', content: 'A answer.' });
  await addMessage(db, { id: 'b-q', threadId: chatB.mainThreadId!, role: 'user', content: 'B question about flags.' });
  await addMessage(db, { id: 'b-a', threadId: chatB.mainThreadId!, parentId: 'b-q', role: 'assistant', content: 'B answer.', status: 'stopped' });
  await addMessage(db, { id: 'foreign-q', threadId: foreign.mainThreadId!, role: 'user', content: 'Foreign question.' });
  await addMessage(db, { id: 'material-q', threadId: materialChat.mainThreadId!, role: 'user', content: 'Material chat question.' });

  await db.execute(
    `INSERT INTO threads (id, chat_id, parent_thread_id, kind, anchor_type, anchor_message_id, anchor_material_id,
      anchor_page, anchor_start, anchor_end, anchor_text, fork_message_id, title, depth,
      last_activity_at, created_at, updated_at, document_project_id, document_anchor)
     VALUES ($1, NULL, NULL, 'custom', 'document', NULL, NULL, NULL, NULL, NULL, 'Reader anchor', NULL, 'Reader', 0, $2, $2, $2, $3, '{"materialId":"material-1"}')`,
    ['reader-thread', NOW, project.id],
  );
  await addMessage(db, { id: 'reader-q', threadId: 'reader-thread', role: 'user', content: 'Reader discussion question.' });

  const sources = await listChatKnowledgeSources(db, project.id);
  expect(sources.map((source) => source.sourceKey)).toEqual(['a-q', 'a-a', 'b-q', 'b-a']);
  expect(sources[0]).toMatchObject({
    sourceKey: 'a-q',
    streamKey: chatA.mainThreadId,
    text: 'A question about flags.',
    role: 'user',
    createdAt: NOW,
    sequence: 1,
    ref: { kind: 'message', chatId: chatA.id, threadId: chatA.mainThreadId, messageId: 'a-q' },
  });
  expect(sources[0]?.ref.version).toMatch(/^[0-9a-f]{64}$/);
  expect(sources[1]?.sequence).toBe(2);
  expect(sources[2]?.streamKey).toBe(chatB.mainThreadId);
  expect(sources[2]?.sequence).toBe(1);
  expect(sources[3]?.role).toBe('assistant');

  const foreignSources = await listChatKnowledgeSources(db, other.id);
  expect(foreignSources.map((source) => source.sourceKey)).toEqual(['foreign-q']);

  const foreignRef = foreignSources[0]!.ref;
  expect(await resolveKnowledgeMessage(db, project.id, foreignRef)).toBeNull();
  expect((await resolveKnowledgeMessage(db, other.id, foreignRef))?.text).toBe('Foreign question.');
});

test('a branch reads only its own dialogue rows without an inherited prefix', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Branch' });
  const chat = await addChat(db, project.id, NOW);
  await addMessage(db, { id: 'main-q', threadId: chat.mainThreadId!, role: 'user', content: 'Main question.' });
  await addMessage(db, { id: 'main-a', threadId: chat.mainThreadId!, parentId: 'main-q', role: 'assistant', content: 'Main answer.' });

  await insertThread(db, {
    id: 'branch-thread',
    chatId: chat.id,
    parentThreadId: chat.mainThreadId!,
    kind: 'custom',
    anchorType: 'message',
    anchorMessageId: 'main-q',
    anchorStart: null,
    anchorEnd: null,
    anchorText: null,
    forkMessageId: 'main-q',
    title: 'Branch',
    depth: 1,
    now: LATER,
  });
  await addMessage(db, { id: 'seed', threadId: 'branch-thread', role: 'assistant', content: 'SYNTHETIC SEED', kind: 'compact_context' });
  await addMessage(db, { id: 'merge', threadId: 'branch-thread', role: 'assistant', content: 'MERGE TEXT', kind: 'branch_merge' });
  await addMessage(db, { id: 'branch-q', threadId: 'branch-thread', role: 'user', content: 'Branch question.' });
  await addMessage(db, { id: 'branch-a', threadId: 'branch-thread', parentId: 'branch-q', role: 'assistant', content: 'Branch answer.', status: 'stopped' });

  const sources = await listChatKnowledgeSources(db, project.id);
  expect(sources.map((source) => source.sourceKey)).toEqual(['main-q', 'main-a', 'branch-q', 'branch-a']);
  expect(sources.map((source) => source.sourceKey)).toHaveLength(new Set(sources.map((source) => source.sourceKey)).size);
  expect(sources.slice(2).every((source) => source.streamKey === 'branch-thread')).toBe(true);
  expect(sources.map((source) => source.text)).not.toContain('SYNTHETIC SEED');
  expect(sources.map((source) => source.text)).not.toContain('MERGE TEXT');
});

test('eligibility keeps only active complete or stopped nonempty dialogue', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Eligibility' });
  const chat = await addChat(db, project.id, NOW);
  const threadId = chat.mainThreadId!;
  await addMessage(db, { id: 'complete', threadId, role: 'user', content: 'Complete.' });
  await addMessage(db, { id: 'stopped', threadId, parentId: 'complete', role: 'assistant', content: 'Stopped.', status: 'stopped' });
  await addMessage(db, { id: 'streaming', threadId, parentId: 'stopped', role: 'assistant', content: 'Streaming.', status: 'streaming' });
  await addMessage(db, { id: 'error', threadId, parentId: 'stopped', role: 'assistant', content: 'Error.', status: 'error' });
  await addMessage(db, { id: 'blank', threadId, parentId: 'stopped', role: 'user', content: '   ' });
  await addMessage(db, { id: 'inactive', threadId, parentId: 'stopped', role: 'user', content: 'Inactive.' });
  await addMessage(db, { id: 'excluded', threadId, parentId: 'stopped', role: 'user', content: 'Excluded.' });
  await addMessage(db, { id: 'deleted', threadId, parentId: 'stopped', role: 'user', content: 'Deleted.' });
  await updateMessage(db, 'inactive', { isActiveVersion: false });
  await updateMessage(db, 'excluded', { excludedFromContext: true });
  await updateMessage(db, 'deleted', { deletedAt: NOW });

  const sources = await listChatKnowledgeSources(db, project.id);
  expect(sources.map((source) => source.sourceKey)).toEqual(['complete', 'stopped']);
});

test('an edited version replaces the old source and a refreshed row changes the version', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Versions' });
  const chat = await addChat(db, project.id, NOW);
  const threadId = chat.mainThreadId!;
  await addMessage(db, { id: 'old', threadId, role: 'user', content: 'The tenure was twelve months.' });
  const oldRef = (await listChatKnowledgeSources(db, project.id))[0]!.ref;

  await updateMessage(db, 'old', { isActiveVersion: false });
  await addMessage(db, {
    id: 'new', threadId, role: 'user', content: 'The tenure was about nine months.', versionOf: 'old', editOf: 'old',
  });
  const edited = await listChatKnowledgeSources(db, project.id);
  expect(edited.map((source) => source.sourceKey)).toEqual(['new']);
  expect(edited[0]?.text).toBe('The tenure was about nine months.');
  expect(await resolveKnowledgeMessage(db, project.id, oldRef)).toBeNull();
  expect((await resolveKnowledgeMessage(db, project.id, edited[0]!.ref))?.text).toBe('The tenure was about nine months.');

  await addMessage(db, { id: 'refreshed', threadId, role: 'assistant', content: 'Hello world.' });
  const refreshedRef = (await listChatKnowledgeSources(db, project.id)).at(-1)!.ref;
  await updateMessage(db, 'refreshed', { content: 'Hello brave world.' });
  expect(await resolveKnowledgeMessage(db, project.id, refreshedRef)).toBeNull();
  const refreshedAfter = (await listChatKnowledgeSources(db, project.id)).at(-1)!;
  expect(refreshedAfter.ref.version).not.toBe(refreshedRef.version);
  expect((await resolveKnowledgeMessage(db, project.id, refreshedAfter.ref))?.text).toBe('Hello brave world.');
  await updateMessage(db, 'refreshed', { status: 'stopped' });
  expect(await resolveKnowledgeMessage(db, project.id, refreshedAfter.ref)).toBeNull();
});

test('resolve rejects wrong thread, wrong chat, missing message, bad version, and passage refs', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Ownership' });
  const otherProject = await createProject(ctx, { title: 'Moved to' });
  const chat = await addChat(db, project.id, NOW);
  const otherChat = await addChat(db, project.id, LATER);
  await addMessage(db, { id: 'q', threadId: chat.mainThreadId!, role: 'user', content: 'Question.' });
  await addMessage(db, { id: 'other-q', threadId: otherChat.mainThreadId!, role: 'user', content: 'Other question.' });
  const source = (await listChatKnowledgeSources(db, project.id))[0]!;

  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { threadId: otherChat.mainThreadId! }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { chatId: otherChat.id }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { messageId: 'missing' }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { version: 'bogus' }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { chatId: null }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, {
    kind: 'passage', materialId: 'material-1', version: 'v1', page: 1, span: { start: 0, end: 1 },
  })).toBeNull();

  await moveChat(ctx, chat.id, otherProject.id);
  expect((await listChatKnowledgeSources(db, project.id)).map((item) => item.sourceKey)).toEqual(['other-q']);
  expect((await listChatKnowledgeSources(db, otherProject.id)).map((item) => item.sourceKey)).toEqual(['q']);
  expect(await resolveKnowledgeMessage(db, project.id, source.ref)).toBeNull();
  expect((await resolveKnowledgeMessage(db, otherProject.id, source.ref))?.text).toBe('Question.');
});

test('resolve applies exact UTF-16 spans and rejects invalid spans', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Spans' });
  const chat = await addChat(db, project.id, NOW);
  await addMessage(db, { id: 'm', threadId: chat.mainThreadId!, role: 'user', content: '😀 Hello brave world' });
  const source = (await listChatKnowledgeSources(db, project.id))[0]!;

  const hello = await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: 3, end: 8 } }));
  expect(hello?.text).toBe('Hello');
  expect(hello?.ref).toMatchObject({ span: { start: 3, end: 8 } });
  expect((await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: 9, end: 14 } })))?.text).toBe('brave');
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: 6, end: 6 } }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: -1, end: 4 } }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: 0, end: 21 } }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: 20, end: 21 } }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: 8, end: 3 } }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: 0.5, end: 4 } }))).toBeNull();
  expect(await resolveKnowledgeMessage(db, project.id, refWith(source, { span: { start: 0, end: Number.NaN } }))).toBeNull();
  expect(await resolveKnowledgeMessage(
    db, project.id, { ...source.ref, span: { start: 0 } } as unknown as KnowledgeSourceRef,
  )).toBeNull();
  expect(await resolveKnowledgeMessage(
    db, project.id, { ...source.ref, span: { end: 4 } } as unknown as KnowledgeSourceRef,
  )).toBeNull();
  expect(await resolveKnowledgeMessage(
    db, project.id, refWith(source, { span: { start: 3, end: 8 }, version: 'bogus' }),
  )).toBeNull();
});

test('selectKnowledgeQuote returns only a unique exact quote with UTF-16 offsets', () => {
  expect(selectKnowledgeQuote('The flag was missed. It was fixed.', 'The flag was missed.')).toEqual({
    span: { start: 0, end: 20 }, text: 'The flag was missed.',
  });
  expect(selectKnowledgeQuote('The flag was missed. The flag was fixed.', 'The flag was')).toBeNull();
  expect(selectKnowledgeQuote('aaa', 'aa')).toBeNull();
  expect(selectKnowledgeQuote('Hello world', 'Missing')).toBeNull();
  expect(selectKnowledgeQuote('Hello world', '')).toBeNull();
  expect(selectKnowledgeQuote('Hello world', 'hello')).toBeNull();
  expect(selectKnowledgeQuote('😀 Hello 😀', 'Hello')).toEqual({ span: { start: 3, end: 8 }, text: 'Hello' });
  expect(selectKnowledgeQuote('😀 Hello 😀', '😀 Hello')).toEqual({ span: { start: 0, end: 8 }, text: '😀 Hello' });
  expect(selectKnowledgeQuote('Hello world', 'world', { start: 10, end: 21 })).toEqual({
    span: { start: 16, end: 21 }, text: 'world',
  });
  expect(selectKnowledgeQuote('Hello world', 'Hello', { start: 10, end: 21 })).toEqual({
    span: { start: 10, end: 15 }, text: 'Hello',
  });
  expect(selectKnowledgeQuote('Hello world', 'Hello', { start: 5, end: 5 })).toBeNull();
  expect(selectKnowledgeQuote('Hello world', 'Hello', { start: -1, end: 5 })).toBeNull();
  expect(selectKnowledgeQuote('Hello world', 'Hello', { start: 0, end: 5 })).toBeNull();
});

test('enumeration and resolve honor cancellation', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Cancel' });
  const chat = await addChat(db, project.id, NOW);
  await addMessage(db, { id: 'q', threadId: chat.mainThreadId!, role: 'user', content: 'Question.' });
  const source = (await listChatKnowledgeSources(db, project.id))[0]!;

  const controller = new AbortController();
  controller.abort();
  await expect(listChatKnowledgeSources(db, project.id, { signal: controller.signal })).rejects.toThrow();
  await expect(resolveKnowledgeMessage(db, project.id, source.ref, { signal: controller.signal })).rejects.toThrow();
});
