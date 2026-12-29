import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import type { MessageRole } from '../../src/domain/types';
import {
  buildKnowledgeModelReads,
  createKnowledgeModelRun,
} from '../../src/knowledge/modelReads';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  writeKnowledgeCard,
  writeKnowledgeConnection,
} from '../../src/knowledge/storage';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeEngineBudgets,
  KnowledgeSourceRef,
} from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';

const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000,
  outputTokens: 256,
  maxReadCalls: 20,
  maxReadTextChars: 100000,
};

async function addMessage(
  db: SqlDriver,
  input: { id: string; threadId: string; parentId?: string | null; role: MessageRole; content: string },
) {
  return insertMessage(db, {
    id: input.id,
    threadId: input.threadId,
    parentId: input.parentId ?? null,
    role: input.role,
    content: input.content,
    now: NOW,
  });
}

async function refFor(db: SqlDriver, projectId: string, messageId: string): Promise<KnowledgeSourceRef> {
  const sources = await listChatKnowledgeSources(db, projectId);
  const found = sources.find((source) => source.ref.kind === 'message' && source.ref.messageId === messageId);
  if (!found) throw new Error(`No source for ${messageId}.`);
  return found.ref;
}

async function setupProject(db: SqlDriver): Promise<{ projectId: string; threadId: string }> {
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Model reads' });
  const chat = await createChat(db, { projectId: project.id, title: 'Chat', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  return { projectId: project.id, threadId: chat.mainThreadId };
}

test('discussions omit a discussion when any source is no longer resolvable', async () => {
  const db = await testDb();
  const { projectId, threadId } = await setupProject(db);
  await addMessage(db, { id: 'good-1', threadId, role: 'user', content: 'Good first source.' });
  await addMessage(db, { id: 'good-2', threadId, parentId: 'good-1', role: 'assistant', content: 'Good second source.' });
  await addMessage(db, { id: 'lost', threadId, parentId: 'good-2', role: 'user', content: 'Lost source.' });

  const good1 = await refFor(db, projectId, 'good-1');
  const good2 = await refFor(db, projectId, 'good-2');
  const lost = await refFor(db, projectId, 'lost');

  const card: KnowledgeCard = {
    id: 'card-1',
    parentId: null,
    title: 'Topic',
    description: 'Topic description.',
    aliases: [],
    discussions: [
      { summary: 'Complete discussion.', sources: [good1, good2] },
      { summary: 'Partial discussion.', sources: [good1, lost] },
    ],
    revision: 1,
  };
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, projectId, card);
  });

  // Access to one source of the second discussion is lost
  // after the snapshot is taken.
  await updateMessage(db, 'lost', { deletedAt: NOW });

  const reads = buildKnowledgeModelReads({
    db,
    projectId,
    budgets: BUDGETS,
    snapshot: { cards: [card], connections: [] },
    run: createKnowledgeModelRun(),
  });

  const page = await reads.discussions('card-1', { limit: 10 });
  expect(page.items).toHaveLength(1);
  const firstItem = page.items[0];
  if (!firstItem) throw new Error('Discussions page has no item.');
  expect(firstItem).toEqual({
    summary: 'Complete discussion.',
    sourceHandles: expect.arrayContaining([expect.any(String), expect.any(String)]),
  });
  expect(firstItem.sourceHandles).toHaveLength(2);
  const firstHandle = firstItem.sourceHandles[0];
  if (!firstHandle) throw new Error('First discussion has no source handle.');
  const excerpt = await reads.source(firstHandle);
  expect(excerpt?.text).toBe('Good first source.');
  expect(page.nextCursor).toBeNull();
});

test('connection returns null when stored evidence on one side is no longer resolvable', async () => {
  const db = await testDb();
  const { projectId, threadId } = await setupProject(db);
  await addMessage(db, { id: 'from', threadId, role: 'user', content: 'From source.' });
  await addMessage(db, { id: 'to', threadId, parentId: 'from', role: 'assistant', content: 'To source.' });

  const fromRef = await refFor(db, projectId, 'from');
  const toRef = await refFor(db, projectId, 'to');

  const fromCard: KnowledgeCard = {
    id: 'from-card',
    parentId: null,
    title: 'From',
    description: 'From description.',
    aliases: [],
    discussions: [{ summary: 'From discussion.', sources: [fromRef] }],
    revision: 1,
  };
  const toCard: KnowledgeCard = {
    id: 'to-card',
    parentId: null,
    title: 'To',
    description: 'To description.',
    aliases: [],
    discussions: [{ summary: 'To discussion.', sources: [toRef] }],
    revision: 1,
  };
  const connection: KnowledgeConnection = {
    id: 'link-1',
    fromId: 'from-card',
    toId: 'to-card',
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources: [fromRef],
    toSources: [toRef],
    revision: 1,
  };
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, projectId, fromCard);
    await writeKnowledgeCard(tx, projectId, toCard);
    await writeKnowledgeConnection(tx, projectId, connection);
  });

  const snapshot = { cards: [fromCard, toCard], connections: [connection] };
  const available = buildKnowledgeModelReads({
    db, projectId, budgets: BUDGETS, snapshot, run: createKnowledgeModelRun(),
  });
  const view = await available.connection('link-1');
  if (!view) throw new Error('Connection view is missing.');
  expect(view.fromSourceHandles).toHaveLength(1);
  expect(view.toSourceHandles).toHaveLength(1);

  await updateMessage(db, 'to', { deletedAt: NOW });

  const unavailable = buildKnowledgeModelReads({
    db, projectId, budgets: BUDGETS, snapshot, run: createKnowledgeModelRun(),
  });
  expect(await unavailable.connection('link-1')).toBeNull();
  // The compact list has no evidence, so it still lists the connection.
  const list = await unavailable.connections('from-card', { limit: 10 });
  expect(list.items.map((item) => item.id)).toEqual(['link-1']);
});
