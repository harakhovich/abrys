import { expect, test } from 'bun:test';
import { createProject, moveChat } from '../../src';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import type { MessageRole } from '../../src/domain/types';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  classifyKnowledgeMessageRef,
  classifyKnowledgeMessageRefs,
  knowledgeSourceRefKey,
} from '../../src/knowledge/sourceState';
import type { KnowledgeSourceRef } from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const LATER = '2026-01-02T00:00:00.000Z';

async function addMessage(
  db: SqlDriver,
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

async function setup(
  db: SqlDriver,
  projectId: string,
): Promise<{ chatId: string; threadId: string }> {
  const chat = await createChat(db, { projectId, title: 'Chat', now: NOW });
  return { chatId: chat.id, threadId: chat.mainThreadId! };
}

test('a reference accepted by the exact resolver is current', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Current' });
  const { threadId } = await setup(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Question.' });
  const ref = (await listChatKnowledgeSources(db, project.id))[0]!.ref;

  const classified = await classifyKnowledgeMessageRef(db, project.id, ref);
  expect(classified).toEqual({ ref, status: 'current', reason: 'current' });
  expect(knowledgeSourceRefKey(ref)).toContain('message');
});

test('an in-place content edit is superseded, not unavailable', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Edit' });
  const { threadId } = await setup(db, project.id);
  await addMessage(db, {
    id: 'q',
    threadId,
    role: 'user',
    content: 'The tenure was twelve months.',
  });
  const ref = (await listChatKnowledgeSources(db, project.id))[0]!.ref;

  await updateMessage(db, 'q', { content: 'The tenure was about nine months.' });

  expect(await classifyKnowledgeMessageRef(db, project.id, ref)).toEqual({
    ref,
    status: 'superseded',
    reason: 'version-changed',
  });
});

test('an edited message that creates a new row leaves the old row superseded', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'New row' });
  const { threadId } = await setup(db, project.id);
  await addMessage(db, { id: 'old', threadId, role: 'user', content: 'Twelve months.' });
  const oldRef = (await listChatKnowledgeSources(db, project.id))[0]!.ref;

  await updateMessage(db, 'old', { isActiveVersion: false });
  await addMessage(db, {
    id: 'new',
    threadId,
    role: 'user',
    content: 'About nine months.',
    versionOf: 'old',
    editOf: 'old',
  });

  expect(await classifyKnowledgeMessageRef(db, project.id, oldRef)).toEqual({
    ref: oldRef,
    status: 'superseded',
    reason: 'inactive-version',
  });
});

test('a regenerated assistant leaves the old assistant superseded', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Regenerate' });
  const { threadId } = await setup(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Question.' });
  await addMessage(db, {
    id: 'a1',
    threadId,
    parentId: 'q',
    role: 'assistant',
    content: 'First answer.',
  });
  const oldRef = (await listChatKnowledgeSources(db, project.id)).find(
    (source) => source.sourceKey === 'a1',
  )!.ref;

  await updateMessage(db, 'a1', { isActiveVersion: false });
  await addMessage(db, {
    id: 'a2',
    threadId,
    parentId: 'q',
    role: 'assistant',
    content: 'Second answer.',
    versionOf: 'a1',
  });

  expect(await classifyKnowledgeMessageRef(db, project.id, oldRef)).toEqual({
    ref: oldRef,
    status: 'superseded',
    reason: 'inactive-version',
  });
  expect(
    (await listChatKnowledgeSources(db, project.id)).map((source) => source.sourceKey),
  ).toEqual(['q', 'a2']);
});

test('deletion, exclusion, and ineligible rows are unavailable', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Unavailable' });
  const { chatId, threadId } = await setup(db, project.id);
  await addMessage(db, { id: 'deleted', threadId, role: 'user', content: 'Deleted.' });
  await addMessage(db, {
    id: 'excluded',
    threadId,
    parentId: 'deleted',
    role: 'user',
    content: 'Excluded.',
  });
  await addMessage(db, {
    id: 'seed',
    threadId,
    role: 'assistant',
    content: 'Seed.',
    kind: 'compact_context',
  });
  await addMessage(db, {
    id: 'streaming',
    threadId,
    role: 'assistant',
    content: 'Streaming.',
    status: 'streaming',
  });
  const byId = new Map(
    (await listChatKnowledgeSources(db, project.id)).map((source) => [
      source.sourceKey,
      source.ref,
    ]),
  );
  await updateMessage(db, 'deleted', { deletedAt: NOW });
  await updateMessage(db, 'excluded', { excludedFromContext: true });

  expect(await classifyKnowledgeMessageRef(db, project.id, byId.get('deleted')!)).toMatchObject({
    status: 'unavailable',
    reason: 'deleted',
  });
  expect(await classifyKnowledgeMessageRef(db, project.id, byId.get('excluded')!)).toMatchObject({
    status: 'unavailable',
    reason: 'excluded',
  });

  const base = { kind: 'message' as const, chatId, threadId, version: 'v1' };
  expect(
    await classifyKnowledgeMessageRef(db, project.id, { ...base, messageId: 'seed' }),
  ).toMatchObject({
    status: 'unavailable',
    reason: 'ineligible-kind',
  });
  expect(
    await classifyKnowledgeMessageRef(db, project.id, { ...base, messageId: 'streaming' }),
  ).toMatchObject({
    status: 'unavailable',
    reason: 'ineligible-status',
  });
  expect(
    await classifyKnowledgeMessageRef(db, project.id, { ...base, messageId: 'missing' }),
  ).toMatchObject({
    status: 'unavailable',
    reason: 'missing',
  });
});

test('a moved chat is missing in the old project and current in the new project', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'From' });
  const other = await createProject(ctx, { title: 'To' });
  const { chatId, threadId } = await setup(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Moved question.' });
  const ref = (await listChatKnowledgeSources(db, project.id))[0]!.ref;

  await moveChat(ctx, chatId, other.id);

  expect(await classifyKnowledgeMessageRef(db, project.id, ref)).toEqual({
    ref,
    status: 'unavailable',
    reason: 'missing',
  });
  expect(await classifyKnowledgeMessageRef(db, other.id, ref)).toEqual({
    ref,
    status: 'current',
    reason: 'current',
  });
});

test('a row in the same project under another chat or thread is an ownership mismatch', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Ownership' });
  const first = await setup(db, project.id);
  const second = await createChat(db, { projectId: project.id, title: 'Other', now: LATER });
  await addMessage(db, { id: 'q', threadId: first.threadId, role: 'user', content: 'Question.' });
  const source = (await listChatKnowledgeSources(db, project.id))[0]!;

  const mismatched: KnowledgeSourceRef = {
    ...source.ref,
    chatId: second.id,
    threadId: second.mainThreadId!,
  };
  expect(await classifyKnowledgeMessageRef(db, project.id, mismatched)).toMatchObject({
    status: 'unavailable',
    reason: 'ownership-mismatch',
  });
});

test('malformed and passage references are unavailable without a metadata lookup', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Malformed' });
  const { threadId } = await setup(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Question.' });
  const source = (await listChatKnowledgeSources(db, project.id))[0]!;

  expect(
    await classifyKnowledgeMessageRef(db, project.id, { ...source.ref, chatId: null }),
  ).toMatchObject({
    status: 'unavailable',
    reason: 'invalid-reference',
  });
  expect(
    await classifyKnowledgeMessageRef(db, project.id, { ...source.ref, version: '' }),
  ).toMatchObject({
    status: 'unavailable',
    reason: 'invalid-reference',
  });
  expect(
    await classifyKnowledgeMessageRef(db, project.id, {
      kind: 'passage',
      materialId: 'mat-1',
      version: 'v1',
      page: 1,
      span: { start: 0, end: 1 },
    }),
  ).toMatchObject({ status: 'unavailable', reason: 'invalid-reference' });
});

test('batch classification deduplicates exact refs and keeps first occurrence order', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Batch' });
  const { threadId } = await setup(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'First.' });
  await addMessage(db, { id: 'a', threadId, parentId: 'q', role: 'assistant', content: 'Second.' });
  const [qRef, aRef] = (await listChatKnowledgeSources(db, project.id)).map((source) => source.ref);
  await updateMessage(db, 'a', { content: 'Second, edited.' });

  const classified = await classifyKnowledgeMessageRefs(db, project.id, [qRef!, aRef!, qRef!]);
  expect(classified).toHaveLength(2);
  expect(classified.map((item) => [item.status, item.reason])).toEqual([
    ['current', 'current'],
    ['superseded', 'version-changed'],
  ]);
});

test('the distinction reads only scoped metadata after the exact resolver rejects', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Metadata only' });
  const { threadId } = await setup(db, project.id);
  await addMessage(db, {
    id: 'q',
    threadId,
    role: 'user',
    content: 'Secret sentence that must not be read again.',
  });
  const ref = (await listChatKnowledgeSources(db, project.id))[0]!.ref;
  await updateMessage(db, 'q', { isActiveVersion: false });

  const selects: Array<{ sql: string; params: readonly unknown[] | undefined }> = [];
  const recording: SqlDriver = {
    execute: (sql, params) => db.execute(sql, params),
    select: async <T>(sql: string, params?: never) => {
      selects.push({ sql, params: params as readonly unknown[] | undefined });
      return db.select<T>(sql, params);
    },
    transaction: (fn) => db.transaction(fn),
  };
  selects.length = 0;
  expect(await classifyKnowledgeMessageRef(recording, project.id, ref)).toMatchObject({
    status: 'superseded',
    reason: 'inactive-version',
  });
  const metadataSelects = selects.filter((seen) => seen.sql.includes('m.thread_id AS threadId'));
  expect(metadataSelects).toHaveLength(1);
  expect(metadataSelects[0]!.sql).not.toContain('SELECT m.*');
  expect(metadataSelects[0]!.sql).not.toContain('content');
  expect(metadataSelects[0]!.sql).toContain('c.project_id = $1');
  expect(metadataSelects[0]!.params).toEqual([project.id, 'q']);
});

test('a pre-aborted signal throws', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Cancel' });
  const { threadId } = await setup(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Question.' });
  const ref = (await listChatKnowledgeSources(db, project.id))[0]!.ref;
  const controller = new AbortController();
  controller.abort();
  await expect(
    classifyKnowledgeMessageRef(db, project.id, ref, { signal: controller.signal }),
  ).rejects.toThrow();
});
