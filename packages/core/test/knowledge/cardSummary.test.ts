import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import type { SqlDriver, SqlValue } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import type { MessageRole } from '../../src/domain/types';
import {
  getKnowledgeSummary,
  refreshKnowledgeSummary,
  type KnowledgeGenerateSummaryFunction,
  type KnowledgeSummaryRefreshResult,
} from '../../src/knowledge/cardSummary';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  getKnowledgeCard,
  getKnowledgeGraphState,
  getKnowledgeNote,
  writeKnowledgeCard,
  writeKnowledgeConnection,
  writeKnowledgeGraphState,
  writeKnowledgeNote,
} from '../../src/knowledge/storage';
import type {
  KnowledgeCard,
  KnowledgeCardMetadata,
  KnowledgeCompactConnection,
  KnowledgeConnection,
  KnowledgeConnectionView,
  KnowledgeDiscussionView,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeGenerateSummaryInput,
  KnowledgeNote,
  KnowledgeOverviewCard,
  KnowledgeSourceRef,
  KnowledgeSummaryDraft,
} from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';

const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000,
  outputTokens: 256,
  maxReadCalls: 20,
  maxReadTextChars: 100000,
};

const unusedComplete = async (): Promise<string> => 'unused';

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

type Setup = {
  db: SqlDriver;
  projectId: string;
  threadId: string;
  qRef: KnowledgeSourceRef;
  aRef: KnowledgeSourceRef;
  mainCard: KnowledgeCard;
  otherCard: KnowledgeCard;
};

async function setup(): Promise<Setup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Summary' });
  const chat = await createChat(db, { projectId: project.id, title: 'Chat', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  const threadId = chat.mainThreadId;
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'What is a group?' });
  await addMessage(db, { id: 'a', threadId, parentId: 'q', role: 'assistant', content: 'A group has an identity element.' });
  const qRef = await refFor(db, project.id, 'q');
  const aRef = await refFor(db, project.id, 'a');
  const mainCard: KnowledgeCard = {
    id: 'card-1',
    parentId: null,
    title: 'Groups',
    description: 'Group description.',
    aliases: ['group'],
    discussions: [{ summary: 'Discussion of groups.', sources: [qRef, aRef] }],
    revision: 2,
  };
  const otherCard: KnowledgeCard = {
    id: 'card-2',
    parentId: null,
    title: 'Rings',
    description: 'Ring description.',
    aliases: [],
    discussions: [{ summary: 'Discussion of rings.', sources: [qRef] }],
    revision: 1,
  };
  const projectNote: KnowledgeNote = {
    scope: { kind: 'project' },
    sections: [],
    revision: 3,
    generatedAt: NOW,
  };
  const cardNote: KnowledgeNote = {
    scope: { kind: 'card', cardId: 'card-1' },
    sections: [],
    revision: 2,
    generatedAt: NOW,
  };
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, project.id, mainCard);
    await writeKnowledgeCard(tx, project.id, otherCard);
    await writeKnowledgeNote(tx, project.id, projectNote);
    await writeKnowledgeNote(tx, project.id, cardNote);
    await writeKnowledgeGraphState(tx, project.id, { revision: 5 });
  });
  return { db, projectId: project.id, threadId, qRef, aRef, mainCard, otherCard };
}

async function writeCard(db: SqlDriver, projectId: string, card: KnowledgeCard): Promise<void> {
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, projectId, card);
  });
}

function allHandlesDraft(input: KnowledgeGenerateSummaryInput, markdown = '# Groups'): KnowledgeSummaryDraft {
  return {
    markdown,
    openQuestions: ['What is a ring?'],
    sources: input.discussions.flatMap((discussion) => discussion.sources),
  };
}

function trackedGenerate(
  handler: (ctx: KnowledgeEngineContext, input: KnowledgeGenerateSummaryInput) => Promise<KnowledgeSummaryDraft> | KnowledgeSummaryDraft,
): { generateSummary: KnowledgeGenerateSummaryFunction; calls: KnowledgeGenerateSummaryInput[] } {
  const calls: KnowledgeGenerateSummaryInput[] = [];
  const generateSummary: KnowledgeGenerateSummaryFunction = async (ctx, input) => {
    calls.push(input);
    return handler(ctx, input);
  };
  return { generateSummary, calls };
}

function refresh(
  setupData: Setup,
  generateSummary: KnowledgeGenerateSummaryFunction,
  extra: { signal?: AbortSignal } = {},
) {
  return refreshKnowledgeSummary({
    db: setupData.db,
    engine: generateSummary,
    complete: unusedComplete,
    budgets: BUDGETS,
    projectId: setupData.projectId,
    cardId: 'card-1',
    ...(extra.signal ? { signal: extra.signal } : {}),
  });
}

test('initial generation writes one summary and preserves card, other cards, graph, and notes', async () => {
  const s = await setup();
  const fake = trackedGenerate((_ctx, input) => allHandlesDraft(input));

  const result: KnowledgeSummaryRefreshResult = await refresh(s, fake.generateSummary);

  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  expect(result.cardId).toBe('card-1');
  expect(result.cardRevision).toBe(2);
  expect(result.summary.generatedFromRevision).toBe(2);
  expect(result.summary.markdown).toBe('# Groups');
  expect(result.summary.sources).toEqual([s.qRef, s.aRef]);
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0]).toEqual({
    cardId: 'card-1',
    title: 'Groups',
    discussions: [{ summary: 'Discussion of groups.', sources: [{ handle: expect.any(String) }, { handle: expect.any(String) }] }],
  });

  const stored = await getKnowledgeCard(s.db, s.projectId, 'card-1');
  expect(stored).toEqual({ ...s.mainCard, summary: result.summary });
  expect(await getKnowledgeCard(s.db, s.projectId, 'card-2')).toEqual(s.otherCard);
  expect(await getKnowledgeGraphState(s.db, s.projectId)).toEqual({ revision: 5 });
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'project' })).toEqual({
    scope: { kind: 'project' }, sections: [], revision: 3, generatedAt: NOW,
  });
  expect(await getKnowledgeNote(s.db, s.projectId, { kind: 'card', cardId: 'card-1' })).toEqual({
    scope: { kind: 'card', cardId: 'card-1' }, sections: [], revision: 2, generatedAt: NOW,
  });
  expect(await getKnowledgeSummary(s.db, s.projectId, 'card-1')).toEqual({
    status: 'fresh',
    cardId: 'card-1',
    cardRevision: 2,
    generatedFromRevision: 2,
    summary: result.summary,
  });
});

test('refresh accepts a whole KnowledgeEngine object', async () => {
  const s = await setup();
  const fake = trackedGenerate((_ctx, input) => allHandlesDraft(input, '# Engine'));
  const engine: KnowledgeEngine = {
    buildMap: async () => { throw new Error('unused'); },
    generateSummary: fake.generateSummary,
    generateNotes: async () => { throw new Error('unused'); },
    buildChatContext: async () => { throw new Error('unused'); },
  };

  const result = await refreshKnowledgeSummary({
    db: s.db, engine, complete: unusedComplete, budgets: BUDGETS,
    projectId: s.projectId, cardId: 'card-1',
  });

  expect(result.status).toBe('refreshed');
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary?.markdown).toBe('# Engine');
});

test('getter reports missing without a summary and stale after a relevant revision change', async () => {
  const s = await setup();
  expect(await getKnowledgeSummary(s.db, s.projectId, 'card-1')).toEqual({
    status: 'missing', cardId: 'card-1', cardRevision: 2,
  });
  expect(await getKnowledgeSummary(s.db, s.projectId, 'missing-card')).toEqual({
    status: 'missing', cardId: 'missing-card',
  });

  const fake = trackedGenerate((_ctx, input) => allHandlesDraft(input));
  const refreshed = await refresh(s, fake.generateSummary);
  expect(refreshed.status).toBe('refreshed');

  const currentCard = await getKnowledgeCard(s.db, s.projectId, 'card-1');
  if (!currentCard) throw new Error('Card is missing.');
  await writeCard(s.db, s.projectId, { ...currentCard, revision: 3 });
  const stale = await getKnowledgeSummary(s.db, s.projectId, 'card-1');
  expect(stale.status).toBe('stale');
  expect(stale).toMatchObject({ cardRevision: 3, generatedFromRevision: 2 });
  if (stale.status === 'stale') expect(stale.summary?.markdown).toBe('# Groups');
});

test('getter keeps text for superseded evidence and omits text when an original source loses access', async () => {
  const s = await setup();
  const fake = trackedGenerate((_ctx, input) => allHandlesDraft(input));
  expect((await refresh(s, fake.generateSummary)).status).toBe('refreshed');

  await updateMessage(s.db, 'a', { content: 'A group has an identity element. Updated.' });
  const superseded = await getKnowledgeSummary(s.db, s.projectId, 'card-1');
  expect(superseded.status).toBe('stale');
  if (superseded.status === 'stale') expect(superseded.summary?.markdown).toBe('# Groups');

  await updateMessage(s.db, 'q', { deletedAt: NOW });
  expect(await getKnowledgeSummary(s.db, s.projectId, 'card-1')).toEqual({
    status: 'stale', cardId: 'card-1', cardRevision: 2, generatedFromRevision: 2,
  });
});

test('refresh makes no model call when no discussion source is verifiable', async () => {
  const s = await setup();
  await updateMessage(s.db, 'q', { deletedAt: NOW });
  await updateMessage(s.db, 'a', { deletedAt: NOW });
  const fake = trackedGenerate((_ctx, input) => allHandlesDraft(input));

  expect(await refresh(s, fake.generateSummary)).toEqual({
    status: 'error',
    error: { code: 'source-unavailable', message: 'Knowledge summary source is unavailable.', retryable: false },
  });
  expect(fake.calls).toHaveLength(0);
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary).toBeUndefined();
});

test('refresh passes only discussions whose sources all resolve', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, {
    ...s.mainCard,
    discussions: [
      { summary: 'Complete discussion.', sources: [s.qRef] },
      { summary: 'Partial discussion.', sources: [s.qRef, s.aRef] },
    ],
  });
  await updateMessage(s.db, 'a', { deletedAt: NOW });
  const fake = trackedGenerate((_ctx, input) => allHandlesDraft(input));

  const result = await refresh(s, fake.generateSummary);

  expect(result.status).toBe('refreshed');
  expect(fake.calls[0]?.discussions).toHaveLength(1);
  expect(fake.calls[0]?.discussions[0]?.summary).toBe('Complete discussion.');
  if (result.status === 'refreshed') expect(result.summary.sources).toEqual([s.qRef]);
});

test('a quote narrows the stored summary source to the exact span', async () => {
  const s = await setup();
  const fake = trackedGenerate((_ctx, input) => {
    const source = input.discussions[0]?.sources[1];
    if (!source) throw new Error('Discussion has no second source.');
    return {
      markdown: '# Groups',
      openQuestions: [],
      sources: [{ handle: source.handle, quote: 'identity element' }],
    };
  });

  const result = await refresh(s, fake.generateSummary);

  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  expect(result.summary.sources).toHaveLength(1);
  const source = result.summary.sources[0];
  if (!source) throw new Error('Summary has no source.');
  expect(source).toMatchObject({ kind: 'message', messageId: 'a', version: s.aRef.version });
  if (source.kind === 'message') {
    expect(source.span).toEqual({ start: 15, end: 31 });
  }
});

test('an unknown handle or a missing quote fails without writing a summary', async () => {
  const s = await setup();
  const unknown = trackedGenerate(() => ({
    markdown: '# Groups', openQuestions: [], sources: [{ handle: 'unknown-handle' }],
  }));
  expect(await refresh(s, unknown.generateSummary)).toEqual({
    status: 'error',
    error: { code: 'invalid-output', message: 'Invalid knowledge summary.', retryable: true },
  });
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary).toBeUndefined();

  const missingQuote = trackedGenerate((_ctx, input) => {
    const source = input.discussions[0]?.sources[0];
    if (!source) throw new Error('Discussion has no source.');
    return {
      markdown: '# Groups', openQuestions: [],
      sources: [{ handle: source.handle, quote: 'not in the source' }],
    };
  });
  expect(await refresh(s, missingQuote.generateSummary)).toEqual({
    status: 'error',
    error: { code: 'invalid-output', message: 'Invalid knowledge summary.', retryable: true },
  });
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary).toBeUndefined();
});

test('cancel and model failure retain the previous summary', async () => {
  const s = await setup();
  const first = trackedGenerate((_ctx, input) => allHandlesDraft(input, '# First'));
  expect((await refresh(s, first.generateSummary)).status).toBe('refreshed');

  const controller = new AbortController();
  const cancelling = trackedGenerate((_ctx, input) => {
    controller.abort();
    return allHandlesDraft(input, '# Cancelled');
  });
  expect(await refresh(s, cancelling.generateSummary, { signal: controller.signal })).toEqual({
    status: 'error',
    error: { code: 'cancelled', message: 'Knowledge summary refresh was cancelled.', retryable: true },
  });
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary?.markdown).toBe('# First');

  const failing = trackedGenerate(() => { throw new Error('secret model detail'); });
  const failed = await refresh(s, failing.generateSummary);
  expect(failed).toEqual({
    status: 'error',
    error: { code: 'unavailable', message: 'Knowledge summary model is unavailable.', retryable: true },
  });
  expect(JSON.stringify(failed)).not.toContain('secret model detail');
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary?.markdown).toBe('# First');
});

test('a source deleted during generation leaves the previous summary untouched', async () => {
  const s = await setup();
  const first = trackedGenerate((_ctx, input) => allHandlesDraft(input, '# First'));
  expect((await refresh(s, first.generateSummary)).status).toBe('refreshed');

  const deleting = trackedGenerate(async (_ctx, input) => {
    await updateMessage(s.db, 'a', { deletedAt: NOW });
    return allHandlesDraft(input, '# Deleted');
  });
  expect(await refresh(s, deleting.generateSummary)).toEqual({
    status: 'error',
    error: { code: 'conflict', message: 'Knowledge card changed during summary refresh.', retryable: true },
  });
  const stored = await getKnowledgeCard(s.db, s.projectId, 'card-1');
  expect(stored?.summary?.markdown).toBe('# First');
  expect(stored?.revision).toBe(2);
});

test('a source replaced during generation leaves the previous summary untouched', async () => {
  const s = await setup();
  const first = trackedGenerate((_ctx, input) => allHandlesDraft(input, '# First'));
  expect((await refresh(s, first.generateSummary)).status).toBe('refreshed');

  const replacing = trackedGenerate(async (_ctx, input) => {
    await updateMessage(s.db, 'q', { content: 'What is a ring?' });
    return allHandlesDraft(input, '# Replaced');
  });
  expect(await refresh(s, replacing.generateSummary)).toEqual({
    status: 'error',
    error: { code: 'conflict', message: 'Knowledge card changed during summary refresh.', retryable: true },
  });
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary?.markdown).toBe('# First');
});

test('a concurrent publication during generation is not overwritten', async () => {
  const s = await setup();
  const first = trackedGenerate((_ctx, input) => allHandlesDraft(input, '# First'));
  expect((await refresh(s, first.generateSummary)).status).toBe('refreshed');

  const concurrentValid = trackedGenerate(async (_ctx, input) => {
    const current = await getKnowledgeCard(s.db, s.projectId, 'card-1');
    if (!current) throw new Error('Card is missing.');
    await writeCard(s.db, s.projectId, { ...current, title: 'Concurrent groups', revision: 3 });
    return allHandlesDraft(input, '# Concurrent');
  });

  expect(await refresh(s, concurrentValid.generateSummary)).toEqual({
    status: 'error',
    error: { code: 'conflict', message: 'Knowledge card changed during summary refresh.', retryable: true },
  });
  const stored = await getKnowledgeCard(s.db, s.projectId, 'card-1');
  expect(stored?.title).toBe('Concurrent groups');
  expect(stored?.revision).toBe(3);
  expect(stored?.summary?.markdown).toBe('# First');
});

test('model work runs outside a SQLite transaction', async () => {
  const s = await setup();
  let depth = 0;
  const wrap = (base: SqlDriver): SqlDriver => ({
    execute: (sql, params) => base.execute(sql, params),
    async select<T>(sql: string, params?: SqlValue[]): Promise<T[]> {
      return base.select<T>(sql, params);
    },
    transaction: async (fn) => {
      depth += 1;
      try {
        return await base.transaction((inner) => fn(wrap(inner)));
      } finally {
        depth -= 1;
      }
    },
  });
  const depthsAtModel: number[] = [];
  const fake = trackedGenerate(async (_ctx, input) => {
    depthsAtModel.push(depth);
    return allHandlesDraft(input);
  });

  const result = await refreshKnowledgeSummary({
    db: wrap(s.db), engine: fake.generateSummary, complete: unusedComplete, budgets: BUDGETS,
    projectId: s.projectId, cardId: 'card-1',
  });

  expect(result.status).toBe('refreshed');
  expect(depthsAtModel).toEqual([0]);
  expect(depth).toBe(0);
});

test('a missing card returns a serializable error and makes no model call', async () => {
  const s = await setup();
  const fake = trackedGenerate((_ctx, input) => allHandlesDraft(input));
  const result = await refreshKnowledgeSummary({
    db: s.db, engine: fake.generateSummary, complete: unusedComplete, budgets: BUDGETS,
    projectId: s.projectId, cardId: 'missing-card',
  });
  expect(result).toEqual({
    status: 'error',
    error: { code: 'source-unavailable', message: 'Knowledge card is unavailable.', retryable: false },
  });
  expect(fake.calls).toHaveLength(0);
});

test('refresh exposes only the scoped card and no unrelated cards or connections through reads', async () => {
  const s = await setup();
  const link: KnowledgeConnection = {
    id: 'link-1',
    fromId: 'card-1',
    toId: 'card-2',
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources: [s.qRef],
    toSources: [s.aRef],
    revision: 1,
  };
  await s.db.transaction(async (tx) => {
    await writeKnowledgeConnection(tx, s.projectId, link);
  });

  let overviewIds: readonly string[] = [];
  let otherCard: KnowledgeCardMetadata | null = null;
  let ownCardId: string | undefined;
  let otherDiscussions: readonly KnowledgeDiscussionView[] = [];
  let ownDiscussionSummaries: readonly string[] = [];
  let connections: readonly KnowledgeCompactConnection[] = [];
  let connection: KnowledgeConnectionView | null = null;
  let searchOtherIds: readonly string[] = [];
  let children: readonly KnowledgeOverviewCard[] = [];
  const fake = trackedGenerate(async (ctx, input) => {
    overviewIds = (await ctx.reads.overview({ limit: 10 })).items.map((item) => item.id);
    otherCard = await ctx.reads.card('card-2');
    ownCardId = (await ctx.reads.card('card-1'))?.id;
    otherDiscussions = (await ctx.reads.discussions('card-2', { limit: 10 })).items;
    ownDiscussionSummaries = (await ctx.reads.discussions('card-1', { limit: 10 })).items.map((item) => item.summary);
    connections = (await ctx.reads.connections('card-1', { limit: 10 })).items;
    connection = await ctx.reads.connection('link-1');
    searchOtherIds = (await ctx.reads.search('Rings', { limit: 10 })).items.map((item) => item.id);
    children = (await ctx.reads.children('card-1', { limit: 10 })).items;
    return allHandlesDraft(input);
  });

  const result = await refresh(s, fake.generateSummary);

  expect(result.status).toBe('refreshed');
  expect(overviewIds).toEqual(['card-1']);
  expect(otherCard).toBeNull();
  expect(ownCardId).toBe('card-1');
  expect(otherDiscussions).toEqual([]);
  expect(ownDiscussionSummaries).toEqual(['Discussion of groups.']);
  expect(connections).toEqual([]);
  expect(connection).toBeNull();
  expect(searchOtherIds).toEqual([]);
  expect(children).toEqual([]);
  expect(await getKnowledgeCard(s.db, s.projectId, 'card-2')).toEqual(s.otherCard);
});

test('a handle registered from a partially unavailable discussion cannot reach storage', async () => {
  const s = await setup();
  await addMessage(s.db, { id: 'r', threadId: s.threadId, parentId: 'a', role: 'assistant', content: 'A ring has a zero element.' });
  const rRef = await refFor(s.db, s.projectId, 'r');
  await writeCard(s.db, s.projectId, {
    ...s.mainCard,
    discussions: [
      { summary: 'Complete discussion.', sources: [s.qRef] },
      { summary: 'Partial discussion.', sources: [s.aRef, rRef] },
    ],
  });
  await updateMessage(s.db, 'r', { deletedAt: NOW });

  const fake = trackedGenerate(async (ctx, input) => {
    expect(input.discussions).toHaveLength(1);
    await updateMessage(s.db, 'r', { deletedAt: null });
    const page = await ctx.reads.discussions('card-1', { limit: 10 });
    const partial = page.items.find((item) => item.summary === 'Partial discussion.');
    if (!partial) throw new Error('Partial discussion was not returned after restore.');
    const handle = partial.sourceHandles[0];
    if (!handle) throw new Error('Partial discussion has no source handle.');
    return {
      markdown: '# Groups',
      openQuestions: [],
      sources: [{ handle }],
    };
  });

  expect(await refresh(s, fake.generateSummary)).toEqual({
    status: 'error',
    error: { code: 'invalid-output', message: 'Invalid knowledge summary.', retryable: true },
  });
  expect(fake.calls).toHaveLength(1);
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary).toBeUndefined();
});

test('a handle from a previous run cannot reach storage', async () => {
  const s = await setup();
  const first = trackedGenerate((_ctx, input) => allHandlesDraft(input, '# First'));
  expect((await refresh(s, first.generateSummary)).status).toBe('refreshed');
  const previousHandle = first.calls[0]?.discussions[0]?.sources[0]?.handle;
  if (!previousHandle) throw new Error('First refresh presented no handle.');

  const second = trackedGenerate(() => ({
    markdown: '# Second',
    openQuestions: [],
    sources: [{ handle: previousHandle }],
  }));
  expect(await refresh(s, second.generateSummary)).toEqual({
    status: 'error',
    error: { code: 'invalid-output', message: 'Invalid knowledge summary.', retryable: true },
  });
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary?.markdown).toBe('# First');
});

test('getter withholds text when an uncited discussion source loses access but keeps superseded text', async () => {
  const s = await setup();
  const fake = trackedGenerate((_ctx, input) => {
    const source = input.discussions[0]?.sources[0];
    if (!source) throw new Error('Discussion has no source.');
    return {
      markdown: '# Groups',
      openQuestions: [],
      sources: [{ handle: source.handle }],
    };
  });
  expect((await refresh(s, fake.generateSummary)).status).toBe('refreshed');
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary?.sources).toEqual([s.qRef]);

  await updateMessage(s.db, 'a', { content: 'A group has an identity element. Updated.' });
  const superseded = await getKnowledgeSummary(s.db, s.projectId, 'card-1');
  expect(superseded.status).toBe('stale');
  if (superseded.status === 'stale') expect(superseded.summary?.markdown).toBe('# Groups');

  await updateMessage(s.db, 'a', { deletedAt: NOW });
  expect(await getKnowledgeSummary(s.db, s.projectId, 'card-1')).toEqual({
    status: 'stale', cardId: 'card-1', cardRevision: 2, generatedFromRevision: 2,
  });
  const stored = await getKnowledgeCard(s.db, s.projectId, 'card-1');
  expect(stored?.summary?.markdown).toBe('# Groups');
  expect(stored?.revision).toBe(2);
});

test('getter withholds text for a saved summary without provenance and does not change the card', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, {
    ...s.mainCard,
    summary: {
      markdown: '# Groups',
      openQuestions: [],
      generatedFromRevision: 2,
      sources: [],
    },
  });

  expect(await getKnowledgeSummary(s.db, s.projectId, 'card-1')).toEqual({
    status: 'stale', cardId: 'card-1', cardRevision: 2, generatedFromRevision: 2,
  });
  expect((await getKnowledgeCard(s.db, s.projectId, 'card-1'))?.summary?.markdown).toBe('# Groups');
});
