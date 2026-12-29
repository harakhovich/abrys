import type { SqlDriver } from '../db/sqlDriver';
import { ulid } from '../domain/ulid';
import { getProjectContext } from '../db/repos/projectsRepo';
import { selectNextKnowledgeBatch, type KnowledgeBatch } from './batching';
import { applyKnowledgePatch } from './graph';
import { listChatKnowledgeSources, resolveKnowledgeMessage, type KnowledgeSource } from './sources';
import { reconcileKnowledgeProject } from './reconcileProject';
import { createKnowledgeSourceCatalog, type KnowledgeSourceCatalog } from './sourceCatalog';
import {
  commitKnowledgeBatch,
  getKnowledgeGraphState,
  getKnowledgeStreamCheckpoint,
  listKnowledgeCards,
  listKnowledgeConnections,
} from './storage';
import type {
  KnowledgeBatchSource,
  KnowledgeBuildMapInput,
  KnowledgeCard,
  KnowledgeCompactConnection,
  KnowledgeConnection,
  KnowledgeDiscussionView,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeEngineReads,
  KnowledgeError,
  KnowledgeGraphPatch,
  KnowledgeModelCompletion,
  KnowledgeOverviewCard,
  KnowledgePage,
  KnowledgePageRequest,
  KnowledgeSourceExcerpt,
  KnowledgeSourceHandle,
  KnowledgeSourceRef,
} from './types';

/**
 * Single internal Knowledge V1 map update operation.
 *
 * One call processes pending chat batches until no batch
 * remains. It reads one fresh snapshot per attempt. It calls
 * the selected engine outside every SQLite transaction. It
 * commits graph changes and the stream checkpoint together
 * with commitKnowledgeBatch. A conflict rebuilds from a
 * fresh snapshot. At most two retries follow one attempt.
 * A valid empty patch still advances the checkpoint.
 * Progress is emitted only after a commit.
 *
 * This slice uses chat streams only. It has no material
 * policy. It binds no provider. The caller injects the
 * completion function. The engine receives scoped reads
 * bound to the project, the snapshot, and one run catalog.
 * Reads expose handles only. They never expose stored
 * source locators. Core allocates permanent IDs.
 */

export type KnowledgeBuildMapFunction = KnowledgeEngine['buildMap'];

export type KnowledgeMapUpdateInput = Readonly<{
  db: SqlDriver;
  engine: KnowledgeEngine | KnowledgeBuildMapFunction;
  complete: KnowledgeModelCompletion;
  budgets: KnowledgeEngineBudgets;
  projectId: string;
  signal?: AbortSignal;
  onProgress?: (progress: KnowledgeMapUpdateProgress) => void | Promise<void>;
}>;

export type KnowledgeMapUpdateProgress = Readonly<{
  streamKey: string;
  graphRevision: number;
  streamRevision: number;
}>;

export type KnowledgeMapUpdateResult =
  | Readonly<{ status: 'up-to-date' }>
  | Readonly<{ status: 'committed'; batches: number; graphRevision: number }>
  | Readonly<{ status: 'error'; error: KnowledgeError }>;

const MAX_CONFLICT_RETRIES = 2;
const PATCH_ID_POOL_SIZE = 32;
const MAX_PAGE_SIZE = 32;

type Snapshot = Readonly<{
  sources: readonly KnowledgeSource[];
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  graphRevision: number;
  streamRevisions: ReadonlyMap<string, number>;
  batch: KnowledgeBatch;
  projectContext: string;
}>;

type RunState = {
  catalog: KnowledgeSourceCatalog;
  handleRef: Map<string, KnowledgeSourceRef>;
  seenIds: Set<string>;
  usedRefs: Map<string, KnowledgeSourceRef>;
  calls: number;
  textChars: number;
};

type AttemptOutcome =
  | Readonly<{ kind: 'no-batch' }>
  | Readonly<{ kind: 'committed'; graphRevision: number }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'error'; error: KnowledgeError }>;

function errorResult(code: KnowledgeError['code'], message: string, retryable: boolean): KnowledgeMapUpdateResult {
  return { status: 'error', error: { code, message, retryable } };
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function copySourceRef(ref: KnowledgeSourceRef): KnowledgeSourceRef {
  if (ref.kind === 'message') {
    return {
      kind: 'message',
      chatId: ref.chatId,
      threadId: ref.threadId,
      messageId: ref.messageId,
      version: ref.version,
      ...(ref.span ? { span: { start: ref.span.start, end: ref.span.end } } : {}),
    };
  }
  return {
    kind: 'passage',
    materialId: ref.materialId,
    version: ref.version,
    page: ref.page,
    span: { start: ref.span.start, end: ref.span.end },
  };
}

function refKey(ref: KnowledgeSourceRef): string {
  if (ref.kind === 'message') {
    return JSON.stringify([
      'message',
      ref.chatId,
      ref.threadId,
      ref.messageId,
      ref.version,
      ref.span ? [ref.span.start, ref.span.end] : null,
    ]);
  }
  return JSON.stringify(['passage', ref.materialId, ref.version, ref.page, [ref.span.start, ref.span.end]]);
}

function resolveBuildMap(engine: KnowledgeEngine | KnowledgeBuildMapFunction): KnowledgeBuildMapFunction {
  if (typeof engine === 'function') return engine;
  if (engine && typeof engine.buildMap === 'function') return engine.buildMap;
  throw new Error('Knowledge engine buildMap is required.');
}

function validateInput(input: KnowledgeMapUpdateInput): void {
  if (!input || typeof input !== 'object') throw new Error('Knowledge map update input is required.');
  if (!input.db || typeof input.db.select !== 'function' || typeof input.db.transaction !== 'function') {
    throw new Error('Knowledge map update requires a database.');
  }
  if (typeof input.projectId !== 'string' || input.projectId.length === 0) {
    throw new Error('Project ID must not be empty.');
  }
  if (typeof input.complete !== 'function') throw new Error('Knowledge model completion is required.');
  const budgets = input.budgets;
  if (
    !budgets
    || !Number.isSafeInteger(budgets.inputTokens) || budgets.inputTokens <= 0
    || !Number.isSafeInteger(budgets.outputTokens) || budgets.outputTokens <= 0
    || !Number.isSafeInteger(budgets.maxReadCalls) || budgets.maxReadCalls < 0
    || !Number.isSafeInteger(budgets.maxReadTextChars) || budgets.maxReadTextChars < 0
  ) {
    throw new Error('Invalid knowledge engine budgets.');
  }
  resolveBuildMap(input.engine);
}

function textBudgetTokens(budgets: KnowledgeEngineBudgets): number {
  // Reserve two thirds of the input budget for prompt text,
  // JSON framing, overview, prior evidence, and overhead.
  return Math.max(1, Math.floor(budgets.inputTokens / 3));
}

async function loadSnapshot(
  db: SqlDriver,
  projectId: string,
  signal: AbortSignal | undefined,
  budgetTokens: number,
): Promise<Snapshot | null> {
  throwIfAborted(signal);
  // Source versions are rechecked in the final commit, so
  // enumeration stays outside the snapshot transaction.
  const sources = await listChatKnowledgeSources(db, projectId, { signal });
  if (sources.length === 0) return null;
  throwIfAborted(signal);
  const streamKeys = [...new Set(sources.map((source) => source.streamKey))];
  // Read every snapshot value in one transaction so the graph
  // revision, cards, connections, checkpoints, and project
  // context describe one stored state. A commit from another
  // runtime between separate reads could otherwise pair new
  // records with a stale revision. No model or callback runs
  // inside this transaction.
  const state = await db.transaction(async (tx) => {
    const graph = await getKnowledgeGraphState(tx, projectId);
    const cards = await listKnowledgeCards(tx, projectId);
    const connections = await listKnowledgeConnections(tx, projectId);
    const checkpoints: Record<string, Readonly<Record<string, string>>> = {};
    const streamRevisions = new Map<string, number>();
    for (const streamKey of streamKeys) {
      const checkpoint = await getKnowledgeStreamCheckpoint(tx, projectId, streamKey);
      checkpoints[streamKey] = checkpoint.sourceVersions;
      streamRevisions.set(streamKey, checkpoint.revision);
    }
    const context = await getProjectContext(tx, projectId);
    return {
      graphRevision: graph.revision,
      cards,
      connections,
      checkpoints,
      streamRevisions,
      projectContext: context && context.contextEnabled ? context.instructions : '',
    };
  });
  throwIfAborted(signal);
  const batch = selectNextKnowledgeBatch({ sources, checkpoints: state.checkpoints, textBudgetTokens: budgetTokens });
  if (!batch) return null;
  return {
    sources,
    cards: state.cards,
    connections: state.connections,
    graphRevision: state.graphRevision,
    streamRevisions: state.streamRevisions,
    batch,
    projectContext: state.projectContext,
  };
}

function createRunState(): RunState {
  return {
    catalog: createKnowledgeSourceCatalog(`run-${ulid()}`),
    handleRef: new Map(),
    seenIds: new Set(),
    usedRefs: new Map(),
    calls: 0,
    textChars: 0,
  };
}

function registerSource(run: RunState, source: KnowledgeSource): KnowledgeSourceHandle {
  const handle = run.catalog.register(source);
  run.handleRef.set(handle, copySourceRef(source.ref));
  return handle;
}

function markUsed(run: RunState, ref: KnowledgeSourceRef): void {
  run.usedRefs.set(refKey(ref), copySourceRef(ref));
}

function overviewCards(cards: readonly KnowledgeCard[]): KnowledgeOverviewCard[] {
  const childCounts = new Map<string, number>();
  for (const card of cards) {
    if (card.parentId !== null) childCounts.set(card.parentId, (childCounts.get(card.parentId) ?? 0) + 1);
  }
  return cards.map((card) => ({
    id: card.id,
    parentId: card.parentId,
    title: card.title,
    description: card.description,
    childCount: childCounts.get(card.id) ?? 0,
  }));
}

function compactConnection(connection: KnowledgeConnection): KnowledgeCompactConnection {
  return {
    id: connection.id,
    fromId: connection.fromId,
    toId: connection.toId,
    directed: connection.directed,
    label: connection.label,
    explanation: connection.explanation,
    origin: connection.origin,
    revision: connection.revision,
  };
}

function parseCursor(cursor: string | undefined): number | null {
  if (cursor === undefined) return 0;
  if (!/^\d+$/.test(cursor)) return null;
  const offset = Number(cursor);
  return Number.isSafeInteger(offset) ? offset : null;
}

function pageLimit(limit: number): number {
  if (!Number.isFinite(limit)) return MAX_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(limit)));
}

function spendCall(run: RunState, budgets: KnowledgeEngineBudgets): boolean {
  if (run.calls >= budgets.maxReadCalls) return false;
  run.calls += 1;
  return true;
}

function spendText(run: RunState, budgets: KnowledgeEngineBudgets, length: number): boolean {
  if (run.textChars + length > budgets.maxReadTextChars) return false;
  run.textChars += length;
  return true;
}

function paginate<T>(
  run: RunState,
  budgets: KnowledgeEngineBudgets,
  signal: AbortSignal | undefined,
  request: KnowledgePageRequest,
  items: readonly T[],
  textCost: (item: T) => number,
): KnowledgePage<T> {
  throwIfAborted(signal);
  const offset = parseCursor(request.cursor);
  if (offset === null || offset >= items.length) return { items: [], nextCursor: null };
  if (!spendCall(run, budgets)) return { items: [], nextCursor: null };
  const limit = pageLimit(request.limit);
  const pageItems = items.slice(offset, offset + limit);
  const cost = pageItems.reduce((total, item) => total + textCost(item), 0);
  if (!spendText(run, budgets, cost)) return { items: [], nextCursor: null };
  return {
    items: pageItems,
    nextCursor: offset + limit < items.length ? String(offset + limit) : null,
  };
}

async function resolveHandle(
  db: SqlDriver,
  projectId: string,
  signal: AbortSignal | undefined,
  run: RunState,
  ref: KnowledgeSourceRef,
): Promise<KnowledgeSourceHandle | null> {
  if (ref.kind !== 'message') return null;
  const resolved = await resolveKnowledgeMessage(db, projectId, ref, { signal });
  if (!resolved) return null;
  return registerSource(run, resolved);
}

function buildReads(
  db: SqlDriver,
  projectId: string,
  signal: AbortSignal | undefined,
  budgets: KnowledgeEngineBudgets,
  snapshot: Snapshot,
  run: RunState,
): KnowledgeEngineReads {
  const overviewOf = overviewCards(snapshot.cards);
  const cardById = new Map(snapshot.cards.map((card) => [card.id, card]));
  const connectionById = new Map(snapshot.connections.map((connection) => [connection.id, connection]));
  const overviewText = (card: KnowledgeOverviewCard): number => card.title.length + card.description.length;

  return {
    async overview(request) {
      const page = paginate(run, budgets, signal, request, overviewOf, overviewText);
      for (const item of page.items) run.seenIds.add(item.id);
      return page;
    },

    async card(id) {
      throwIfAborted(signal);
      if (!spendCall(run, budgets)) return null;
      const found = cardById.get(id);
      if (!found) return null;
      const cost = found.title.length + found.description.length + found.aliases.reduce((sum, alias) => sum + alias.length, 0);
      if (!spendText(run, budgets, cost)) return null;
      run.seenIds.add(found.id);
      return {
        id: found.id,
        parentId: found.parentId,
        title: found.title,
        description: found.description,
        aliases: [...found.aliases],
        revision: found.revision,
      };
    },

    async children(id, request) {
      const page = paginate(
        run,
        budgets,
        signal,
        request,
        overviewOf.filter((card) => card.parentId === id),
        overviewText,
      );
      for (const item of page.items) run.seenIds.add(item.id);
      return page;
    },

    async connections(id, request) {
      const compact = snapshot.connections
        .filter((connection) => connection.fromId === id || connection.toId === id)
        .map(compactConnection);
      const page = paginate(run, budgets, signal, request, compact, (item) => item.label.length + item.explanation.length);
      for (const item of page.items) {
        run.seenIds.add(item.id);
        run.seenIds.add(item.fromId);
        run.seenIds.add(item.toId);
      }
      return page;
    },

    async connection(id) {
      throwIfAborted(signal);
      if (!spendCall(run, budgets)) return null;
      const found = connectionById.get(id);
      if (!found) return null;
      if (!spendText(run, budgets, found.label.length + found.explanation.length)) return null;
      const fromHandles: KnowledgeSourceHandle[] = [];
      for (const ref of found.fromSources) {
        const handle = await resolveHandle(db, projectId, signal, run, ref);
        if (handle) fromHandles.push(handle);
      }
      const toHandles: KnowledgeSourceHandle[] = [];
      for (const ref of found.toSources) {
        const handle = await resolveHandle(db, projectId, signal, run, ref);
        if (handle) toHandles.push(handle);
      }
      run.seenIds.add(found.id);
      run.seenIds.add(found.fromId);
      run.seenIds.add(found.toId);
      return { ...compactConnection(found), fromSourceHandles: fromHandles, toSourceHandles: toHandles };
    },

    async discussions(id, request) {
      throwIfAborted(signal);
      const card = cardById.get(id);
      if (!card) return { items: [], nextCursor: null };
      const offset = parseCursor(request.cursor);
      if (offset === null || offset >= card.discussions.length) return { items: [], nextCursor: null };
      if (!spendCall(run, budgets)) return { items: [], nextCursor: null };
      const limit = pageLimit(request.limit);
      const rawPage = card.discussions.slice(offset, offset + limit);
      const views: KnowledgeDiscussionView[] = [];
      for (const discussion of rawPage) {
        const handles: KnowledgeSourceHandle[] = [];
        for (const ref of discussion.sources) {
          const handle = await resolveHandle(db, projectId, signal, run, ref);
          if (handle) handles.push(handle);
        }
        if (handles.length > 0) views.push({ summary: discussion.summary, sourceHandles: handles });
      }
      const cost = views.reduce((total, view) => total + view.summary.length, 0);
      if (!spendText(run, budgets, cost)) return { items: [], nextCursor: null };
      run.seenIds.add(id);
      return {
        items: views,
        nextCursor: offset + limit < card.discussions.length ? String(offset + limit) : null,
      };
    },

    async search(query, request) {
      const needle = query.trim().toLowerCase();
      const matches = (needle
        ? snapshot.cards.filter((card) => card.title.toLowerCase().includes(needle)
          || card.description.toLowerCase().includes(needle)
          || card.aliases.some((alias) => alias.toLowerCase().includes(needle)))
        : snapshot.cards)
        .map((card) => overviewOf.find((item) => item.id === card.id)!);
      const page = paginate(run, budgets, signal, request, matches, overviewText);
      for (const item of page.items) run.seenIds.add(item.id);
      return page;
    },

    async source(handle) {
      throwIfAborted(signal);
      if (!spendCall(run, budgets)) return null;
      const excerpt: KnowledgeSourceExcerpt | null = run.catalog.excerpt(handle);
      if (!excerpt) return null;
      if (!spendText(run, budgets, excerpt.text.length)) return null;
      const ref = run.handleRef.get(handle);
      if (ref) markUsed(run, ref);
      return excerpt;
    },
  };
}

function allocateIds(snapshot: Snapshot): { newCardIds: string[]; newConnectionIds: string[] } {
  const taken = new Set<string>([
    ...snapshot.cards.map((card) => card.id),
    ...snapshot.connections.map((connection) => connection.id),
  ]);
  const makePool = (): string[] => {
    const pool: string[] = [];
    while (pool.length < PATCH_ID_POOL_SIZE) {
      const id = ulid();
      if (!taken.has(id)) {
        taken.add(id);
        pool.push(id);
      }
    }
    return pool;
  };
  return { newCardIds: makePool(), newConnectionIds: makePool() };
}

async function attemptOnce(
  db: SqlDriver,
  buildMap: KnowledgeBuildMapFunction,
  complete: KnowledgeModelCompletion,
  budgets: KnowledgeEngineBudgets,
  projectId: string,
  signal: AbortSignal | undefined,
  onProgress: KnowledgeMapUpdateInput['onProgress'],
): Promise<AttemptOutcome> {
  // Reconcile stored work before every model snapshot, even
  // when no eligible source remains. A clean run writes nothing.
  await reconcileKnowledgeProject({ db, projectId, signal });
  const snapshot = await loadSnapshot(db, projectId, signal, textBudgetTokens(budgets));
  if (!snapshot) return { kind: 'no-batch' };

  const run = createRunState();
  const sourceByKey = new Map(snapshot.sources.map((source) => [source.sourceKey, source]));
  const batchSources: KnowledgeBatchSource[] = [];
  for (const item of snapshot.batch.items) {
    const base = sourceByKey.get(item.sourceKey);
    if (!base) throw new Error('Knowledge batch names an unknown source.');
    const handle = registerSource(run, {
      ref: item.ref,
      sourceKey: item.sourceKey,
      streamKey: item.streamKey,
      text: item.text,
      role: item.role,
      createdAt: item.createdAt,
      sequence: item.sequence,
    });
    markUsed(run, item.ref);
    batchSources.push({
      handle,
      text: item.text,
      role: item.role,
      usage: item.usage,
      streamKey: item.streamKey,
      createdAt: item.createdAt,
    });
  }

  const engineContext: KnowledgeEngineContext = {
    reads: buildReads(db, projectId, signal, budgets, snapshot, run),
    complete,
    budgets,
    ...(signal ? { signal } : {}),
  };
  const engineInput: KnowledgeBuildMapInput = {
    projectContext: snapshot.projectContext,
    batch: batchSources,
    overview: [],
  };

  let patch: KnowledgeGraphPatch;
  try {
    patch = await buildMap(engineContext, engineInput);
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (error instanceof Error && error.message === 'Invalid knowledge graph patch.') {
      return {
        kind: 'error',
        error: { code: 'invalid-output', message: 'Invalid knowledge graph patch.', retryable: true },
      };
    }
    return {
      kind: 'error',
      error: { code: 'unavailable', message: 'Knowledge model is unavailable.', retryable: true },
    };
  }
  throwIfAborted(signal);

  const { newCardIds, newConnectionIds } = allocateIds(snapshot);
  const applied = applyKnowledgePatch({
    patch,
    currentCards: snapshot.cards,
    currentConnections: snapshot.connections,
    seenIds: run.seenIds,
    newCardIds,
    newConnectionIds,
    resolveSource: (selection) => {
      const ref = run.catalog.resolve(selection);
      if (ref) markUsed(run, ref);
      return ref;
    },
  });
  if (applied.status !== 'ok') {
    return {
      kind: 'error',
      error: { code: 'invalid-output', message: 'Invalid knowledge graph patch.', retryable: true },
    };
  }
  throwIfAborted(signal);

  const streamKey = snapshot.batch.streamKey;
  const commit = await commitKnowledgeBatch(
    db,
    {
      projectId,
      streamKey,
      expectedGraphRevision: snapshot.graphRevision,
      expectedStreamRevision: snapshot.streamRevisions.get(streamKey) ?? 0,
      nextSourceVersions: snapshot.batch.nextSourceVersions,
      changedCards: applied.changedCards,
      changedConnections: applied.changedConnections,
    },
    async (tx) => {
      throwIfAborted(signal);
      for (const ref of run.usedRefs.values()) {
        if (ref.kind !== 'message') return { status: 'changed' as const };
        const resolved = await resolveKnowledgeMessage(tx, projectId, ref, { signal });
        if (!resolved) return { status: 'changed' as const };
      }
      return { status: 'current' as const };
    },
  );

  if (commit.status === 'conflict') return { kind: 'conflict' };
  if (commit.status === 'source-unavailable') {
    return {
      kind: 'error',
      error: { code: 'source-unavailable', message: 'Knowledge map source is unavailable.', retryable: false },
    };
  }
  await onProgress?.({
    streamKey,
    graphRevision: commit.graphRevision,
    streamRevision: commit.streamRevision,
  });
  return { kind: 'committed', graphRevision: commit.graphRevision };
}

async function runUpdate(input: KnowledgeMapUpdateInput): Promise<KnowledgeMapUpdateResult> {
  const buildMap = resolveBuildMap(input.engine);
  try {
    let batches = 0;
    let graphRevision = 0;
    while (true) {
      let conflicts = 0;
      while (true) {
        const outcome = await attemptOnce(
          input.db,
          buildMap,
          input.complete,
          input.budgets,
          input.projectId,
          input.signal,
          input.onProgress,
        );
        if (outcome.kind === 'no-batch') {
          return batches === 0
            ? { status: 'up-to-date' }
            : { status: 'committed', batches, graphRevision };
        }
        if (outcome.kind === 'committed') {
          batches += 1;
          graphRevision = outcome.graphRevision;
          break;
        }
        if (outcome.kind === 'error') return { status: 'error', error: outcome.error };
        conflicts += 1;
        if (conflicts > MAX_CONFLICT_RETRIES) {
          return errorResult('conflict', 'Knowledge map changed during update.', true);
        }
      }
    }
  } catch (error) {
    if (isAbortError(error) || input.signal?.aborted) {
      return errorResult('cancelled', 'Knowledge map update was cancelled.', true);
    }
    throw error;
  }
}

const activeRuns = new WeakMap<SqlDriver, Map<string, Promise<KnowledgeMapUpdateResult>>>();

export async function updateKnowledgeMap(input: KnowledgeMapUpdateInput): Promise<KnowledgeMapUpdateResult> {
  validateInput(input);
  let byProject = activeRuns.get(input.db);
  if (!byProject) {
    byProject = new Map();
    activeRuns.set(input.db, byProject);
  }
  const existing = byProject.get(input.projectId);
  if (existing) return existing;
  const promise = runUpdate(input);
  byProject.set(input.projectId, promise);
  try {
    return await promise;
  } finally {
    if (byProject.get(input.projectId) === promise) byProject.delete(input.projectId);
  }
}
