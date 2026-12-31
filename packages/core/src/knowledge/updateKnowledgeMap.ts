import { knowledgeSourceRefKey } from './sourceState';
import type { SqlDriver } from '../db/sqlDriver';
import { ulid } from '../domain/ulid';
import { getMessage } from '../db/repos/messagesRepo';
import { getThread } from '../db/repos/threadsRepo';
import { getProjectContext } from '../db/repos/projectsRepo';
import { selectNextKnowledgeBatch, type KnowledgeBatch } from './batching';
import { applyKnowledgePatch } from './graph';
import type { KnowledgeSource } from './sources';
import {
  checkKnowledgeScopedSourcesCurrent,
  loadKnowledgeProjectSources,
  type KnowledgeScopedMaterialPolicy,
} from './scopedSources';
import type { KnowledgeBatchableSource } from './batching';
import { reconcileKnowledgeProject } from './reconcileProject';
import {
  createKnowledgeModelAccess,
  createKnowledgeModelRun,
  markKnowledgeModelSourceUsed,
  registerKnowledgeModelSource,
} from './modelReads';
import {
  commitKnowledgeBatch,
  getKnowledgeGraphState,
  getKnowledgeStreamCheckpoint,
  listKnowledgeCards,
  listKnowledgeConnections,
  listKnowledgeConnectionFeedback,
  listKnowledgeGraphEvidence,
  listKnowledgeSuppressedRelations,
  type KnowledgeSuppressedRelation,
  knowledgeConnectionFeedbackKey,
} from './storage';
import type {
  KnowledgeBatchSource,
  KnowledgeBuildMapInput,
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeError,
  KnowledgeGraphPatch,
  KnowledgeModelCompletion,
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
 * Chat streams and authorized material streams share
 * this loop. Material passages come only from T19a
 * stored policies with current page fingerprints.
 * The commit rechecks every snapshot policy and every
 * opened source, so narrowing during completion
 * rejects the in-flight batch. It binds no provider.
 * The caller injects the completion function. The
 * engine receives scoped reads bound to the project,
 * the snapshot, and one run catalog.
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
  ownsRun?: (db: SqlDriver) => Promise<boolean>;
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
const MAX_COMPLETIONS_PER_UPDATE = 120;
const MAX_COMPLETIONS_WITH_CONFLICTS = 8;
const completionBudgetExceeded = 'Knowledge map completion budget was exhausted.';
const PATCH_ID_POOL_SIZE = 32;

type Snapshot = Readonly<{
  sources: readonly KnowledgeBatchableSource[];
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  feedback: ReadonlySet<string>;
  suppressed: readonly KnowledgeSuppressedRelation[];
  graphRevision: number;
  streamRevisions: ReadonlyMap<string, number>;
  batch: KnowledgeBatch;
  projectContext: string;
  materialPolicies: readonly KnowledgeScopedMaterialPolicy[];
}>;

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

async function filterSuppressedRelations(
  db: SqlDriver,
  connections: readonly KnowledgeConnection[],
  suppressed: readonly KnowledgeSuppressedRelation[],
): Promise<readonly KnowledgeConnection[]> {
  if (!suppressed.length) return connections;
  const messageRoots = new Map<string, string>();
  async function root(id: string): Promise<string> {
    const known = messageRoots.get(id);
    if (known) return known;
    const visited = new Set([id]);
    let cursor = id;
    for (let depth = 0; depth < 16; depth += 1) {
      const row = await getMessage(db, cursor);
      const next = row?.versionOf ?? row?.editOf;
      if (!next || visited.has(next)) break;
      cursor = next;
      visited.add(cursor);
    }
    for (const visitedId of visited) messageRoots.set(visitedId, cursor);
    return cursor;
  }
  async function identity(ref: KnowledgeSourceRef) {
    return ref.kind === 'message'
      ? JSON.stringify(['message', ref.chatId, ref.threadId, await root(ref.messageId)])
      : JSON.stringify(['passage', ref.materialId, ref.page]);
  }
  async function overlaps(left: readonly KnowledgeSourceRef[], right: readonly KnowledgeSourceRef[]) {
    for (const first of left) {
      const key = await identity(first);
      for (const second of right) {
        if (key !== await identity(second)) continue;
        if (!first.span || !second.span || first.span.start < second.span.end && second.span.start < first.span.end) return true;
      }
    }
    return false;
  }
  const visible: KnowledgeConnection[] = [];
  for (const connection of connections) {
    let hidden = false;
    for (const relation of suppressed) {
      const aligned = connection.fromId === relation.fromId && connection.toId === relation.toId;
      const reversed = connection.fromId === relation.toId && connection.toId === relation.fromId;
      if (!aligned && !reversed) continue;
      const from = aligned ? relation.fromSources : relation.toSources;
      const to = aligned ? relation.toSources : relation.fromSources;
      if (await overlaps(connection.fromSources, from) && await overlaps(connection.toSources, to)) {
        hidden = true;
        break;
      }
    }
    if (!hidden) visible.push(connection);
  }
  return visible;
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
  const { sources, policies } = await loadKnowledgeProjectSources(db, projectId, { signal });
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
    const feedback = await listKnowledgeConnectionFeedback(tx, projectId);
    const suppressed = [
      ...connections.filter((connection) => feedback.has(knowledgeConnectionFeedbackKey(connection))),
      ...await listKnowledgeSuppressedRelations(tx, projectId),
    ];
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
      feedback,
      suppressed,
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
    feedback: state.feedback,
    suppressed: state.suppressed,
    graphRevision: state.graphRevision,
    streamRevisions: state.streamRevisions,
    batch,
    projectContext: state.projectContext,
    materialPolicies: policies,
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
  ownsRun: KnowledgeMapUpdateInput['ownsRun'],
): Promise<AttemptOutcome> {
  // Reconcile stored work before every model snapshot, even
  // when no eligible source remains. A clean run writes nothing.
  if (ownsRun && !(await ownsRun(db))) return { kind: 'error', error: { code: 'conflict', message: 'Another executor owns the map.', retryable: true } };
  await reconcileKnowledgeProject({ db, projectId, signal });
  const snapshot = await loadSnapshot(db, projectId, signal, textBudgetTokens(budgets));
  if (!snapshot) return { kind: 'no-batch' };

  const run = createKnowledgeModelRun();
  const sourceByKey = new Map(snapshot.sources.map((source) => [source.sourceKey, source]));
  const batchSources: KnowledgeBatchSource[] = [];
  for (const item of snapshot.batch.items) {
    const base = sourceByKey.get(item.sourceKey);
    if (!base) throw new Error('Knowledge batch names an unknown source.');
    let handle: string;
    if (item.ref.kind === 'message') {
      if (item.createdAt === undefined || item.sequence === undefined) {
        throw new Error('Knowledge message batch item is missing time data.');
      }
      if (base.ref.kind !== 'message') throw new Error('Knowledge batch item kind does not match its source.');
      const messageBase = base as KnowledgeSource;
      handle = registerKnowledgeModelSource(run, {
        ref: item.ref,
        sourceKey: item.sourceKey,
        streamKey: item.streamKey,
        text: item.text,
        role: messageBase.role,
        createdAt: item.createdAt,
        sequence: item.sequence,
      });
    } else {
      handle = registerKnowledgeModelSource(run, {
        ref: item.ref,
        sourceKey: item.sourceKey,
        streamKey: item.streamKey,
        text: item.text,
        role: 'material',
        page: item.ref.page,
      });
    }
    markKnowledgeModelSourceUsed(run, item.ref);
    batchSources.push({
      handle,
      text: item.text,
      role: item.role,
      usage: item.usage,
      streamKey: item.streamKey,
      ...(item.createdAt !== undefined ? { createdAt: item.createdAt } : {}),
    });
  }

  const message = snapshot.batch.items.find((item) => item.ref.kind === 'message');
  const thread = message ? await getThread(db, message.streamKey) : null;
  const anchorKey = thread?.anchorType === 'message' || thread?.anchorType === 'fragment' ? thread.anchorMessageId : null;
  const sourceAnchor = anchorKey && !snapshot.batch.items.some(({ sourceKey }) => sourceKey === anchorKey)
    ? sourceByKey.get(anchorKey) : undefined;
  const anchor = sourceAnchor?.ref.kind === 'message' && sourceAnchor.ref.threadId === thread?.parentThreadId
    ? sourceAnchor as KnowledgeSource : undefined;
  const anchorLength = Math.min(800, Math.floor(budgets.inputTokens / 10));
  if (anchor) markKnowledgeModelSourceUsed(run, anchor.ref);

  const access = createKnowledgeModelAccess({
    db, projectId, signal, budgets,
    snapshot: { cards: snapshot.cards, connections: snapshot.connections.filter((connection) => !snapshot.feedback.has(knowledgeConnectionFeedbackKey(connection))) },
    run,
  });
  const catalogue = await access.catalogue();
  const allowedGraphIds = new Set([...catalogue.cards, ...catalogue.connections].map(({ id }) => id));
  const graphById = new Map([...snapshot.cards, ...snapshot.connections].map((item) => [item.id, item]));
  let presented: { graphIds: ReadonlySet<string>; sourceHandles: ReadonlySet<string> } | undefined;
  const engineContext: KnowledgeEngineContext = {
    reads: access.reads,
    complete: async (request) => {
      const stillCurrent = await db.transaction(async (tx) => {
        const graph = await getKnowledgeGraphState(tx, projectId);
        if (graph.revision !== snapshot.graphRevision || (ownsRun && !(await ownsRun(tx)))) return false;
        const inherited = presented ? await listKnowledgeGraphEvidence(tx, projectId) : undefined;
        const refs = [...run.usedRefs.values()];
        for (const id of presented?.graphIds ?? []) {
          const item = graphById.get(id);
          if (!item) return false;
          if ('fromSources' in item) refs.push(...item.fromSources, ...item.toSources);
          else refs.push(...item.discussions.flatMap(({ sources }) => sources));
          refs.push(...(inherited?.get(`card/${id}`)?.refs ?? []), ...(inherited?.get(`connection/${id}`)?.refs ?? []));
        }
        const unique = new Map(refs.map((ref) => [knowledgeSourceRefKey(ref), ref]));
        return checkKnowledgeScopedSourcesCurrent(tx, projectId, unique.values(), snapshot.materialPolicies, { signal });
      });
      if (!stillCurrent) throw new Error('Knowledge map inputs changed before completion.');
      return complete(request);
    },
    presentMapEvidence: ({ graphIds, sourceHandles }) => {
      if (graphIds.some((id) => !allowedGraphIds.has(id) || !graphById.has(id)) ||
        sourceHandles.some((handle) => !run.handleRef.has(handle))) throw new Error('Invalid knowledge graph patch.');
      presented = { graphIds: new Set(graphIds), sourceHandles: new Set(sourceHandles) };
    },
    budgets,
    ...(signal ? { signal } : {}),
  };
  const engineInput: KnowledgeBuildMapInput = {
    projectContext: snapshot.projectContext,
    batch: batchSources,
    ...(anchor ? { contextAnchor: {
      text: anchor.text.slice(0, anchorLength), role: anchor.role, usage: 'context',
      streamKey: anchor.streamKey, createdAt: anchor.createdAt,
    } } : {}),
    overview: [],
    catalogue,
  };

  let patch: KnowledgeGraphPatch;
  try {
    patch = await buildMap(engineContext, engineInput);
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (error instanceof Error && error.message === 'Knowledge map inputs changed before completion.') return { kind: 'conflict' };
    if (error instanceof Error && [completionBudgetExceeded, 'Knowledge map input exceeds token budget.'].includes(error.message)) {
      return { kind: 'error', error: { code: 'unavailable', message: error.message, retryable: false } };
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

  const newHandles = new Set(batchSources.filter(({ usage }) => usage === 'new').map(({ handle }) => handle));
  if (patch.retireConnections?.some(({ sources }) => !sources.some(({ handle }) => newHandles.has(handle)))) {
    return { kind: 'error', error: { code: 'invalid-output', message: 'A retired connection requires new correction evidence.', retryable: true } };
  }
  const { newCardIds, newConnectionIds } = allocateIds(snapshot);
  const applied = applyKnowledgePatch({
    patch,
    currentCards: snapshot.cards,
    currentConnections: snapshot.connections,
    presentedGraphIds: presented?.graphIds ?? run.presentedGraphIds,
    newCardIds,
    newConnectionIds,
    resolveSource: (selection) => {
      if (presented && !presented.sourceHandles.has(selection.handle)) return null;
      const ref = run.catalog.resolve(selection);
      if (ref) markKnowledgeModelSourceUsed(run, ref);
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

  const storedEvidence = await listKnowledgeGraphEvidence(db, projectId);
  const evidenceRefs = new Map(
    [...run.usedRefs].filter(([, ref]) => ref.kind === 'passage' || ref.documentMaterialId || ref.messageId === anchor?.ref.messageId),
  );
  for (const id of presented?.graphIds ?? run.presentedGraphIds) {
    for (const kind of ['card', 'connection']) {
      const entry = storedEvidence.get(`${kind}/${id}`);
      for (const ref of entry?.refs ?? []) evidenceRefs.set(knowledgeSourceRefKey(ref), ref);
    }
  }
  for (const card of applied.changedCards) {
    for (const ref of storedEvidence.get(`card/${card.id}`)?.refs ?? []) {
      evidenceRefs.set(knowledgeSourceRefKey(ref), ref);
    }
  }
  const publishConnections = await filterSuppressedRelations(
    db, applied.changedConnections.filter((connection) => !snapshot.feedback.has(knowledgeConnectionFeedbackKey(connection))),
    snapshot.suppressed,
  );
  const streamKey = snapshot.batch.streamKey;
  const commit = await commitKnowledgeBatch(
    db,
    {
      projectId,
      streamKey,
      expectedGraphRevision: snapshot.graphRevision,
      expectedStreamRevision: snapshot.streamRevisions.get(streamKey) ?? 0,
      nextSourceVersions: snapshot.batch.nextSourceVersions,
      evidence: { refs: [...evidenceRefs.values()], policyRevisions: {} },
      changedCards: applied.changedCards,
      changedConnections: publishConnections,
      retiredConnectionIds: applied.retiredConnectionIds,
    },
    async (tx) => {
      throwIfAborted(signal);
      if (ownsRun && !(await ownsRun(tx))) return { status: 'changed' as const };
      const current = await checkKnowledgeScopedSourcesCurrent(
        tx, projectId, [...run.usedRefs.values(), ...evidenceRefs.values()], snapshot.materialPolicies, { signal },
      );
      return current ? { status: 'current' as const } : { status: 'changed' as const };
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
    let totalCompletions = 0;
    while (true) {
      let conflicts = 0;
      let batchCompletions = 0;
      const complete: KnowledgeModelCompletion = (request) => {
        if (totalCompletions >= MAX_COMPLETIONS_PER_UPDATE || batchCompletions >= MAX_COMPLETIONS_WITH_CONFLICTS) {
          throw new Error(completionBudgetExceeded);
        }
        totalCompletions += 1;
        batchCompletions += 1;
        return input.complete(request);
      };
      while (true) {
        const outcome = await attemptOnce(
          input.db,
          buildMap,
          complete,
          input.budgets,
          input.projectId,
          input.signal,
          input.onProgress,
          input.ownsRun,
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
