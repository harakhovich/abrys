import { expect, test } from 'bun:test';
import { createProject, moveChat } from '../../src';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import type { MessageRole } from '../../src/domain/types';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeNote,
  KnowledgeSourceRef,
} from '../../src/knowledge/types';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import { reconcileKnowledgeProject } from '../../src/knowledge/reconcileProject';
import {
  getKnowledgeCard,
  getKnowledgeConnection,
  getKnowledgeGraphState,
  getKnowledgeNote,
  getKnowledgeStreamCheckpoint,
  listKnowledgeCards,
  listKnowledgeConnections,
  writeKnowledgeCard,
  writeKnowledgeConnection,
  writeKnowledgeGraphState,
  writeKnowledgeNote,
  writeKnowledgeStreamCheckpoint,
} from '../../src/knowledge/storage';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';

async function addMessage(
  db: SqlDriver,
  input: { id: string; threadId: string; parentId?: string | null; role: MessageRole; content: string },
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

async function setupChat(db: SqlDriver, projectId: string): Promise<{ chatId: string; threadId: string }> {
  const chat = await createChat(db, { projectId, title: 'Chat', now: NOW });
  return { chatId: chat.id, threadId: chat.mainThreadId! };
}

async function refFor(db: SqlDriver, projectId: string, messageId: string): Promise<KnowledgeSourceRef> {
  const source = (await listChatKnowledgeSources(db, projectId)).find((item) => item.sourceKey === messageId);
  if (!source) throw new Error(`No current source for ${messageId}.`);
  return source.ref;
}

function makeCard(input: {
  id: string;
  parentId?: string | null;
  revision?: number;
  title?: string;
  description?: string;
  aliases?: readonly string[];
  discussions: ReadonlyArray<{ summary: string; sources: readonly KnowledgeSourceRef[] }>;
  summarySources?: readonly KnowledgeSourceRef[];
}): KnowledgeCard {
  const revision = input.revision ?? 1;
  return {
    id: input.id,
    parentId: input.parentId ?? null,
    title: input.title ?? input.id,
    description: input.description ?? `${input.id} description.`,
    aliases: [...(input.aliases ?? [])],
    discussions: input.discussions.map((discussion) => ({
      summary: discussion.summary,
      sources: [...discussion.sources],
    })),
    revision,
    ...(input.summarySources
      ? {
          summary: {
            markdown: `# ${input.id}`,
            openQuestions: [],
            generatedFromRevision: revision,
            sources: [...input.summarySources],
          },
        }
      : {}),
  };
}

function makeConnection(input: {
  id: string;
  fromId: string;
  toId: string;
  fromSources: readonly KnowledgeSourceRef[];
  toSources: readonly KnowledgeSourceRef[];
  revision?: number;
}): KnowledgeConnection {
  return {
    id: input.id,
    fromId: input.fromId,
    toId: input.toId,
    directed: false,
    label: `${input.fromId} to ${input.toId}`,
    explanation: 'One link.',
    origin: 'inference',
    fromSources: [...input.fromSources],
    toSources: [...input.toSources],
    revision: input.revision ?? 1,
  };
}

function makeNote(scope: KnowledgeNote['scope'], sections: KnowledgeNote['sections'], revision = 1): KnowledgeNote {
  return { scope, sections, revision, generatedAt: NOW };
}

async function seed(
  db: SqlDriver,
  projectId: string,
  work: (tx: SqlDriver) => Promise<void>,
): Promise<void> {
  await db.transaction(work);
}

test('an edited source removes discussions once, keeps stale publications, and requeues current evidence', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Edit' });
  const first = await setupChat(db, project.id);
  const second = await setupChat(db, project.id);
  await addMessage(db, { id: 'old-1', threadId: first.threadId, role: 'user', content: 'Twelve months.' });
  await addMessage(db, { id: 'old-2', threadId: first.threadId, parentId: 'old-1', role: 'assistant', content: 'First answer.' });
  await addMessage(db, { id: 'cur', threadId: first.threadId, parentId: 'old-2', role: 'user', content: 'Still current.' });
  await addMessage(db, { id: 'other', threadId: first.threadId, parentId: 'cur', role: 'assistant', content: 'Other message.' });
  await addMessage(db, { id: 'untouched', threadId: second.threadId, role: 'user', content: 'Untouched.' });

  const old1 = await refFor(db, project.id, 'old-1');
  const old2 = await refFor(db, project.id, 'old-2');
  const cur = await refFor(db, project.id, 'cur');
  const keep = await refFor(db, project.id, 'untouched');
  const other = await refFor(db, project.id, 'other');

  await seed(db, project.id, async (tx) => {
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'card-a',
      revision: 3,
      discussions: [
        { summary: 'Old plus current.', sources: [old1, cur] },
        { summary: 'Old only.', sources: [old2] },
      ],
      summarySources: [old1],
    }));
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'card-b',
      revision: 2,
      discussions: [{ summary: 'Keep.', sources: [keep] }],
    }));
    await writeKnowledgeConnection(tx, project.id, makeConnection({
      id: 'edge-1', fromId: 'card-a', toId: 'card-b', fromSources: [old1], toSources: [keep],
    }));
    await writeKnowledgeConnection(tx, project.id, makeConnection({
      id: 'edge-2', fromId: 'card-a', toId: 'card-b', fromSources: [keep], toSources: [keep],
    }));
    await writeKnowledgeNote(tx, project.id, makeNote({ kind: 'project' }, [
      {
        id: 's-stale', title: 'Stale', markdown: 'Stale text.',
        cards: { 'card-a': 3 }, connections: { 'edge-1': 1 }, citations: { c1: old1 },
      },
      {
        id: 's-keep', title: 'Keep', markdown: 'Keep text.',
        cards: { 'card-b': 2 }, connections: { 'edge-2': 1 }, citations: { c1: keep },
      },
    ]));
    await writeKnowledgeStreamCheckpoint(tx, project.id, first.threadId, {
      revision: 1,
      sourceVersions: {
        'old-1': old1.kind === 'message' ? old1.version : '',
        'old-2': old2.kind === 'message' ? old2.version : '',
        cur: cur.kind === 'message' ? cur.version : '',
        other: other.kind === 'message' ? other.version : '',
      },
    });
    await writeKnowledgeStreamCheckpoint(tx, project.id, second.threadId, {
      revision: 5,
      sourceVersions: { untouched: keep.kind === 'message' ? keep.version : '' },
    });
    await writeKnowledgeGraphState(tx, project.id, { revision: 1 });
  });

  await updateMessage(db, 'old-1', { content: 'About nine months.' });
  await updateMessage(db, 'old-2', { content: 'Second answer.' });

  const result = await reconcileKnowledgeProject({ db, projectId: project.id });
  expect(result.changed).toBe(true);
  expect(result.graphChanged).toBe(true);
  expect(result.graphRevision).toBe(2);
  expect(result.repairedStreamKeys).toEqual([first.threadId]);

  const cardA = await getKnowledgeCard(db, project.id, 'card-a');
  expect(cardA?.discussions).toEqual([]);
  expect(cardA?.revision).toBe(4);
  expect(cardA?.summary?.markdown).toBe('# card-a');
  expect((await getKnowledgeCard(db, project.id, 'card-b'))?.revision).toBe(2);
  expect(await getKnowledgeConnection(db, project.id, 'edge-1')).toBeNull();
  expect(await getKnowledgeConnection(db, project.id, 'edge-2')).not.toBeNull();
  const note = await getKnowledgeNote(db, project.id, { kind: 'project' });
  expect(note?.revision).toBe(1);
  expect(note?.sections.map((section) => section.id)).toEqual(['s-stale', 's-keep']);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, first.threadId)).toEqual({
    revision: 2,
    sourceVersions: { other: other.kind === 'message' ? other.version : '' },
  });
  expect(await getKnowledgeStreamCheckpoint(db, project.id, second.threadId)).toEqual({
    revision: 5,
    sourceVersions: { untouched: keep.kind === 'message' ? keep.version : '' },
  });
  expect(await getKnowledgeGraphState(db, project.id)).toEqual({ revision: 2 });

  const repeat = await reconcileKnowledgeProject({ db, projectId: project.id });
  expect(repeat.changed).toBe(false);
  expect(repeat.graphRevision).toBe(2);
  expect((await getKnowledgeCard(db, project.id, 'card-a'))?.revision).toBe(4);
  expect((await getKnowledgeNote(db, project.id, { kind: 'project' }))?.sections.map((section) => section.id))
    .toEqual(['s-stale', 's-keep']);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, first.threadId)).toEqual({
    revision: 2,
    sourceVersions: { other: other.kind === 'message' ? other.version : '' },
  });
});

test('a deleted source removes its card, reparenting children and purging only affected note parts', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Deleted' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'gone', threadId, role: 'user', content: 'Gone.' });
  await addMessage(db, { id: 'keep', threadId, parentId: 'gone', role: 'assistant', content: 'Keep.' });
  const gone = await refFor(db, project.id, 'gone');
  const keep = await refFor(db, project.id, 'keep');

  await seed(db, project.id, async (tx) => {
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'parent', revision: 2,
      discussions: [{ summary: 'Gone.', sources: [gone] }],
      summarySources: [gone],
    }));
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'child', parentId: 'parent', revision: 1,
      discussions: [{ summary: 'Keep.', sources: [keep] }],
    }));
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'independent', revision: 1,
      discussions: [{ summary: 'Keep.', sources: [keep] }],
    }));
    await writeKnowledgeConnection(tx, project.id, makeConnection({
      id: 'edge', fromId: 'parent', toId: 'independent', fromSources: [gone], toSources: [keep],
    }));
    await writeKnowledgeNote(tx, project.id, makeNote({ kind: 'project' }, [
      { id: 's-gone', title: 'Gone', markdown: 'Gone text.', cards: { parent: 2 }, connections: {}, citations: { c: gone } },
      { id: 's-keep', title: 'Keep', markdown: 'Keep text.', cards: { independent: 1 }, connections: {}, citations: { c: keep } },
    ]));
    await writeKnowledgeNote(tx, project.id, makeNote({ kind: 'card', cardId: 'parent' }, [
      { id: 's-card', title: 'Card', markdown: 'Card text.', cards: { parent: 2 }, connections: {}, citations: { c: gone } },
    ]));
    await writeKnowledgeStreamCheckpoint(tx, project.id, threadId, {
      revision: 1,
      sourceVersions: { gone: gone.kind === 'message' ? gone.version : '', keep: keep.kind === 'message' ? keep.version : '' },
    });
    await writeKnowledgeGraphState(tx, project.id, { revision: 3 });
  });

  await updateMessage(db, 'gone', { deletedAt: NOW });
  const result = await reconcileKnowledgeProject({ db, projectId: project.id });

  expect(result.graphRevision).toBe(4);
  expect(await getKnowledgeCard(db, project.id, 'parent')).toBeNull();
  const child = await getKnowledgeCard(db, project.id, 'child');
  expect(child?.parentId).toBeNull();
  expect(child?.revision).toBe(2);
  expect((await getKnowledgeCard(db, project.id, 'independent'))?.revision).toBe(1);
  expect(await getKnowledgeConnection(db, project.id, 'edge')).toBeNull();
  const note = await getKnowledgeNote(db, project.id, { kind: 'project' });
  expect(note?.revision).toBe(2);
  expect(note?.sections.map((section) => section.id)).toEqual(['s-keep']);
  const orphanRows = await db.select<{ n: number }>(
    "SELECT count(*) AS n FROM knowledge_notes WHERE project_id = $1 AND scope_key = 'card/parent'",
    [project.id],
  );
  expect(orphanRows[0]?.n).toBe(0);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({
    revision: 2,
    sourceVersions: { keep: keep.kind === 'message' ? keep.version : '' },
  });
  expect((await reconcileKnowledgeProject({ db, projectId: project.id })).changed).toBe(false);
});

test('a moved chat removes the whole card and requeues its current evidence', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'From' });
  const other = await createProject(ctx, { title: 'To' });
  const first = await setupChat(db, project.id);
  const second = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId: first.threadId, role: 'user', content: 'Moved question.' });
  await addMessage(db, { id: 'r', threadId: second.threadId, role: 'user', content: 'Current question.' });
  const q = await refFor(db, project.id, 'q');
  const r = await refFor(db, project.id, 'r');

  await seed(db, project.id, async (tx) => {
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'card', revision: 1,
      discussions: [
        { summary: 'Moved.', sources: [q] },
        { summary: 'Current.', sources: [r] },
      ],
    }));
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'independent', revision: 1,
      discussions: [{ summary: 'Current.', sources: [r] }],
    }));
    await writeKnowledgeNote(tx, project.id, makeNote({ kind: 'project' }, [
      { id: 's-moved', title: 'Moved', markdown: 'Moved text.', cards: { card: 1 }, connections: {}, citations: { c: q } },
      { id: 's-keep', title: 'Keep', markdown: 'Keep text.', cards: { independent: 1 }, connections: {}, citations: { c: r } },
    ]));
    await writeKnowledgeStreamCheckpoint(tx, project.id, first.threadId, {
      revision: 1, sourceVersions: { q: q.kind === 'message' ? q.version : '' },
    });
    await writeKnowledgeStreamCheckpoint(tx, project.id, second.threadId, {
      revision: 7, sourceVersions: { r: r.kind === 'message' ? r.version : '' },
    });
    await writeKnowledgeGraphState(tx, project.id, { revision: 1 });
  });

  await moveChat(ctx, first.chatId, other.id);
  const result = await reconcileKnowledgeProject({ db, projectId: project.id });

  expect(result.graphRevision).toBe(2);
  expect(await getKnowledgeCard(db, project.id, 'card')).toBeNull();
  const independent = await getKnowledgeCard(db, project.id, 'independent');
  expect(independent?.revision).toBe(1);
  expect(independent?.discussions.map((discussion) => discussion.summary)).toEqual(['Current.']);
  expect((await getKnowledgeNote(db, project.id, { kind: 'project' }))?.sections.map((section) => section.id))
    .toEqual(['s-keep']);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, first.threadId)).toEqual({ revision: 2, sourceVersions: {} });
  expect(await getKnowledgeStreamCheckpoint(db, project.id, second.threadId)).toEqual({
    revision: 8,
    sourceVersions: {},
  });
});

test('a deleted discussion removes the whole card and requeues its surviving source', async () => {
  const marker = 'ZZ-MARKER-DELETE-ME-9f27';
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Marker' });
  const first = await setupChat(db, project.id);
  const second = await setupChat(db, project.id);
  await addMessage(db, { id: 'gone', threadId: first.threadId, role: 'user', content: 'Deleted source.' });
  await addMessage(db, { id: 'survivor', threadId: first.threadId, parentId: 'gone', role: 'assistant', content: 'Still current.' });
  await addMessage(db, { id: 'child-source', threadId: first.threadId, parentId: 'survivor', role: 'user', content: 'Child source.' });
  await addMessage(db, { id: 'unreferenced', threadId: first.threadId, parentId: 'child-source', role: 'assistant', content: 'Unreferenced current.' });
  await addMessage(db, { id: 'independent-msg', threadId: second.threadId, role: 'user', content: 'Independent.' });
  const gone = await refFor(db, project.id, 'gone');
  const survivor = await refFor(db, project.id, 'survivor');
  const childSource = await refFor(db, project.id, 'child-source');
  const unreferenced = await refFor(db, project.id, 'unreferenced');
  const independentRef = await refFor(db, project.id, 'independent-msg');
  const versionOf = (ref: KnowledgeSourceRef): string => (ref.kind === 'message' ? ref.version : '');

  await seed(db, project.id, async (tx) => {
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'affected',
      revision: 2,
      title: `Affected ${marker}`,
      description: `Derived from ${marker}.`,
      aliases: [marker, 'Affected alias'],
      discussions: [
        { summary: 'Deleted.', sources: [gone] },
        { summary: 'Surviving.', sources: [survivor] },
      ],
      summarySources: [gone],
    }));
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'child', parentId: 'affected', revision: 1,
      discussions: [{ summary: 'Child.', sources: [childSource] }],
    }));
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'independent', revision: 3,
      discussions: [{ summary: 'Independent.', sources: [independentRef] }],
    }));
    await writeKnowledgeConnection(tx, project.id, makeConnection({
      id: 'edge', fromId: 'affected', toId: 'independent',
      fromSources: [gone], toSources: [independentRef],
    }));
    await writeKnowledgeNote(tx, project.id, makeNote({ kind: 'project' }, [
      { id: 's-affected', title: 'Affected', markdown: 'Affected text.', cards: { affected: 2 }, connections: { edge: 1 }, citations: { c: gone } },
      { id: 's-independent', title: 'Independent', markdown: 'Independent text.', cards: { independent: 3 }, connections: {}, citations: { c: independentRef } },
    ]));
    await writeKnowledgeNote(tx, project.id, makeNote({ kind: 'card', cardId: 'affected' }, [
      { id: 's-card', title: 'Card', markdown: 'Card text.', cards: { affected: 2 }, connections: {}, citations: { c: gone } },
    ]));
    await writeKnowledgeStreamCheckpoint(tx, project.id, first.threadId, {
      revision: 1,
      sourceVersions: {
        gone: versionOf(gone),
        survivor: versionOf(survivor),
        'child-source': versionOf(childSource),
        unreferenced: versionOf(unreferenced),
      },
    });
    await writeKnowledgeStreamCheckpoint(tx, project.id, second.threadId, {
      revision: 5,
      sourceVersions: { 'independent-msg': versionOf(independentRef) },
    });
    await writeKnowledgeGraphState(tx, project.id, { revision: 1 });
  });

  const independentBefore = await getKnowledgeCard(db, project.id, 'independent');
  const independentCheckpointBefore = await getKnowledgeStreamCheckpoint(db, project.id, second.threadId);

  await updateMessage(db, 'gone', { deletedAt: NOW });
  const result = await reconcileKnowledgeProject({ db, projectId: project.id });

  expect(result.graphRevision).toBe(2);
  expect(await getKnowledgeCard(db, project.id, 'affected')).toBeNull();
  expect(JSON.stringify(await listKnowledgeCards(db, project.id))).not.toContain(marker);
  const child = await getKnowledgeCard(db, project.id, 'child');
  expect(child?.parentId).toBeNull();
  expect(child?.revision).toBe(2);
  expect(child?.discussions.map((discussion) => discussion.summary)).toEqual(['Child.']);
  expect(await getKnowledgeConnection(db, project.id, 'edge')).toBeNull();
  const note = await getKnowledgeNote(db, project.id, { kind: 'project' });
  expect(note?.revision).toBe(2);
  expect(note?.sections.map((section) => section.id)).toEqual(['s-independent']);
  expect(await getKnowledgeNote(db, project.id, { kind: 'card', cardId: 'affected' })).toBeNull();
  expect(await getKnowledgeStreamCheckpoint(db, project.id, first.threadId)).toEqual({
    revision: 2,
    sourceVersions: {
      'child-source': versionOf(childSource),
      unreferenced: versionOf(unreferenced),
    },
  });
  expect(await getKnowledgeCard(db, project.id, 'independent')).toEqual(independentBefore);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, second.threadId))
    .toEqual(independentCheckpointBefore);
  expect((await reconcileKnowledgeProject({ db, projectId: project.id })).changed).toBe(false);
  expect(JSON.stringify(await listKnowledgeCards(db, project.id))).not.toContain(marker);
});

test('a clean project and a valid partial checkpoint change nothing', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Clean' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Clean question.' });
  const q = await refFor(db, project.id, 'q');
  await seed(db, project.id, async (tx) => {
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'card', revision: 2,
      discussions: [{ summary: 'Clean.', sources: [q] }],
      summarySources: [q],
    }));
    await writeKnowledgeNote(tx, project.id, makeNote({ kind: 'project' }, [
      { id: 's', title: 'Clean', markdown: 'Clean text.', cards: { card: 2 }, connections: {}, citations: { c: q } },
    ]));
    await writeKnowledgeStreamCheckpoint(tx, project.id, threadId, {
      revision: 4,
      sourceVersions: {
        q: q.kind === 'message' ? q.version : '',
        'q:0:4': q.kind === 'message' ? q.version : '',
      },
    });
    await writeKnowledgeGraphState(tx, project.id, { revision: 2 });
  });

  const first = await reconcileKnowledgeProject({ db, projectId: project.id });
  expect(first).toMatchObject({ changed: false, graphChanged: false, graphRevision: 2, repairedStreamKeys: [] });
  expect((await reconcileKnowledgeProject({ db, projectId: project.id })).changed).toBe(false);
  expect((await getKnowledgeCard(db, project.id, 'card'))?.revision).toBe(2);
  expect((await getKnowledgeNote(db, project.id, { kind: 'project' }))?.revision).toBe(1);
  expect((await getKnowledgeStreamCheckpoint(db, project.id, threadId)).revision).toBe(4);
});

test('a lost summary source clears only the summary when the discussion stays current', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Summary' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Current.' });
  await addMessage(db, { id: 'gone', threadId, parentId: 'q', role: 'assistant', content: 'Gone.' });
  const q = await refFor(db, project.id, 'q');
  const gone = await refFor(db, project.id, 'gone');
  await seed(db, project.id, async (tx) => {
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'card', revision: 1,
      discussions: [{ summary: 'Current.', sources: [q] }],
      summarySources: [gone],
    }));
    await writeKnowledgeStreamCheckpoint(tx, project.id, threadId, {
      revision: 1,
      sourceVersions: { q: q.kind === 'message' ? q.version : '', gone: gone.kind === 'message' ? gone.version : '' },
    });
  });

  await updateMessage(db, 'gone', { deletedAt: NOW });
  expect((await reconcileKnowledgeProject({ db, projectId: project.id })).graphChanged).toBe(true);
  const card = await getKnowledgeCard(db, project.id, 'card');
  expect(card?.revision).toBe(2);
  expect(card?.discussions).toHaveLength(1);
  expect(card?.summary).toBeUndefined();
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({
    revision: 2,
    sourceVersions: { q: q.kind === 'message' ? q.version : '' },
  });
});

test('stored streams outside current enumeration are pruned without a graph change', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Ghost' });
  await seed(db, project.id, async (tx) => {
    await writeKnowledgeStreamCheckpoint(tx, project.id, 'ghost-thread', {
      revision: 3, sourceVersions: { x: 'v1', 'x:0:2': 'v1' },
    });
  });

  const result = await reconcileKnowledgeProject({ db, projectId: project.id });
  expect(result.changed).toBe(true);
  expect(result.graphChanged).toBe(false);
  expect(result.graphRevision).toBe(0);
  expect(result.repairedStreamKeys).toEqual(['ghost-thread']);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, 'ghost-thread')).toEqual({
    revision: 4, sourceVersions: {},
  });
});

test('a write failure rolls back the whole reconcile', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Rollback' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'gone', threadId, role: 'user', content: 'Gone.' });
  const gone = await refFor(db, project.id, 'gone');
  await seed(db, project.id, async (tx) => {
    await writeKnowledgeCard(tx, project.id, makeCard({
      id: 'card', revision: 1,
      discussions: [{ summary: 'Gone.', sources: [gone] }],
    }));
    await writeKnowledgeNote(tx, project.id, makeNote({ kind: 'project' }, [
      { id: 's', title: 'Gone', markdown: 'Gone text.', cards: { card: 1 }, connections: {}, citations: { c: gone } },
    ]));
    await writeKnowledgeStreamCheckpoint(tx, project.id, threadId, {
      revision: 1, sourceVersions: { gone: gone.kind === 'message' ? gone.version : '' },
    });
    await writeKnowledgeGraphState(tx, project.id, { revision: 1 });
  });
  await updateMessage(db, 'gone', { deletedAt: NOW });

  const failing: SqlDriver = {
    execute: (sql, params) => db.execute(sql, params),
    select: <T>(sql: string, params?: never) => db.select<T>(sql, params as never),
    transaction: async (fn) => db.transaction(async (tx) => {
      const wrapped: SqlDriver = {
        execute: (sql, params) => (sql.includes('knowledge_notes')
          ? Promise.reject(new Error('injected note failure'))
          : tx.execute(sql, params)),
        select: <T>(sql: string, params?: never) => tx.select<T>(sql, params as never),
        transaction: (inner) => tx.transaction(inner),
      };
      return fn(wrapped);
    }),
  };

  await expect(reconcileKnowledgeProject({ db: failing, projectId: project.id })).rejects.toThrow('injected note failure');
  expect((await getKnowledgeCard(db, project.id, 'card'))?.discussions).toHaveLength(1);
  expect((await getKnowledgeNote(db, project.id, { kind: 'project' }))?.sections).toHaveLength(1);
  expect(await getKnowledgeGraphState(db, project.id)).toEqual({ revision: 1 });
  expect((await getKnowledgeStreamCheckpoint(db, project.id, threadId)).revision).toBe(1);
  expect((await listKnowledgeCards(db, project.id))).toHaveLength(1);
  expect(await listKnowledgeConnections(db, project.id)).toEqual([]);
});
