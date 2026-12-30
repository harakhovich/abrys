import { knowledgeSourceRefKey } from './sourceState';
import type { SqlDriver } from '../db/sqlDriver';
import { ulid } from '../domain/ulid';
import { getProjectContext } from '../db/repos/projectsRepo';
import { selectNextKnowledgeBatch, type KnowledgeBatch } from './batching';
import { applyKnowledgePatch } from './graph';
import { listChatKnowledgeSources, type KnowledgeSource } from './sources';
import {
  checkKnowledgeScopedSourcesCurrent,
  loadKnowledgeAuthorizedPassages,
  type KnowledgeScopedMaterialPolicy,
} from './scopedSources';
import type { KnowledgeBatchableSource } from './batching';
import { reconcileKnowledgeProject } from './reconcileProject';
import {
  buildKnowledgeModelReads,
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

type Snapshot = Readonly<{
  sources: readonly KnowledgeBatchableSource[];
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  feedback: ReadonlySet<string>;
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

async function loadSnapshot(
  db: SqlDriver,
  projectId: string,
  signal: AbortSignal | undefined,
  budgetTokens: number,
): Promise<Snapshot | null> {
  throwIfAborted(signal);
  // Source versions are rechecked in the final commit, so
  // enumeration stays outside the snapshot transaction.
  const chatSources = await listChatKnowledgeSources(db, projectId, { signal });
  const material = await loadKnowledgeAuthorizedPassages(db, projectId, { signal });
  const sources: readonly KnowledgeBatchableSource[] = [...chatSources, ...material.passages];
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
    graphRevision: state.graphRevision,
    streamRevisions: state.streamRevisions,
    batch,
    projectContext: state.projectContext,
    materialPolicies: material.policies,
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

  const engineContext: KnowledgeEngineContext = {
    reads: buildKnowledgeModelReads({
      db,
      projectId,
      signal,
      budgets,
      snapshot: { cards: snapshot.cards, connections: snapshot.connections.filter((connection) => !snapshot.feedback.has(knowledgeConnectionFeedbackKey(connection))) },
      run,
    }),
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
    presentedGraphIds: run.presentedGraphIds,
    newCardIds,
    newConnectionIds,
    resolveSource: (selection) => {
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
    [...run.usedRefs].filter(([, ref]) => ref.kind === 'passage'),
  );
  for (const id of run.presentedGraphIds) {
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
      changedConnections: applied.changedConnections.filter(
        (connection) => !snapshot.feedback.has(knowledgeConnectionFeedbackKey(connection)),
      ),
    },
    async (tx) => {
      throwIfAborted(signal);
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
