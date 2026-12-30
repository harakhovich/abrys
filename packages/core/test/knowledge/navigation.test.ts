import { expect, test } from 'bun:test';
import {
  createProject,
  getKnowledgeCard,
  getKnowledgeChildren,
  getKnowledgeConnections,
  getKnowledgeDiscussions,
  getKnowledgeMapOverview,
  getKnowledgeSourcePreview,
  searchKnowledgeCards,
  setKnowledgeConnectionSuppressed,
  loadVisibleGraph,
  type KnowledgeCard,
  type KnowledgeConnection,
  type KnowledgeSourceRef,
} from '../../src';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import type { MessageRole } from '../../src/domain/types';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  getKnowledgeCard as storageGetKnowledgeCard,
  writeKnowledgeCard,
  writeKnowledgeConnection,
  listKnowledgeConnections,
} from '../../src/knowledge/storage';
import { testCtx, testDb } from '../helpers';
import {
  knowledgeSourceRefKey,
  type KnowledgeSourceStateStatus,
} from '../../src/knowledge/sourceState';
import { projectKnowledgeVisibility } from '../../src/knowledge/visibility';

const NOW = '2026-01-01T00:00:00.000Z';

type Setup = {
  db: SqlDriver;
  projectId: string;
  foreignProjectId: string;
  seedRef: KnowledgeSourceRef;
  seedAnswerRef: KnowledgeSourceRef;
  lostRef: KnowledgeSourceRef;
  editRef: KnowledgeSourceRef;
  spanRef: KnowledgeSourceRef;
};

async function addMessage(
  db: SqlDriver,
  input: {
    id: string;
    threadId: string;
    parentId?: string | null;
    role: MessageRole;
    content: string;
  },
): Promise<void> {
  await insertMessage(db, {
    id: input.id,
    threadId: input.threadId,
    parentId: input.parentId ?? null,
    role: input.role,
    content: input.content,
    now: NOW,
  });
}

async function refFor(
  db: SqlDriver,
  projectId: string,
  messageId: string,
): Promise<KnowledgeSourceRef> {
  const sources = await listChatKnowledgeSources(db, projectId);
  const found = sources.find(
    (source) => source.ref.kind === 'message' && source.ref.messageId === messageId,
  );
  if (!found) throw new Error(`No source for ${messageId}.`);
  return found.ref;
}

async function writeCards(
  db: SqlDriver,
  projectId: string,
  cards: readonly KnowledgeCard[],
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const card of cards) await writeKnowledgeCard(tx, projectId, card);
  });
}

async function writeConnections(
  db: SqlDriver,
  projectId: string,
  connections: readonly KnowledgeConnection[],
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const connection of connections) await writeKnowledgeConnection(tx, projectId, connection);
  });
}

function padded(index: number): string {
  return String(index).padStart(2, '0');
}

async function setup(): Promise<Setup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Navigation' });
  const foreign = await createProject(ctx, { title: 'Foreign' });
  const chat = await createChat(db, { projectId: project.id, title: 'Chat', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  const threadId = chat.mainThreadId;
  await addMessage(db, { id: 'seed', threadId, role: 'user', content: 'Seed discussion text.' });
  await addMessage(db, {
    id: 'seed-a',
    threadId,
    parentId: 'seed',
    role: 'assistant',
    content: 'Seed answer text.',
  });
  await addMessage(db, {
    id: 'lost',
    threadId,
    parentId: 'seed-a',
    role: 'user',
    content: 'Lost source text that must hide.',
  });
  await addMessage(db, {
    id: 'editme',
    threadId,
    parentId: 'lost',
    role: 'user',
    content: 'Original editme text.',
  });
  await addMessage(db, {
    id: 'spanmsg',
    threadId,
    parentId: 'editme',
    role: 'assistant',
    content: 'Alpha beta gamma.',
  });

  const seedRef = await refFor(db, project.id, 'seed');
  const seedAnswerRef = await refFor(db, project.id, 'seed-a');
  const lostRef = await refFor(db, project.id, 'lost');
  const editRef = await refFor(db, project.id, 'editme');
  const spanRef = await refFor(db, project.id, 'spanmsg');

  const roots: KnowledgeCard[] = [];
  for (let index = 0; index < 35; index += 1) {
    const id = `card-${padded(index)}`;
    const discussions: KnowledgeCard['discussions'] =
      index === 0
        ? [
            { summary: 'First root discussion.', sources: [seedRef] },
            { summary: 'Second root discussion.', sources: [seedRef] },
            { summary: 'Third root discussion.', sources: [seedRef] },
          ]
        : [{ summary: `Root ${index} discussion.`, sources: [seedRef] }];
    roots.push({
      id,
      parentId: null,
      title: `Root ${index}`,
      description:
        index === 33 ? 'Root 33 has a unique-description-phrase.' : `Root ${index} description.`,
      aliases: index === 34 ? ['quixotic-zephyr'] : [],
      discussions,
      revision: 1,
    });
  }
  const children: KnowledgeCard[] = [
    {
      id: 'child-00',
      parentId: 'card-00',
      title: 'Child zero',
      description: 'Child zero description.',
      aliases: [],
      discussions: [{ summary: 'Child discussion.', sources: [seedRef] }],
      revision: 1,
    },
    {
      id: 'child-01',
      parentId: 'card-00',
      title: 'Child one',
      description: 'Child one description.',
      aliases: [],
      discussions: [{ summary: 'Child discussion.', sources: [seedRef] }],
      revision: 1,
    },
    {
      id: 'child-02',
      parentId: 'card-00',
      title: 'Child two',
      description: 'Child two description.',
      aliases: [],
      discussions: [{ summary: 'Child discussion.', sources: [seedRef] }],
      revision: 1,
    },
    {
      id: 'child-10',
      parentId: 'card-01',
      title: 'Child ten',
      description: 'Child ten description.',
      aliases: [],
      discussions: [{ summary: 'Child discussion.', sources: [seedRef] }],
      revision: 1,
    },
  ];
  const lostCard: KnowledgeCard = {
    id: 'lost-card',
    parentId: null,
    title: 'Lost card',
    description: 'Lost card description.',
    aliases: [],
    discussions: [
      { summary: 'Good discussion.', sources: [seedRef] },
      { summary: 'Lost discussion text that must hide.', sources: [lostRef] },
    ],
    summary: {
      markdown: 'Lost summary text that must hide.',
      openQuestions: [],
      generatedFromRevision: 1,
      sources: [lostRef],
    },
    revision: 1,
  };
  await writeCards(db, project.id, [...roots, ...children, lostCard]);
  await writeCards(db, foreign.id, [
    {
      id: 'foreign-only',
      parentId: null,
      title: 'Quixotic foreign',
      description: 'Foreign description.',
      aliases: [],
      discussions: [],
      revision: 1,
    },
  ]);

  const link = (
    id: string,
    fromId: string,
    toId: string,
    fromSources: readonly KnowledgeSourceRef[],
    toSources: readonly KnowledgeSourceRef[],
    directed = true,
  ): KnowledgeConnection => ({
    id,
    fromId,
    toId,
    directed,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources,
    toSources,
    revision: 1,
  });
  await writeConnections(db, project.id, [
    link('link-a', 'card-00', 'card-01', [seedRef], [seedAnswerRef]),
    link('link-b', 'card-01', 'card-00', [seedRef], [seedAnswerRef]),
    link('link-c', 'card-01', 'card-02', [seedRef], [seedAnswerRef]),
    link('link-d', 'card-02', 'card-01', [seedRef], [seedAnswerRef]),
    link('self-1', 'card-00', 'card-00', [seedRef], [seedAnswerRef], false),
    link('lost-link', 'card-02', 'card-00', [lostRef], [seedRef]),
  ]);

  return {
    db,
    projectId: project.id,
    foreignProjectId: foreign.id,
    seedRef,
    seedAnswerRef,
    lostRef,
    editRef,
    spanRef,
  };
}

test('overview returns roots only, in stable order, with child counts and pagination over 32', async () => {
  const s = await setup();
  const first = await getKnowledgeMapOverview(s.db, s.projectId, { limit: 32 });
  expect(first.items).toHaveLength(32);
  expect(first.items[0]?.id).toBe('card-00');
  expect(first.items[31]?.id).toBe('card-31');
  expect(first.items[0]?.childCount).toBe(3);
  expect(first.items[1]?.childCount).toBe(1);
  expect(first.items[2]?.childCount).toBe(0);
  expect(first.items.some((item) => item.id.startsWith('child-'))).toBe(false);
  expect(first.nextCursor).not.toBeNull();
  if (!first.nextCursor) throw new Error('Overview first page has no cursor.');
  const second = await getKnowledgeMapOverview(s.db, s.projectId, {
    limit: 32,
    cursor: first.nextCursor,
  });
  expect(second.items.map((item) => item.id)).toEqual([
    'card-32',
    'card-33',
    'card-34',
    'lost-card',
  ]);
  expect(second.nextCursor).toBeNull();
  const foreign = await getKnowledgeMapOverview(s.db, s.foreignProjectId, { limit: 32 });
  expect(foreign.items.map((item) => item.id)).toEqual(['foreign-only']);
});

test('children return direct children only with scoped pagination', async () => {
  const s = await setup();
  const first = await getKnowledgeChildren(s.db, s.projectId, 'card-00', { limit: 2 });
  expect(first.items.map((item) => item.id)).toEqual(['child-00', 'child-01']);
  expect(first.nextCursor).not.toBeNull();
  if (!first.nextCursor) throw new Error('Children first page has no cursor.');
  const second = await getKnowledgeChildren(s.db, s.projectId, 'card-00', {
    limit: 2,
    cursor: first.nextCursor,
  });
  expect(second.items.map((item) => item.id)).toEqual(['child-02']);
  expect(second.nextCursor).toBeNull();
  const none = await getKnowledgeChildren(s.db, s.projectId, 'foreign-only', { limit: 10 });
  expect(none).toEqual({ items: [], nextCursor: null });
  const foreignChildren = await getKnowledgeChildren(s.db, s.foreignProjectId, 'card-00', {
    limit: 10,
  });
  expect(foreignChildren).toEqual({ items: [], nextCursor: null });
});

test('card read is scoped and returns freshness for current sources', async () => {
  const s = await setup();
  const card = await getKnowledgeCard(s.db, s.projectId, 'card-00');
  expect(card?.id).toBe('card-00');
  expect(card?.freshness).toBe('fresh');
  expect(card?.discussions).toHaveLength(3);
  expect(card?.summary).toBeUndefined();
  expect(await getKnowledgeCard(s.db, s.foreignProjectId, 'card-00')).toBeNull();
  expect(await getKnowledgeCard(s.db, s.projectId, 'foreign-only')).toBeNull();
  expect(await getKnowledgeCard(s.db, s.projectId, 'missing')).toBeNull();
});

test('connections return real incoming and outgoing neighbors, including a cycle and a self link', async () => {
  const s = await setup();
  const first = await getKnowledgeConnections(s.db, s.projectId, 'card-01', { limit: 2 });
  expect(first.items.map((item) => item.id)).toEqual(['link-a', 'link-b']);
  expect(first.items[0]?.direction).toBe('incoming');
  expect(first.items[0]?.neighborId).toBe('card-00');
  expect(first.items[0]?.neighborTitle).toBe('Root 0');
  expect(first.items[1]?.direction).toBe('outgoing');
  expect(first.items[1]?.neighborId).toBe('card-00');
  expect(first.nextCursor).not.toBeNull();
  if (!first.nextCursor) throw new Error('Connections first page has no cursor.');
  const second = await getKnowledgeConnections(s.db, s.projectId, 'card-01', {
    limit: 2,
    cursor: first.nextCursor,
  });
  expect(second.items.map((item) => item.id)).toEqual(['link-c', 'link-d']);
  expect(second.items[0]?.direction).toBe('outgoing');
  expect(second.items[0]?.neighborId).toBe('card-02');
  expect(second.items[1]?.direction).toBe('incoming');
  expect(second.items[1]?.neighborId).toBe('card-02');
  expect(second.nextCursor).toBeNull();

  const fromZero = await getKnowledgeConnections(s.db, s.projectId, 'card-00', { limit: 32 });
  expect(fromZero.items.map((item) => item.id)).toEqual([
    'link-a',
    'link-b',
    'lost-link',
    'self-1',
  ]);
  const selfLink = fromZero.items.find((item) => item.id === 'self-1');
  expect(selfLink?.direction).toBe('both');
  expect(selfLink?.neighborId).toBe('card-00');
  const foreign = await getKnowledgeConnections(s.db, s.foreignProjectId, 'card-01', { limit: 32 });
  expect(foreign).toEqual({ items: [], nextCursor: null });
});

test('discussions paginate in stored order', async () => {
  const s = await setup();
  const first = await getKnowledgeDiscussions(s.db, s.projectId, 'card-00', { limit: 2 });
  expect(first.items.map((item) => item.summary)).toEqual([
    'First root discussion.',
    'Second root discussion.',
  ]);
  expect(first.nextCursor).not.toBeNull();
  if (!first.nextCursor) throw new Error('Discussions first page has no cursor.');
  const second = await getKnowledgeDiscussions(s.db, s.projectId, 'card-00', {
    limit: 2,
    cursor: first.nextCursor,
  });
  expect(second.items.map((item) => item.summary)).toEqual(['Third root discussion.']);
  expect(second.nextCursor).toBeNull();
  expect(await getKnowledgeDiscussions(s.db, s.foreignProjectId, 'card-00', { limit: 10 })).toEqual(
    { items: [], nextCursor: null },
  );
});

test('search matches title, alias, and description across all cards before pagination', async () => {
  const s = await setup();
  const byAlias = await searchKnowledgeCards(s.db, s.projectId, 'QUIXOTIC-ZEPHYR', { limit: 32 });
  expect(byAlias.items.map((item) => item.id)).toEqual(['card-34']);
  expect(byAlias.nextCursor).toBeNull();
  const byDescription = await searchKnowledgeCards(s.db, s.projectId, 'unique-description-phrase', {
    limit: 32,
  });
  expect(byDescription.items.map((item) => item.id)).toEqual(['card-33']);
  const byTitle = await searchKnowledgeCards(s.db, s.projectId, 'root 34', { limit: 32 });
  expect(byTitle.items.map((item) => item.id)).toEqual(['card-34']);
  const first = await searchKnowledgeCards(s.db, s.projectId, 'root', { limit: 32 });
  expect(first.items).toHaveLength(32);
  expect(first.nextCursor).not.toBeNull();
  if (!first.nextCursor) throw new Error('Search first page has no cursor.');
  const second = await searchKnowledgeCards(s.db, s.projectId, 'root', {
    limit: 32,
    cursor: first.nextCursor,
  });
  expect(second.items.map((item) => item.id)).toEqual(['card-32', 'card-33', 'card-34']);
  expect(second.nextCursor).toBeNull();
  expect(await searchKnowledgeCards(s.db, s.projectId, '   ', { limit: 10 })).toEqual({
    items: [],
    nextCursor: null,
  });
  expect(await searchKnowledgeCards(s.db, s.foreignProjectId, 'quixotic', { limit: 10 })).toEqual({
    items: [
      {
        id: 'foreign-only',
        parentId: null,
        title: 'Quixotic foreign',
        description: 'Foreign description.',
        childCount: 0,
      },
    ],
    nextCursor: null,
  });
  expect(
    (await searchKnowledgeCards(s.db, s.projectId, 'quixotic foreign', { limit: 10 })).items,
  ).toHaveLength(0);
});

test('source preview returns exact text for a span and a full message, scoped to the project', async () => {
  const s = await setup();
  if (s.spanRef.kind !== 'message') throw new Error('Span ref is not a message.');
  const preview = await getKnowledgeSourcePreview(s.db, s.projectId, {
    ...s.spanRef,
    span: { start: 0, end: 10 },
  });
  expect(preview).toEqual({
    status: 'available',
    ref: { ...s.spanRef, span: { start: 0, end: 10 } },
    text: 'Alpha beta',
    role: 'assistant',
  });
  const full = await getKnowledgeSourcePreview(s.db, s.projectId, s.seedRef);
  expect(full.status).toBe('available');
  if (full.status === 'available') expect(full.text).toBe('Seed discussion text.');
  expect(await getKnowledgeSourcePreview(s.db, s.foreignProjectId, s.seedRef)).toEqual({
    status: 'unavailable',
  });
  const passageRef: KnowledgeSourceRef = {
    kind: 'passage',
    materialId: 'mat-1',
    version: 'v1',
    page: 1,
    span: { start: 0, end: 3 },
  };
  expect(await getKnowledgeSourcePreview(s.db, s.projectId, passageRef)).toEqual({
    status: 'unavailable',
  });
});

test('lost sources hide the whole card and affected connections before any refresh', async () => {
  const s = await setup();
  await updateMessage(s.db, 'lost', { deletedAt: NOW });
  await updateMessage(s.db, 'editme', { content: 'Changed editme text.' });

  expect(await getKnowledgeSourcePreview(s.db, s.projectId, s.lostRef)).toEqual({
    status: 'unavailable',
  });
  expect(await getKnowledgeSourcePreview(s.db, s.projectId, s.editRef)).toEqual({
    status: 'superseded',
  });
  const lostPreview = await getKnowledgeSourcePreview(s.db, s.projectId, s.lostRef);
  expect('text' in lostPreview).toBe(false);

  // One unavailable discussion source hides the whole card,
  // including its current discussion and its title. Reads
  // enforce this without a reconcile refresh.
  expect(await getKnowledgeCard(s.db, s.projectId, 'lost-card')).toBeNull();
  expect(
    await getKnowledgeDiscussions(s.db, s.projectId, 'lost-card', { limit: 10 }),
  ).toEqual({ items: [], nextCursor: null });
  expect(await getKnowledgeChildren(s.db, s.projectId, 'lost-card', { limit: 10 })).toEqual({
    items: [],
    nextCursor: null,
  });
  expect(await getKnowledgeConnections(s.db, s.projectId, 'lost-card', { limit: 10 })).toEqual({
    items: [],
    nextCursor: null,
  });
  expect(
    (await searchKnowledgeCards(s.db, s.projectId, 'Lost card', { limit: 10 })).items,
  ).toEqual([]);
  const overview = await getKnowledgeMapOverview(s.db, s.projectId, { limit: 32 });
  expect(overview.items.some((item) => item.id === 'lost-card')).toBe(false);
  if (!overview.nextCursor) throw new Error('Overview first page has no cursor.');
  const overviewSecond = await getKnowledgeMapOverview(s.db, s.projectId, {
    limit: 32,
    cursor: overview.nextCursor,
  });
  expect(overviewSecond.items.map((item) => item.id)).toEqual(['card-32', 'card-33', 'card-34']);

  const fromZero = await getKnowledgeConnections(s.db, s.projectId, 'card-00', { limit: 32 });
  expect(fromZero.items.map((item) => item.id)).toEqual(['link-a', 'link-b', 'self-1']);
  const fromTwo = await getKnowledgeConnections(s.db, s.projectId, 'card-02', { limit: 32 });
  expect(fromTwo.items.map((item) => item.id)).toEqual(['link-c', 'link-d']);
  expect(JSON.stringify(fromZero)).not.toContain('Lost card');

  const stored = await storageGetKnowledgeCard(s.db, s.projectId, 'lost-card');
  expect(stored?.discussions).toHaveLength(2);
  expect(stored?.summary?.markdown).toBe('Lost summary text that must hide.');
});

type HiddenVisibilitySetup = {
  db: SqlDriver;
  projectId: string;
};

async function setupHiddenVisibility(): Promise<HiddenVisibilitySetup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Hidden visibility' });
  const chat = await createChat(db, { projectId: project.id, title: 'Chat', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  const threadId = chat.mainThreadId;
  await addMessage(db, { id: 'good', threadId, role: 'user', content: 'Good discussion text.' });
  await addMessage(db, {
    id: 'good-2',
    threadId,
    parentId: 'good',
    role: 'assistant',
    content: 'Good second discussion text.',
  });
  await addMessage(db, {
    id: 'lost',
    threadId,
    parentId: 'good-2',
    role: 'user',
    content: 'Hidden discussion text.',
  });
  await addMessage(db, {
    id: 'editme',
    threadId,
    parentId: 'lost',
    role: 'user',
    content: 'Original superseded text.',
  });
  const goodRef = await refFor(db, project.id, 'good');
  const good2Ref = await refFor(db, project.id, 'good-2');
  const lostRef = await refFor(db, project.id, 'lost');
  const editRef = await refFor(db, project.id, 'editme');
  const cards: KnowledgeCard[] = [
    {
      id: 'visible-root',
      parentId: null,
      title: 'Visible root',
      description: 'Visible root description.',
      aliases: [],
      discussions: [{ summary: 'Visible root discussion.', sources: [goodRef] }],
      revision: 1,
    },
    {
      id: 'hidden-parent',
      parentId: 'visible-root',
      title: 'Hidden title secret-hidden-marker',
      description: 'Hidden description secret-hidden-marker.',
      aliases: ['secret-hidden-alias'],
      discussions: [{ summary: 'Hidden discussion.', sources: [lostRef] }],
      summary: {
        markdown: 'Hidden summary secret-hidden-marker.',
        openQuestions: [],
        generatedFromRevision: 1,
        sources: [lostRef],
      },
      revision: 1,
    },
    {
      id: 'visible-child',
      parentId: 'hidden-parent',
      title: 'Visible child',
      description: 'Visible child description.',
      aliases: [],
      discussions: [{ summary: 'Visible child discussion.', sources: [goodRef] }],
      revision: 1,
    },
    {
      id: 'visible-neighbor',
      parentId: null,
      title: 'Visible neighbor',
      description: 'Visible neighbor description.',
      aliases: [],
      discussions: [{ summary: 'Visible neighbor discussion.', sources: [good2Ref] }],
      revision: 1,
    },
    {
      id: 'summary-only',
      parentId: null,
      title: 'Summary only',
      description: 'Summary only description.',
      aliases: [],
      discussions: [{ summary: 'Summary only discussion.', sources: [goodRef] }],
      summary: {
        markdown: 'Summary only text that must hide.',
        openQuestions: [],
        generatedFromRevision: 1,
        sources: [lostRef],
      },
      revision: 1,
    },
    {
      id: 'superseded-only',
      parentId: null,
      title: 'Superseded only',
      description: 'Superseded only description.',
      aliases: [],
      discussions: [{ summary: 'Superseded only discussion.', sources: [editRef] }],
      revision: 1,
    },
    {
      id: 'unrelated',
      parentId: null,
      title: 'Unrelated topic',
      description: 'Unrelated topic description.',
      aliases: [],
      discussions: [{ summary: 'Unrelated discussion.', sources: [goodRef] }],
      revision: 1,
    },
  ];
  await writeCards(db, project.id, cards);
  const link = (
    id: string,
    fromId: string,
    toId: string,
    fromSources: readonly KnowledgeSourceRef[],
    toSources: readonly KnowledgeSourceRef[],
  ): KnowledgeConnection => ({
    id,
    fromId,
    toId,
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources,
    toSources,
    revision: 1,
  });
  await writeConnections(db, project.id, [
    link('hidden-neighbor-link', 'hidden-parent', 'visible-neighbor', [goodRef], [good2Ref]),
    link('root-neighbor-link', 'visible-root', 'visible-neighbor', [goodRef], [good2Ref]),
    link('hidden-child-link', 'hidden-parent', 'visible-child', [goodRef], [goodRef]),
  ]);
  return { db, projectId: project.id };
}

test('hidden parent is reparented away and no read exposes its marker', async () => {
  const s = await setupHiddenVisibility();
  const before = await getKnowledgeChildren(s.db, s.projectId, 'visible-root', { limit: 10 });
  expect(before.items.map((item) => item.id)).toEqual(['hidden-parent']);
  await updateMessage(s.db, 'lost', { deletedAt: NOW });
  await updateMessage(s.db, 'editme', { content: 'Changed superseded text.' });

  const overview = await getKnowledgeMapOverview(s.db, s.projectId, { limit: 32 });
  expect(overview.items.map((item) => item.id)).toEqual([
    'summary-only',
    'superseded-only',
    'unrelated',
    'visible-neighbor',
    'visible-root',
  ]);
  const root = overview.items.find((item) => item.id === 'visible-root');
  if (!root) throw new Error('Overview has no visible root.');
  expect(root.childCount).toBe(1);
  expect(JSON.stringify(overview)).not.toContain('secret-hidden');

  const children = await getKnowledgeChildren(s.db, s.projectId, 'visible-root', { limit: 10 });
  expect(children.items.map((item) => item.id)).toEqual(['visible-child']);
  expect(children.items[0]?.parentId).toBe('visible-root');
  expect(await getKnowledgeChildren(s.db, s.projectId, 'hidden-parent', { limit: 10 })).toEqual({
    items: [],
    nextCursor: null,
  });

  expect(await getKnowledgeCard(s.db, s.projectId, 'hidden-parent')).toBeNull();
  const child = await getKnowledgeCard(s.db, s.projectId, 'visible-child');
  expect(child?.parentId).toBe('visible-root');
  expect(child?.freshness).toBe('fresh');
  expect(await getKnowledgeDiscussions(s.db, s.projectId, 'hidden-parent', { limit: 10 })).toEqual(
    { items: [], nextCursor: null },
  );

  const summaryOnly = await getKnowledgeCard(s.db, s.projectId, 'summary-only');
  expect(summaryOnly?.freshness).toBe('stale');
  expect(summaryOnly?.summary).toBeUndefined();
  expect(summaryOnly?.discussions.map((discussion) => discussion.summary)).toEqual([
    'Summary only discussion.',
  ]);
  const supersededOnly = await getKnowledgeCard(s.db, s.projectId, 'superseded-only');
  expect(supersededOnly?.freshness).toBe('stale');
  expect(supersededOnly?.discussions).toHaveLength(1);
  const unrelated = await getKnowledgeCard(s.db, s.projectId, 'unrelated');
  expect(unrelated?.title).toBe('Unrelated topic');

  for (const query of ['secret-hidden-marker', 'secret-hidden-alias', 'Hidden title']) {
    expect((await searchKnowledgeCards(s.db, s.projectId, query, { limit: 10 })).items).toEqual([]);
  }
  expect(
    (await searchKnowledgeCards(s.db, s.projectId, 'Unrelated', { limit: 10 })).items.map(
      (item) => item.id,
    ),
  ).toEqual(['unrelated']);
  const visibleSearch = await searchKnowledgeCards(s.db, s.projectId, 'Visible', { limit: 10 });
  expect(visibleSearch.items.map((item) => item.id)).toEqual([
    'visible-child',
    'visible-neighbor',
    'visible-root',
  ]);

  const neighbor = await getKnowledgeConnections(s.db, s.projectId, 'visible-neighbor', {
    limit: 10,
  });
  expect(neighbor.items.map((item) => item.id)).toEqual(['root-neighbor-link']);
  expect(neighbor.items[0]?.neighborTitle).toBe('Visible root');
  expect(JSON.stringify(neighbor)).not.toContain('secret-hidden');
  expect(await getKnowledgeConnections(s.db, s.projectId, 'hidden-parent', { limit: 10 })).toEqual(
    { items: [], nextCursor: null },
  );
});

test('visibility projection hides unclassifiable discussion sources and reparents chains', () => {
  const goodRef: KnowledgeSourceRef = {
    kind: 'message',
    chatId: 'chat-1',
    threadId: 'thread-1',
    messageId: 'good',
    version: 'v1',
  };
  const passageRef: KnowledgeSourceRef = {
    kind: 'passage',
    materialId: 'mat-1',
    version: 'v1',
    page: 1,
    span: { start: 0, end: 3 },
  };
  const cards: KnowledgeCard[] = [
    {
      id: 'root',
      parentId: null,
      title: 'Root',
      description: 'Root description.',
      aliases: [],
      discussions: [{ summary: 'Root discussion.', sources: [goodRef] }],
      revision: 1,
    },
    {
      id: 'hidden-middle',
      parentId: 'root',
      title: 'Hidden middle',
      description: 'Hidden middle description.',
      aliases: [],
      discussions: [{ summary: 'Hidden discussion.', sources: [passageRef] }],
      revision: 1,
    },
    {
      id: 'hidden-leaf',
      parentId: 'hidden-middle',
      title: 'Hidden leaf',
      description: 'Hidden leaf description.',
      aliases: [],
      discussions: [{ summary: 'Hidden leaf discussion.', sources: [passageRef] }],
      revision: 1,
    },
    {
      id: 'visible-grandchild',
      parentId: 'hidden-leaf',
      title: 'Visible grandchild',
      description: 'Visible grandchild description.',
      aliases: [],
      discussions: [{ summary: 'Visible discussion.', sources: [goodRef] }],
      revision: 1,
    },
    {
      id: 'no-discussion',
      parentId: null,
      title: 'No discussion',
      description: 'No discussion description.',
      aliases: [],
      discussions: [],
      revision: 1,
    },
  ];
  const statusByKey = new Map<string, KnowledgeSourceStateStatus>([
    [knowledgeSourceRefKey(goodRef), 'current'],
  ]);
  const projected = projectKnowledgeVisibility(cards, [], statusByKey);
  expect(projected.cards.map((card) => card.id)).toEqual([
    'root',
    'visible-grandchild',
    'no-discussion',
  ]);
  expect(projected.cardById.get('visible-grandchild')?.parentId).toBe('root');
  expect([...projected.hiddenCardIds].sort()).toEqual(['hidden-leaf', 'hidden-middle']);
  expect(cards[1]?.parentId).toBe('root');
});

test('reads do not mutate stored knowledge rows', async () => {
  const s = await setup();
  const before = await s.db.select<{ count: number }>(
    'SELECT COUNT(*) AS count FROM knowledge_cards WHERE project_id = $1',
    [s.projectId],
  );
  await getKnowledgeMapOverview(s.db, s.projectId, { limit: 32 });
  await getKnowledgeCard(s.db, s.projectId, 'card-00');
  await getKnowledgeChildren(s.db, s.projectId, 'card-00', { limit: 10 });
  await getKnowledgeConnections(s.db, s.projectId, 'card-00', { limit: 32 });
  await getKnowledgeDiscussions(s.db, s.projectId, 'card-00', { limit: 10 });
  await searchKnowledgeCards(s.db, s.projectId, 'root', { limit: 10 });
  await getKnowledgeSourcePreview(s.db, s.projectId, s.seedRef);
  const after = await s.db.select<{ count: number }>(
    'SELECT COUNT(*) AS count FROM knowledge_cards WHERE project_id = $1',
    [s.projectId],
  );
  expect(after[0]?.count).toBe(before[0]?.count);
  const stored = await storageGetKnowledgeCard(s.db, s.projectId, 'lost-card');
  expect(stored?.discussions).toHaveLength(2);
});

test('cursors are validated by scope and scope key', async () => {
  const s = await setup();
  const overview = await getKnowledgeMapOverview(s.db, s.projectId, { limit: 5 });
  if (!overview.nextCursor) throw new Error('Overview first page has no cursor.');
  await expect(
    getKnowledgeChildren(s.db, s.projectId, 'card-00', { limit: 5, cursor: overview.nextCursor }),
  ).rejects.toThrow('Knowledge navigation cursor is invalid.');
  await expect(
    getKnowledgeMapOverview(s.db, s.projectId, { limit: 5, cursor: 'bogus' }),
  ).rejects.toThrow('Knowledge navigation cursor is invalid.');
  const search = await searchKnowledgeCards(s.db, s.projectId, 'root', { limit: 5 });
  if (!search.nextCursor) throw new Error('Search first page has no cursor.');
  await expect(
    searchKnowledgeCards(s.db, s.projectId, 'child', { limit: 5, cursor: search.nextCursor }),
  ).rejects.toThrow('Knowledge navigation cursor is invalid.');
  await expect(getKnowledgeMapOverview(s.db, s.projectId, { limit: 0 })).rejects.toThrow(
    'Knowledge navigation page limit is invalid.',
  );
});

test('connection feedback survives reads and restores the original connection', async () => {
  const { db, projectId, foreignProjectId } = await setup();
  const original = (await listKnowledgeConnections(db, projectId)).find(({ id }) => id === 'link-a');
  expect(original).toBeDefined();
  expect(await setKnowledgeConnectionSuppressed(db, foreignProjectId, 'link-a', true)).toBe(false);
  expect(await setKnowledgeConnectionSuppressed(db, projectId, 'link-a', true)).toBe(true);
  const reopened = await loadVisibleGraph(db, projectId, undefined);
  expect(reopened.connectionById.has('link-a')).toBe(false);
  expect(reopened.connectionById.has('link-b')).toBe(true);
  const hidden = await loadVisibleGraph(db, projectId, undefined, 'suppressed');
  expect(hidden.connectionById.get('link-a')).toEqual(original);
  expect(await setKnowledgeConnectionSuppressed(db, projectId, 'link-a', false)).toBe(true);
  expect((await loadVisibleGraph(db, projectId, undefined)).connectionById.get('link-a')).toEqual(original);
});
