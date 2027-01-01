import { expect, test } from 'bun:test';
import { createProject, KnowledgeOutputLimitError, moveChat } from '../../src';
import type { SqlDriver, SqlValue } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage, updateMessage } from '../../src/db/repos/messagesRepo';
import type { MessageRole } from '../../src/domain/types';
import type {
  KnowledgeBuildMapInput,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeGraphPatch,
} from '../../src/knowledge/types';
import {
  updateKnowledgeMap,
  type KnowledgeBuildMapFunction,
  type KnowledgeMapUpdateProgress,
} from '../../src/knowledge/updateKnowledgeMap';
import { getKnowledgeMapBackgroundConsent, ownsKnowledgeMap, reserveKnowledgeMap, setKnowledgeMapBackgroundConsent } from '../../src/knowledge/mapActivation';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import { reconcileKnowledgeProject } from '../../src/knowledge/reconcileProject';
import {
  getKnowledgeGraphState,
  getKnowledgeStreamCheckpoint,
  listKnowledgeCards,
  listKnowledgeConnections,
  writeKnowledgeCard,
  writeKnowledgeGraphState,
} from '../../src/knowledge/storage';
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

type FakeHandler = (
  ctx: KnowledgeEngineContext,
  input: KnowledgeBuildMapInput,
) => Promise<KnowledgeGraphPatch> | KnowledgeGraphPatch;

function trackedFake(handler: FakeHandler): { buildMap: KnowledgeBuildMapFunction; calls: KnowledgeBuildMapInput[] } {
  const calls: KnowledgeBuildMapInput[] = [];
  const buildMap: KnowledgeBuildMapFunction = async (ctx, input) => {
    calls.push(input);
    return handler(ctx, input);
  };
  return { buildMap, calls };
}

function firstNewHandle(input: KnowledgeBuildMapInput): string {
  const found = input.batch.find((source) => source.usage === 'new');
  if (!found) throw new Error('Batch has no new source.');
  return found.handle;
}

function cardPatch(input: KnowledgeBuildMapInput, title = 'Topic', handles?: readonly string[]): KnowledgeGraphPatch {
  return {
    createCards: [
      {
        tempId: 't1',
        parent: null,
        title,
        description: `${title} description.`,
        aliases: [],
        discussion: {
          summary: `Discussion of ${title}.`,
          sources: (handles ?? [firstNewHandle(input)]).map((handle) => ({ handle })),
        },
      },
    ],
    updateCards: [],
    createConnections: [],
    updateConnections: [],
  };
}

const EMPTY_PATCH: KnowledgeGraphPatch = {
  createCards: [],
  updateCards: [],
  createConnections: [],
  updateConnections: [],
};

const unusedComplete = async (): Promise<string> => 'unused';

async function setupChat(db: SqlDriver, projectId: string): Promise<{ chatId: string; threadId: string }> {
  const chat = await createChat(db, { projectId, title: 'Chat', now: NOW });
  return { chatId: chat.id, threadId: chat.mainThreadId! };
}

test('first run creates a card, advances the checkpoint, and reports progress after commit', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'First' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'What is a group?' });
  await addMessage(db, { id: 'a', threadId, parentId: 'q', role: 'assistant', content: 'A group has an identity element.' });

  const fake = trackedFake((_ctx, input) => cardPatch(input, 'Groups'));
  const progress: KnowledgeMapUpdateProgress[] = [];
  const cardsAtProgress: number[] = [];
  const result = await updateKnowledgeMap({
    db,
    engine: fake.buildMap,
    complete: unusedComplete,
    budgets: BUDGETS,
    projectId: project.id,
    onProgress: async (event) => {
      progress.push(event);
      cardsAtProgress.push((await listKnowledgeCards(db, project.id)).length);
    },
  });

  expect(result).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0]!.batch.map((source) => [source.usage, source.text])).toEqual([
    ['new', 'What is a group?'],
    ['new', 'A group has an identity element.'],
  ]);
  expect(progress).toEqual([{ streamKey: threadId, graphRevision: 1, streamRevision: 1 }]);
  expect(cardsAtProgress).toEqual([1]);
  const cards = await listKnowledgeCards(db, project.id);
  expect(cards).toHaveLength(1);
  const sources = await listChatKnowledgeSources(db, project.id);
  expect(cards[0]!.discussions[0]!.sources[0]).toEqual(sources[0]!.ref);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({
    revision: 1,
    sourceVersions: Object.fromEntries(sources.map((source) => [source.sourceKey, source.ref.version])),
  });
});

test('append processes only the new source and a repeat call makes no engine call', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Append' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'What is a group?' });
  const fake = trackedFake((_ctx, input) => cardPatch(input, `Topic ${fake.calls.length}`));

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });

  await addMessage(db, { id: 'r', threadId, parentId: 'q', role: 'user', content: 'What is a ring?' });
  const second = await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  });
  expect(second).toEqual({ status: 'committed', batches: 1, graphRevision: 2 });
  expect(fake.calls).toHaveLength(2);
  expect(fake.calls[1]!.batch.map((source) => [source.usage, source.text])).toEqual([
    ['context', 'What is a group?'],
    ['new', 'What is a ring?'],
  ]);
  expect((await listKnowledgeCards(db, project.id)).map((card) => card.title)).toEqual(['Topic 1', 'Topic 2']);
  expect((await getKnowledgeStreamCheckpoint(db, project.id, threadId)).revision).toBe(2);

  const third = await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  });
  expect(third).toEqual({ status: 'up-to-date' });
  expect(fake.calls).toHaveLength(2);
});

test('a valid empty patch advances the checkpoint without a graph revision', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Empty' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Hello.' });
  const fake = trackedFake(() => EMPTY_PATCH);

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 0 });
  expect(await getKnowledgeGraphState(db, project.id)).toEqual({ revision: 0 });
  expect((await getKnowledgeStreamCheckpoint(db, project.id, threadId)).revision).toBe(1);
  expect(await listKnowledgeCards(db, project.id)).toEqual([]);

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'up-to-date' });
  expect(fake.calls).toHaveLength(1);
});

test('an explicit retry replays processed sources only while the map is empty', async () => {
  const db = await testDb();
  const project = await createProject(testCtx(db), { title: 'Retry an empty map' });
  const first = await setupChat(db, project.id);
  const second = await setupChat(db, project.id);
  await addMessage(db, { id: 'one', threadId: first.threadId, role: 'user', content: 'First topic.' });
  await addMessage(db, { id: 'two', threadId: second.threadId, role: 'user', content: 'Second topic.' });
  const empty = trackedFake(() => EMPTY_PATCH);
  const base = { db, complete: unusedComplete, budgets: BUDGETS, projectId: project.id };
  expect(await updateKnowledgeMap({ ...base, engine: empty.buildMap })).toMatchObject({ status: 'committed', batches: 2 });
  expect(await updateKnowledgeMap({ ...base, engine: empty.buildMap })).toEqual({ status: 'up-to-date' });

  const retry = trackedFake((_ctx, input) => cardPatch(input, input.batch[0]!.text));
  const request = { ...base, engine: retry.buildMap, retryEmpty: true };
  expect(await updateKnowledgeMap(request)).toMatchObject({ status: 'committed', batches: 2 });
  expect(retry.calls.flatMap(({ batch }) => batch.map(({ text }) => text)).sort()).toEqual(['First topic.', 'Second topic.']);
  expect(await listKnowledgeCards(db, project.id)).toHaveLength(2);
  expect(await updateKnowledgeMap(request)).toEqual({ status: 'up-to-date' });
  expect(retry.calls).toHaveLength(2);
});

test('one call processes two pending streams in deterministic order', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Two streams' });
  const first = await setupChat(db, project.id);
  const second = await setupChat(db, project.id);
  await addMessage(db, { id: 'one', threadId: first.threadId, role: 'user', content: 'First stream question.' });
  await addMessage(db, { id: 'two', threadId: second.threadId, role: 'user', content: 'Second stream question.' });
  const fake = trackedFake((_ctx, input) => cardPatch(input, input.batch[0]!.text));
  const progress: KnowledgeMapUpdateProgress[] = [];

  const result = await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
    onProgress: (event) => { progress.push(event); },
  });

  expect(result).toEqual({ status: 'committed', batches: 2, graphRevision: 2 });
  expect(fake.calls).toHaveLength(2);
  const streamOrder = [...new Set((await listChatKnowledgeSources(db, project.id)).map((source) => source.streamKey))];
  expect(progress.map((event) => event.streamKey)).toEqual(streamOrder);
  expect(progress.map((event) => event.streamKey).sort()).toEqual([first.threadId, second.threadId].sort());
  expect((await getKnowledgeStreamCheckpoint(db, project.id, first.threadId)).revision).toBe(1);
  expect((await getKnowledgeStreamCheckpoint(db, project.id, second.threadId)).revision).toBe(1);
});

test('simultaneous opens share one run and the first caller owns cancellation', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Shared' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Shared question.' });

  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const first = trackedFake(async (_ctx, input) => {
    await gate;
    return cardPatch(input, 'Shared topic');
  });
  const second = trackedFake(() => { throw new Error('Second engine must not run.'); });
  const firstSignal = new AbortController();
  const secondSignal = new AbortController();

  const firstPromise = updateKnowledgeMap({
    db, engine: first.buildMap, complete: unusedComplete, budgets: BUDGETS,
    projectId: project.id, signal: firstSignal.signal,
  });
  const secondPromise = updateKnowledgeMap({
    db, engine: second.buildMap, complete: unusedComplete, budgets: BUDGETS,
    projectId: project.id, signal: secondSignal.signal,
  });
  secondSignal.abort();
  release();
  const [firstResult, secondResult] = await Promise.all([firstPromise, secondPromise]);

  expect(firstResult).toBe(secondResult);
  expect(firstResult).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(first.calls).toHaveLength(1);
  expect(second.calls).toHaveLength(0);

  // The entry is removed after success, so a later call runs again.
  const later = trackedFake(() => EMPTY_PATCH);
  expect(await updateKnowledgeMap({
    db, engine: later.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'up-to-date' });
  expect(later.calls).toHaveLength(0);
});

test('cancellation during completion commits nothing and a later call can run', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Cancel' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Cancel question.' });

  const controller = new AbortController();
  const fake = trackedFake(async (engineCtx, input) => {
    await engineCtx.complete({ system: 'system', input: 'input', maxOutputTokens: 1 });
    return cardPatch(input, 'Cancelled topic');
  });
  const result = await updateKnowledgeMap({
    db,
    engine: fake.buildMap,
    complete: async () => {
      controller.abort();
      return '{}';
    },
    budgets: BUDGETS,
    projectId: project.id,
    signal: controller.signal,
  });

  expect(result).toEqual({
    status: 'error',
    error: { code: 'cancelled', message: 'Knowledge map update was cancelled.', retryable: true },
  });
  expect(fake.calls).toHaveLength(1);
  expect(await listKnowledgeCards(db, project.id)).toEqual([]);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({ revision: 0, sourceVersions: {} });

  const retry = trackedFake((_ctx, input) => cardPatch(input, 'Recovered topic'));
  expect(await updateKnowledgeMap({
    db, engine: retry.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
});

test('a pre-aborted signal makes no engine call', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Pre-aborted' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Pre-aborted question.' });
  const controller = new AbortController();
  controller.abort();
  const fake = trackedFake((_ctx, input) => cardPatch(input));

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS,
    projectId: project.id, signal: controller.signal,
  })).toEqual({
    status: 'error',
    error: { code: 'cancelled', message: 'Knowledge map update was cancelled.', retryable: true },
  });
  expect(fake.calls).toHaveLength(0);
});

test('a source moved during completion is not committed for the old project', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Moved from' });
  const other = await createProject(ctx, { title: 'Moved to' });
  const { chatId, threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Moved question.' });
  const fake = trackedFake(async (_ctx, input) => {
    await moveChat(ctx, chatId, other.id);
    return cardPatch(input, 'Moved topic');
  });

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'up-to-date' });
  expect(fake.calls).toHaveLength(1);
  expect(await listKnowledgeCards(db, project.id)).toEqual([]);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({ revision: 0, sourceVersions: {} });
});

test('a source deleted during completion is rebuilt without the deleted source', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Deleted' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Deleted question.' });
  await addMessage(db, { id: 'a', threadId, parentId: 'q', role: 'assistant', content: 'Surviving answer.' });
  let first = true;
  const fake = trackedFake(async (_ctx, input) => {
    if (first) {
      first = false;
      await updateMessage(db, 'q', { deletedAt: NOW });
    }
    return cardPatch(input, 'Surviving topic');
  });

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(fake.calls).toHaveLength(2);
  const checkpoint = await getKnowledgeStreamCheckpoint(db, project.id, threadId);
  expect(Object.keys(checkpoint.sourceVersions)).toEqual(['a']);
  const cards = await listKnowledgeCards(db, project.id);
  expect(cards).toHaveLength(1);
  expect(cards[0]!.discussions[0]!.sources.map((source) => (source.kind === 'message' ? source.messageId : source.materialId))).toEqual(['a']);
});

test('a failed checkpoint transaction rolls back and the entry is removed', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Rollback' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Rollback question.' });
  const fake = trackedFake((_ctx, input) => cardPatch(input, 'Rollback topic'));

  const failing: SqlDriver = {
    execute: (sql, params) => db.execute(sql, params),
    select: <T>(sql: string, params?: never) => db.select<T>(sql, params as never),
    transaction: async (fn) => db.transaction(async (tx) => {
      const wrapped: SqlDriver = {
        execute: (sql, params) => (sql.includes('knowledge_state')
          ? Promise.reject(new Error('injected state failure'))
          : tx.execute(sql, params)),
        select: <T>(sql: string, params?: never) => tx.select<T>(sql, params as never),
        transaction: (inner) => tx.transaction(inner),
      };
      return fn(wrapped);
    }),
  };

  await expect(updateKnowledgeMap({
    db: failing, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).rejects.toThrow('injected state failure');
  expect(await listKnowledgeCards(db, project.id)).toEqual([]);
  expect(await getKnowledgeGraphState(db, project.id)).toEqual({ revision: 0 });
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({ revision: 0, sourceVersions: {} });

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
});

test('a progress failure after commit resumes without duplicate work', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Resume' });
  await setupChat(db, project.id).then(async ({ threadId }) => {
    await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Resume question.' });
  });
  const fake = trackedFake((_ctx, input) => cardPatch(input, 'Resume topic'));

  await expect(updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
    onProgress: () => { throw new Error('progress listener failed'); },
  })).rejects.toThrow('progress listener failed');
  expect((await listKnowledgeCards(db, project.id)).map((card) => card.title)).toEqual(['Resume topic']);

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'up-to-date' });
  expect(fake.calls).toHaveLength(1);
});

test('an unauthorized proposal returns invalid-output without retry or commit', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Invalid' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Invalid question.' });
  const fake = trackedFake((_ctx, input) => cardPatch(input, 'Invalid topic', ['unknown-handle']));

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({
    status: 'error',
    error: { code: 'invalid-output', message: 'Invalid knowledge graph patch.', retryable: true },
  });
  expect(fake.calls).toHaveLength(1);
  expect(await listKnowledgeCards(db, project.id)).toEqual([]);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({ revision: 0, sourceVersions: {} });
});

test.each([
  {
    modelError: new Error('Model request failed.'),
    error: { code: 'unavailable', message: 'Knowledge model is unavailable.', retryable: true },
  },
  {
    modelError: new KnowledgeOutputLimitError(),
    error: { code: 'output-limit', message: 'The model reached its output limit.', retryable: false },
  },
])('a model failure returns $error.code without a checkpoint', async ({ modelError, error }) => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Model failure' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Failure question.' });
  const fake = trackedFake(async (ctx) => {
    await ctx.complete({ system: 'Return a map.', input: '{}', maxOutputTokens: BUDGETS.outputTokens });
    throw new Error('Expected the model request to fail.');
  });

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: async () => { throw modelError; }, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'error', error });
  expect(fake.calls).toHaveLength(1);
  expect(await listKnowledgeCards(db, project.id)).toEqual([]);
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({ revision: 0, sourceVersions: {} });
});

test('a truncated map response splits the source and commits each smaller batch', async () => {
  const db = await testDb();
  const project = await createProject(testCtx(db), { title: 'Split map batches' });
  const { threadId } = await setupChat(db, project.id);
  const original = 'An example with an emoji 🧪. '.repeat(40);
  await addMessage(db, { id: 'long', threadId, role: 'user', content: original });
  const processed: string[] = [];
  const engine: KnowledgeBuildMapFunction = async (ctx, input) => {
    const text = input.batch.filter(({ usage }) => usage === 'new').map((source) => source.text).join('');
    await ctx.complete({ system: 'Return a map.', input: text, maxOutputTokens: BUDGETS.outputTokens });
    return cardPatch(input, `Part ${processed.length}`);
  };
  const args = {
    db, engine, budgets: BUDGETS, projectId: project.id,
    complete: async ({ input }: Readonly<{ input: string }>) => {
      if (input.length > 600) throw new KnowledgeOutputLimitError();
      processed.push(input);
      return '{}';
    },
  };
  expect(await updateKnowledgeMap({ ...args, execution: { maxCompletions: 1, maxElapsedMs: 60_000 } }))
    .toMatchObject({ status: 'error', error: { code: 'output-limit' } });
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({ revision: 0, sourceVersions: {} });
  expect(await updateKnowledgeMap(args)).toMatchObject({ status: 'committed', batches: 2 });
  expect(processed.join('')).toBe(original);
  expect(await listKnowledgeCards(db, project.id)).toHaveLength(2);
  expect(await updateKnowledgeMap(args)).toEqual({ status: 'up-to-date' });
});

test('a whole KnowledgeEngine object is accepted', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Engine object' });
  await setupChat(db, project.id).then(async ({ threadId }) => {
    await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Engine object question.' });
  });
  const engine: KnowledgeEngine = {
    buildMap: async (_ctx, input) => cardPatch(input, 'Object topic'),
    generateNotes: async () => { throw new Error('unused'); },
    buildChatContext: async () => { throw new Error('unused'); },
  };

  expect(await updateKnowledgeMap({
    db, engine, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect((await listKnowledgeCards(db, project.id)).map((card) => card.title)).toEqual(['Object topic']);
});

test('discussions reopen prior sources through scoped reads and the run catalog', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Reopen' });
  const firstChat = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId: firstChat.threadId, role: 'user', content: 'Group identity question.' });
  const first = trackedFake((_ctx, input) => cardPatch(input, 'Groups'));
  expect(await updateKnowledgeMap({
    db, engine: first.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });

  const secondChat = await setupChat(db, project.id);
  await addMessage(db, { id: 'r', threadId: secondChat.threadId, role: 'user', content: 'Ring question.' });
  const reopenedTexts: string[] = [];
  const second = trackedFake(async (engineCtx, input) => {
    const overview = await engineCtx.reads.overview({ limit: 10 });
    const cardId = overview.items[0]!.id;
    const discussions = await engineCtx.reads.discussions(cardId, { limit: 10 });
    const handle = discussions.items[0]!.sourceHandles[0]!;
    const excerpt = await engineCtx.reads.source(handle);
    if (excerpt) reopenedTexts.push(excerpt.text);
    return cardPatch(input, 'Rings', [firstNewHandle(input), handle]);
  });

  expect(await updateKnowledgeMap({
    db, engine: second.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 2 });
  expect(reopenedTexts).toEqual(['Group identity question.']);
  const rings = (await listKnowledgeCards(db, project.id)).find((card) => card.title === 'Rings')!;
  expect(rings.discussions[0]!.sources.map((source) => (source.kind === 'message' ? source.messageId : source.materialId)).sort()).toEqual(['q', 'r']);
  expect(await listKnowledgeConnections(db, project.id)).toEqual([]);
});

async function externalCard(db: SqlDriver, projectId: string, id: string, revision: number): Promise<void> {
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, projectId, {
      id,
      parentId: null,
      title: `External ${id}`,
      description: 'Written by another run.',
      aliases: [],
      discussions: [],
      revision,
    });
    await writeKnowledgeGraphState(tx, projectId, { revision });
  });
}

test('a graph revision conflict rebuilds from a fresh snapshot and retries once', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Conflict retry' });
  await setupChat(db, project.id).then(async ({ threadId }) => {
    await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Conflict question.' });
  });
  let first = true;
  const fake = trackedFake(async (_ctx, input) => {
    if (first) {
      first = false;
      await externalCard(db, project.id, 'external-1', 1);
    }
    return cardPatch(input, 'Retried topic');
  });

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 2 });
  expect(fake.calls).toHaveLength(2);
  expect((await listKnowledgeCards(db, project.id)).map((card) => card.title).sort())
    .toEqual(['External external-1', 'Retried topic']);
});

test('conflicts are retried at most twice and then return a conflict result', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Conflict exhausted' });
  await setupChat(db, project.id).then(async ({ threadId }) => {
    await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Exhausted question.' });
  });
  let bumps = 0;
  const fake = trackedFake(async (_ctx, input) => {
    bumps += 1;
    await externalCard(db, project.id, `external-${bumps}`, bumps);
    return cardPatch(input, 'Never committed');
  });

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({
    status: 'error',
    error: { code: 'conflict', message: 'Knowledge map changed during update.', retryable: true },
  });
  expect(fake.calls).toHaveLength(3);
  expect((await listKnowledgeCards(db, project.id)).every((card) => card.title !== 'Never committed')).toBe(true);
});

test('an empty project makes no engine call', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Empty project' });
  const fake = trackedFake((_ctx, input) => cardPatch(input));

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'up-to-date' });
  expect(fake.calls).toHaveLength(0);
});

test('an engine that throws an invalid patch error is not retried', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Thrown invalid' });
  await setupChat(db, project.id).then(async ({ threadId }) => {
    await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Thrown question.' });
  });
  const fake = trackedFake(() => { throw new Error('Invalid knowledge graph patch.'); });

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({
    status: 'error',
    error: { code: 'invalid-output', message: 'Invalid knowledge graph patch.', retryable: true },
  });
  expect(fake.calls).toHaveLength(1);
});

type RecordedSelect = Readonly<{ txId: number | null; sql: string; params: readonly SqlValue[] | undefined }>;

// Wrap a driver and record the transaction id and nesting depth
// of every select. The underlying driver still runs the work.
function trackingDriver(db: SqlDriver): {
  driver: SqlDriver;
  selects: RecordedSelect[];
  depth: () => number;
} {
  const selects: RecordedSelect[] = [];
  let nextTxId = 0;
  let activeDepth = 0;
  const wrap = (base: SqlDriver, txId: number | null): SqlDriver => ({
    execute: (sql, params) => base.execute(sql, params),
    select: async <T>(sql: string, params?: SqlValue[]): Promise<T[]> => {
      selects.push({ txId, sql, params });
      return base.select<T>(sql, params);
    },
    transaction: async (fn) => {
      const id = ++nextTxId;
      activeDepth += 1;
      try {
        return await base.transaction((inner) => fn(wrap(inner, id)));
      } finally {
        activeDepth -= 1;
      }
    },
  });
  return { driver: wrap(db, null), selects, depth: () => activeDepth };
}

test('snapshot reads share one transaction and model completion runs outside it', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Snapshot transaction' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Snapshot question.' });
  const tracking = trackingDriver(db);
  const depthsAtComplete: number[] = [];
  const fake = trackedFake(async (engineCtx, input) => {
    await engineCtx.complete({ system: 'system', input: 'input', maxOutputTokens: 1 });
    return cardPatch(input, 'Snapshot topic');
  });

  expect(await updateKnowledgeMap({
    db: tracking.driver,
    engine: fake.buildMap,
    complete: async () => {
      depthsAtComplete.push(tracking.depth());
      return '{}';
    },
    budgets: BUDGETS,
    projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(fake.calls).toHaveLength(1);
  expect(depthsAtComplete).toEqual([0]);

  const isGraphState = (seen: RecordedSelect): boolean => seen.sql.includes('FROM knowledge_state') && seen.params?.[1] === 'graph';
  const isStreamCheckpoint = (seen: RecordedSelect): boolean => seen.sql.includes('FROM knowledge_state')
    && typeof seen.params?.[1] === 'string' && seen.params[1].startsWith('stream/');
  const isCards = (seen: RecordedSelect): boolean => seen.sql.includes('FROM knowledge_cards') && seen.sql.includes('ORDER BY id');
  const isConnections = (seen: RecordedSelect): boolean => seen.sql.includes('FROM knowledge_connections') && seen.sql.includes('ORDER BY id');
  const isProjectContext = (seen: RecordedSelect): boolean => seen.sql.includes('instructions, context_enabled, archived');
  // List reads occur only in a snapshot, never outside a
  // transaction. Each snapshot transaction also holds the
  // graph revision, the stream checkpoint, and the project
  // context. The final no-batch attempt loads one more.
  const listReads = [isCards, isConnections, isProjectContext];
  for (const matches of listReads) {
    expect(tracking.selects.filter(matches).every((seen) => seen.txId !== null)).toBe(true);
  }
  const txIds = [...new Set(tracking.selects.filter((seen) => seen.txId !== null).map((seen) => seen.txId as number))];
  const snapshotTxIds = txIds.filter((txId) => {
    const inTx = tracking.selects.filter((seen) => seen.txId === txId);
    return listReads.every((matches) => inTx.some(matches));
  });
  expect(snapshotTxIds.length).toBeGreaterThan(0);
  for (const txId of snapshotTxIds) {
    const inTx = tracking.selects.filter((seen) => seen.txId === txId);
    expect(inTx.some(isGraphState)).toBe(true);
    expect(inTx.some(isStreamCheckpoint)).toBe(true);
  }
  // Source enumeration stays outside the snapshot transaction.
  // Reconciliation enumerates inside its own earlier transaction,
  // then the snapshot enumerates again outside any transaction.
  const enumerations = tracking.selects.filter((seen) => seen.sql.includes('ORDER BY t.created_at'));
  expect(enumerations.some((seen) => seen.txId === null)).toBe(true);
  expect(enumerations.some((seen) => seen.txId !== null)).toBe(true);
  for (const txId of snapshotTxIds) {
    expect(tracking.selects.filter((seen) => seen.txId === txId && seen.sql.includes('ORDER BY t.created_at'))).toEqual([]);
  }
});

test('read call budget hides the overview from the engine', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Read budget' });
  const firstChat = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId: firstChat.threadId, role: 'user', content: 'Budget question.' });
  const first = trackedFake((_ctx, input) => cardPatch(input, 'Budget topic'));
  await updateKnowledgeMap({
    db, engine: first.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  });

  const secondChat = await setupChat(db, project.id);
  await addMessage(db, { id: 'r', threadId: secondChat.threadId, role: 'user', content: 'Budget follow-up.' });
  const observed: string[][] = [];
  const second = trackedFake(async (engineCtx) => {
    const page = await engineCtx.reads.overview({ limit: 10 });
    observed.push(page.items.map((item) => item.id));
    return EMPTY_PATCH;
  });

  expect(await updateKnowledgeMap({
    db,
    engine: second.buildMap,
    complete: unusedComplete,
    budgets: { ...BUDGETS, maxReadCalls: 0 },
    projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(observed).toEqual([[]]);
});

test('map update reconciles even when no eligible source remains', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'No eligible' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Only question.' });
  const first = trackedFake((_ctx, input) => cardPatch(input, 'Only topic'));
  expect(await updateKnowledgeMap({
    db, engine: first.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });

  await updateMessage(db, 'q', { deletedAt: NOW });
  const second = trackedFake(() => { throw new Error('Engine must not run.'); });
  expect(await updateKnowledgeMap({
    db, engine: second.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'up-to-date' });
  expect(second.calls).toHaveLength(0);
  expect(await listKnowledgeCards(db, project.id)).toEqual([]);
  expect(await getKnowledgeGraphState(db, project.id)).toEqual({ revision: 2 });
  expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({
    revision: 2, sourceVersions: {},
  });
});

test('a late completion cannot commit after reconcile advances the graph revision', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Late completion' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'q', threadId, role: 'user', content: 'Original question.' });
  const first = trackedFake((_ctx, input) => cardPatch(input, 'First topic'));
  expect(await updateKnowledgeMap({
    db, engine: first.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  await addMessage(db, { id: 'r', threadId, parentId: 'q', role: 'user', content: 'Follow-up question.' });

  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const startedPromise = new Promise<void>((resolve) => { started = resolve; });
  let calls = 0;
  const fake = trackedFake(async (_ctx, input) => {
    calls += 1;
    if (calls === 1) {
      started();
      await gate;
    }
    return cardPatch(input, 'Retried topic');
  });
  const pending = updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  });
  await startedPromise;
  await updateMessage(db, 'q', { content: 'Edited question.' });
  const reconciled = await reconcileKnowledgeProject({ db, projectId: project.id });
  expect(reconciled.graphRevision).toBe(2);
  expect((await listKnowledgeCards(db, project.id))[0]?.discussions).toEqual([]);
  release();

  expect(await pending).toEqual({ status: 'committed', batches: 1, graphRevision: 3 });
  expect(fake.calls).toHaveLength(2);
  const cards = await listKnowledgeCards(db, project.id);
  expect(cards).toHaveLength(2);
  expect(cards.filter((card) => card.discussions.length === 0)).toHaveLength(1);
  expect(cards.filter((card) => card.discussions.length === 1)[0]?.discussions[0]?.sources[0])
    .toMatchObject({ messageId: 'q' });
  expect(Object.keys((await getKnowledgeStreamCheckpoint(db, project.id, threadId)).sourceVersions).sort())
    .toEqual(['q', 'r']);
});

test('a map execution budget preserves committed batches and resumes the remaining streams', async () => {
  const db = await testDb();
  const project = await createProject(testCtx(db), { title: 'Several subjects' });
  for (const [index, title] of ['GPU bandwidth', 'Management', 'Pricing'].entries()) {
    const { threadId } = await setupChat(db, project.id);
    await addMessage(db, { id: `topic-${index}`, threadId, role: 'user', content: title });
  }
  const engine: KnowledgeBuildMapFunction = async (ctx, input) => {
    await ctx.complete({ system: '', input: '', maxOutputTokens: 1 });
    const topic = input.batch.find(({ usage }) => usage === 'new')?.text;
    if (!topic) throw new Error('Missing fixture topic.');
    return cardPatch(input, topic);
  };
  const input = {
    db, projectId: project.id, engine, budgets: BUDGETS, complete: unusedComplete,
    execution: { maxCompletions: 1, maxElapsedMs: 60_000 },
  };

  expect(await updateKnowledgeMap(input)).toMatchObject({ status: 'partial', batches: 1 });
  expect(await listKnowledgeCards(db, project.id)).toHaveLength(1);
  expect(await updateKnowledgeMap(input)).toMatchObject({ status: 'partial', batches: 1 });
  expect(await updateKnowledgeMap(input)).toMatchObject({ status: 'committed', batches: 1 });
  expect((await listKnowledgeCards(db, project.id)).map(({ title }) => title).sort()).toEqual(['GPU bandwidth', 'Management', 'Pricing']);
  expect(await updateKnowledgeMap(input)).toEqual({ status: 'up-to-date' });
});

test('exhausting a run before one complete batch does not report successful partial progress', async () => {
  const db = await testDb();
  const project = await createProject(testCtx(db), { title: 'No completed checkpoint' });
  const { threadId } = await setupChat(db, project.id);
  await addMessage(db, { id: 'initial', threadId, role: 'user', content: 'One concept' });
  const engine: KnowledgeBuildMapFunction = async (ctx, input) => {
    const request = { system: '', input: '', maxOutputTokens: 1 };
    await ctx.complete(request);
    await ctx.complete(request);
    return cardPatch(input);
  };
  expect(await updateKnowledgeMap({
    db, projectId: project.id, engine, budgets: BUDGETS, complete: unusedComplete,
    execution: { maxCompletions: 1, maxElapsedMs: 60_000 },
  })).toMatchObject({ status: 'error', error: { code: 'unavailable', retryable: false } });
  expect(await listKnowledgeCards(db, project.id)).toHaveLength(0);
});


test('a late completion cannot publish after permission is revoked or after the lease is lost', async () => {
  for (const change of ['permission', 'lease']) {
    const db = await testDb();
    const project = await createProject(testCtx(db), { title: change });
    const { threadId } = await setupChat(db, project.id);
    await addMessage(db, { id: 'initial', threadId, role: 'user', content: 'One concept' });
    await setKnowledgeMapBackgroundConsent(db, project.id, 'approved');
    expect(await reserveKnowledgeMap(db, project.id, 'first-window', 0)).toBe(true);
    let clock = 0;
    const engine: KnowledgeBuildMapFunction = async (_ctx, input) => {
      if (change === 'permission') await setKnowledgeMapBackgroundConsent(db, project.id, null);
      else {
        clock = 120_000;
        expect(await reserveKnowledgeMap(db, project.id, 'second-window', clock)).toBe(true);
      }
      return cardPatch(input);
    };
    expect(await updateKnowledgeMap({
      db, projectId: project.id, engine, budgets: BUDGETS, complete: unusedComplete,
      ownsRun: async (tx) => await ownsKnowledgeMap(tx, project.id, 'first-window', clock) &&
        await getKnowledgeMapBackgroundConsent(tx, project.id) === 'approved',
    })).toMatchObject({ status: 'error', error: { code: 'conflict' } });
    expect(await listKnowledgeCards(db, project.id)).toHaveLength(0);
    expect(await getKnowledgeStreamCheckpoint(db, project.id, threadId)).toEqual({ revision: 0, sourceVersions: {} });
  }
});
