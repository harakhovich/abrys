import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import type { MessageRole } from '../../src/domain/types';
import {
  buildKnowledgeModelReads,
  createKnowledgeModelRun,
  type KnowledgeModelRun,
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
  // after the snapshot is taken. The whole card is hidden,
  // including its complete discussion and its title.
  await updateMessage(db, 'lost', { deletedAt: NOW });

  const run = createKnowledgeModelRun();
  const reads = buildKnowledgeModelReads({
    db,
    projectId,
    budgets: BUDGETS,
    snapshot: { cards: [card], connections: [] },
    run,
  });

  expect(await reads.discussions('card-1', { limit: 10 })).toEqual({ items: [], nextCursor: null });
  expect(await reads.card('card-1')).toBeNull();
  expect(await reads.overview({ limit: 10 })).toEqual({ items: [], nextCursor: null });
  expect(await reads.search('Topic', { limit: 10 })).toEqual({ items: [], nextCursor: null });
  expect(run.presentedGraphIds.size).toBe(0);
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
  // The to card is hidden as a whole, so the compact list
  // hides the incident connection and its endpoint title.
  const list = await unavailable.connections('from-card', { limit: 10 });
  expect(list).toEqual({ items: [], nextCursor: null });
  expect(await unavailable.card('to-card')).toBeNull();
});

async function cyclicGraph(
  db: SqlDriver,
  projectId: string,
  threadId: string,
): Promise<{ cards: KnowledgeCard[]; connections: KnowledgeConnection[] }> {
  await addMessage(db, { id: 'from', threadId, role: 'user', content: 'From source.' });
  await addMessage(db, { id: 'to', threadId, parentId: 'from', role: 'assistant', content: 'To source.' });
  const fromRef = await refFor(db, projectId, 'from');
  const toRef = await refFor(db, projectId, 'to');
  const makeCard = (id: string, ref: KnowledgeSourceRef): KnowledgeCard => ({
    id,
    parentId: null,
    title: id,
    description: `${id} description.`,
    aliases: [],
    discussions: [{ summary: `${id} discussion.`, sources: [ref] }],
    revision: 1,
  });
  const makeLink = (id: string, fromId: string, toId: string): KnowledgeConnection => ({
    id,
    fromId,
    toId,
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources: [fromRef],
    toSources: [toRef],
    revision: 1,
  });
  const cards = [makeCard('a', fromRef), makeCard('b', toRef)];
  const connections = [makeLink('link-a', 'a', 'b'), makeLink('link-b', 'b', 'a')];
  await db.transaction(async (tx) => {
    for (const card of cards) await writeKnowledgeCard(tx, projectId, card);
    for (const connection of connections) await writeKnowledgeConnection(tx, projectId, connection);
  });
  return { cards, connections };
}

test('repeated card and connection reads return authorized data after listing', async () => {
  const db = await testDb();
  const { projectId, threadId } = await setupProject(db);
  const { cards, connections } = await cyclicGraph(db, projectId, threadId);
  const run: KnowledgeModelRun = createKnowledgeModelRun();
  const reads = buildKnowledgeModelReads({
    db,
    projectId,
    budgets: BUDGETS,
    snapshot: { cards, connections },
    run,
  });
  // Listing edges from one endpoint does not consume them
  // for a later endpoint, a repeated list, or a direct read.
  expect((await reads.connections('a', { limit: 10 })).items.map((item) => item.id)).toEqual([
    'link-a',
    'link-b',
  ]);
  expect((await reads.connections('b', { limit: 10 })).items.map((item) => item.id)).toEqual([
    'link-a',
    'link-b',
  ]);
  expect((await reads.connections('a', { limit: 10 })).items.map((item) => item.id)).toEqual([
    'link-a',
    'link-b',
  ]);
  const firstConnection = await reads.connection('link-a');
  expect(firstConnection?.id).toBe('link-a');
  expect(firstConnection?.fromSourceHandles).toHaveLength(1);
  expect(firstConnection?.toSourceHandles).toHaveLength(1);
  expect((await reads.connection('link-a'))?.id).toBe('link-a');
  expect((await reads.card('a'))?.id).toBe('a');
  expect((await reads.card('a'))?.id).toBe('a');
  expect(run.presentedGraphIds.has('a')).toBe(true);
  expect(run.presentedGraphIds.has('b')).toBe(true);
  expect(run.presentedGraphIds.has('link-a')).toBe(true);
});

test('repeated reads still spend the shared call and text budgets', async () => {
  const db = await testDb();
  const { projectId, threadId } = await setupProject(db);
  const { cards, connections } = await cyclicGraph(db, projectId, threadId);
  const snapshot = { cards, connections };
  const callLimited = buildKnowledgeModelReads({
    db,
    projectId,
    budgets: { ...BUDGETS, maxReadCalls: 1 },
    snapshot,
    run: createKnowledgeModelRun(),
  });
  expect((await callLimited.card('a'))?.id).toBe('a');
  expect(await callLimited.card('a')).toBeNull();
  // Card a costs its title and description: 1 + 14 chars.
  const textLimited = buildKnowledgeModelReads({
    db,
    projectId,
    budgets: { ...BUDGETS, maxReadTextChars: 15 },
    snapshot,
    run: createKnowledgeModelRun(),
  });
  expect((await textLimited.card('a'))?.id).toBe('a');
  expect(await textLimited.card('a')).toBeNull();
});

test('connections paginate by offset over the full adjacent list', async () => {
  const db = await testDb();
  const { projectId, threadId } = await setupProject(db);
  const { cards, connections } = await cyclicGraph(db, projectId, threadId);
  const reads = buildKnowledgeModelReads({
    db,
    projectId,
    budgets: BUDGETS,
    snapshot: { cards, connections },
    run: createKnowledgeModelRun(),
  });
  const first = await reads.connections('a', { limit: 1 });
  expect(first.items.map((item) => item.id)).toEqual(['link-a']);
  expect(first.nextCursor).toBe('1');
  const second = await reads.connections('a', { limit: 1, cursor: first.nextCursor ?? undefined });
  expect(second.items.map((item) => item.id)).toEqual(['link-b']);
  expect(second.nextCursor).toBeNull();
  // The cursor still names the same offset on the stable
  // list after both pages were presented.
  const repeatedFirst = await reads.connections('a', { limit: 1 });
  expect(repeatedFirst.items.map((item) => item.id)).toEqual(['link-a']);
  expect(repeatedFirst.nextCursor).toBe('1');
  const repeatedSecond = await reads.connections('a', { limit: 1, cursor: repeatedFirst.nextCursor ?? undefined });
  expect(repeatedSecond.items.map((item) => item.id)).toEqual(['link-b']);
  expect(repeatedSecond.nextCursor).toBeNull();
  expect((await reads.connections('b', { limit: 10 })).items.map((item) => item.id)).toEqual([
    'link-a',
    'link-b',
  ]);
});

test('model reads stay in the bound project and hide a foreign source card', async () => {
  const db = await testDb();
  const own = await setupProject(db);
  const foreign = await setupProject(db);
  await addMessage(db, { id: 'own-msg', threadId: own.threadId, role: 'user', content: 'Own source.' });
  await addMessage(db, { id: 'foreign-msg', threadId: foreign.threadId, role: 'user', content: 'Foreign source.' });
  const ownRef = await refFor(db, own.projectId, 'own-msg');
  const foreignRef = await refFor(db, foreign.projectId, 'foreign-msg');
  const ownCard: KnowledgeCard = {
    id: 'own-card',
    parentId: null,
    title: 'Own card',
    description: 'Own card description.',
    aliases: [],
    discussions: [{ summary: 'Own discussion.', sources: [ownRef] }],
    revision: 1,
  };
  const foreignCard: KnowledgeCard = {
    id: 'foreign-card',
    parentId: null,
    title: 'Foreign marker card',
    description: 'Foreign marker description.',
    aliases: ['foreign-marker'],
    discussions: [{ summary: 'Foreign discussion.', sources: [foreignRef] }],
    revision: 1,
  };
  const reads = buildKnowledgeModelReads({
    db,
    projectId: own.projectId,
    budgets: BUDGETS,
    snapshot: { cards: [ownCard, foreignCard], connections: [] },
    run: createKnowledgeModelRun(),
  });
  expect((await reads.overview({ limit: 10 })).items.map((item) => item.id)).toEqual(['own-card']);
  expect(await reads.card('foreign-card')).toBeNull();
  expect((await reads.search('foreign-marker', { limit: 10 })).items).toEqual([]);
  expect((await reads.search('Own', { limit: 10 })).items.map((item) => item.id)).toEqual([
    'own-card',
  ]);
  expect(await reads.card('own-card')).not.toBeNull();
});

test('discussions paginate by distinct cursor', async () => {
  const db = await testDb();
  const { projectId, threadId } = await setupProject(db);
  await addMessage(db, { id: 'good-1', threadId, role: 'user', content: 'Good first source.' });
  await addMessage(db, { id: 'good-2', threadId, parentId: 'good-1', role: 'assistant', content: 'Good second source.' });
  const good1 = await refFor(db, projectId, 'good-1');
  const good2 = await refFor(db, projectId, 'good-2');
  const card: KnowledgeCard = {
    id: 'card-1',
    parentId: null,
    title: 'Topic',
    description: 'Topic description.',
    aliases: [],
    discussions: [
      { summary: 'First discussion.', sources: [good1] },
      { summary: 'Second discussion.', sources: [good2] },
    ],
    revision: 1,
  };
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, projectId, card);
  });
  const reads = buildKnowledgeModelReads({
    db,
    projectId,
    budgets: BUDGETS,
    snapshot: { cards: [card], connections: [] },
    run: createKnowledgeModelRun(),
  });
  const first = await reads.discussions('card-1', { limit: 1 });
  expect(first.items.map((item) => item.summary)).toEqual(['First discussion.']);
  expect(first.nextCursor).toBe('1');
  const second = await reads.discussions('card-1', { limit: 1, cursor: first.nextCursor ?? undefined });
  expect(second.items.map((item) => item.summary)).toEqual(['Second discussion.']);
  expect(second.nextCursor).toBeNull();
});
