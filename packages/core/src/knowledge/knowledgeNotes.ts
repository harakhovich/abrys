import type { SqlDriver } from '../db/sqlDriver';
import { ulid } from '../domain/ulid';
import { getProject, getProjectContext } from '../db/repos/projectsRepo';
import {
  buildKnowledgeModelReads,
  createKnowledgeModelRun,
  resolveKnowledgeModelSelection,
  type KnowledgeModelRun,
} from './modelReads';
import { planKnowledgeNotePublication, publishKnowledgeNote } from './notePlan';
import {
  classifyKnowledgeScopedMessageRefs,
  checkKnowledgeScopedSourcesCurrent,
  classifyKnowledgePassageRefs,
  dedupeKnowledgeSourceRefs,
  getKnowledgeGraphEvidenceVisibility,
  knowledgePolicyRevisions,
  loadKnowledgeMaterialPolicies,
} from './scopedSources';
import {
  knowledgeSourceRefKey,
  type KnowledgeClassifiedSourceRef,
} from './sourceState';
import {
  getKnowledgeGraphState,
  getKnowledgeNote,
  getKnowledgeNoteEvidence,
  listKnowledgeCards,
  listKnowledgeGraphEvidence,
  listActiveKnowledgeConnections,
  writeKnowledgeNote,
  writeKnowledgeNoteEvidence,
} from './storage';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeDiscussion,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeError,
  KnowledgeGenerateNotesInput,
  KnowledgeGenerateNotesResult,
  KnowledgeModelCompletion,
  KnowledgeNote,
  KnowledgeNotesPlanItem,
  KnowledgeNotesSectionDraft,
  KnowledgeScope,
  KnowledgeSection,
  KnowledgeSourceRef,
} from './types';

/**
 * Project scoped Knowledge Notes reads and refresh for T13d.
 *
 * The getter is read only. It reads the graph and the stored
 * note in one local transaction. It classifies every
 * citation and every current discussion or connection source
 * of a section dependency. Passage sources classify only
 * through the stored material policy. A section with a
 * citation, a dependency source, or a lineage source that
 * lost access or has no classification never reaches the
 * caller, even when the section cites another source. A
 * superseded or revision stale section stays visible with
 * a stale status. Fresh requires every section to use
 * current dependencies and current citations and to cover
 * exactly the current candidate set.
 *
 * Refresh reads one consistent snapshot. It classifies
 * candidate evidence before generation. Lost access or a
 * source with no classification stops refresh before any
 * model call and requires map reconciliation. Card and
 * connection text has no field level provenance, so stored
 * text can still name removed evidence. It runs every model
 * call outside a transaction and stages every draft in
 * memory. An initial small note tries complete mode. A
 * refresh or a long input uses plan mode, then one section
 * call per non-retained entry. Retained sections keep the
 * stored object. Publish validates every draft, citation,
 * dependency, and stable link. A draft quote resolves only
 * when the engine opened the handle through reads.source
 * in this run. One short final transaction rechecks project
 * scope, graph revision, candidate objects and revisions,
 * snapshot material policies, every actual input source
 * version, every opened source, every output citation,
 * retained lineage, and the publication revision before
 * it writes one note row and its evidence lineage. The
 * lineage records every source sent to the model for a
 * section, including material passages the draft did not
 * cite. Summary reads and writes play no part in this
 * flow.
 */

export type KnowledgeGenerateNotesFunction = KnowledgeEngine['generateNotes'];

export type KnowledgeNoteStatus = 'missing' | 'stale' | 'fresh';

export type KnowledgeNotesReadResult =
  | Readonly<{ status: 'missing'; scope: KnowledgeScope }>
  | Readonly<{
      status: 'stale';
      scope: KnowledgeScope;
      note?: KnowledgeNote;
      staleSectionIds: readonly string[];
      reason?: 'new-discussions' | 'updated-material';
    }>
  | Readonly<{ status: 'fresh'; scope: KnowledgeScope; note: KnowledgeNote }>;

export type KnowledgeNotesRefreshInput = Readonly<{
  db: SqlDriver;
  engine: KnowledgeEngine | KnowledgeGenerateNotesFunction;
  complete: KnowledgeModelCompletion;
  budgets: KnowledgeEngineBudgets;
  projectId: string;
  scope: KnowledgeScope;
  signal?: AbortSignal;
  now?: string;
}>;

export type KnowledgeNotesRefreshResult =
  | Readonly<{ status: 'refreshed'; scope: KnowledgeScope; note: KnowledgeNote }>
  | Readonly<{ status: 'error'; error: KnowledgeError }>;

const COMPLETE_MAX_CANDIDATES = 4;
const SECTION_ID_POOL_SIZE = 32;

type ModelCallOutcome =
  | Readonly<{ status: 'ok'; result: KnowledgeGenerateNotesResult }>
  | Readonly<{ status: 'error'; error: KnowledgeError }>;

type Snapshot = Readonly<{
  graphRevision: number;
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  note: KnowledgeNote | null;
}>;

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function aborted(error: Error | undefined, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true || (error !== undefined && error.name === 'AbortError');
}

function errorResult(code: KnowledgeError['code'], message: string, retryable: boolean): KnowledgeNotesRefreshResult {
  return { status: 'error', error: { code, message, retryable } };
}

function resolveGenerateNotes(
  engine: KnowledgeEngine | KnowledgeGenerateNotesFunction,
): KnowledgeGenerateNotesFunction {
  if (typeof engine === 'function') return engine;
  if (engine && typeof engine.generateNotes === 'function') return engine.generateNotes;
  throw new Error('Knowledge engine generateNotes is required.');
}

function copyScope(scope: KnowledgeScope): KnowledgeScope {
  return scope.kind === 'project' ? { kind: 'project' } : { kind: 'card', cardId: scope.cardId };
}

function isValidScope(scope: KnowledgeScope | undefined): scope is KnowledgeScope {
  if (!scope || typeof scope !== 'object') return false;
  if (scope.kind === 'project') return true;
  return scope.kind === 'card' && typeof scope.cardId === 'string' && scope.cardId.length > 0;
}

function validateRefreshInput(input: KnowledgeNotesRefreshInput): void {
  if (!input || typeof input !== 'object') throw new Error('Knowledge notes refresh input is required.');
  if (!input.db || typeof input.db.select !== 'function' || typeof input.db.transaction !== 'function') {
    throw new Error('Knowledge notes refresh requires a database.');
  }
  if (typeof input.projectId !== 'string' || input.projectId.length === 0) {
    throw new Error('Project ID must not be empty.');
  }
  if (!isValidScope(input.scope)) throw new Error('Knowledge note scope is invalid.');
  if (typeof input.complete !== 'function') throw new Error('Knowledge model completion is required.');
  if (input.now !== undefined && (typeof input.now !== 'string' || Number.isNaN(Date.parse(input.now)))) {
    throw new Error('Invalid knowledge note time.');
  }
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
  resolveGenerateNotes(input.engine);
}

function scopedGraph(
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
  scope: KnowledgeScope,
): { cards: readonly KnowledgeCard[]; connections: readonly KnowledgeConnection[] } {
  if (scope.kind === 'project') return { cards, connections };
  return {
    cards: cards.filter((card) => card.id === scope.cardId),
    connections: connections.filter((connection) => connection.fromId === scope.cardId || connection.toId === scope.cardId),
  };
}

function revisionMap(records: readonly Readonly<{ id: string; revision: number }>[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const record of records) map[record.id] = record.revision;
  return map;
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length || new Set(left).size !== left.length || new Set(right).size !== right.length) {
    return false;
  }
  const rightSet = new Set(right);
  return left.every((value) => rightSet.has(value));
}

function sameRef(left: KnowledgeSourceRef, right: KnowledgeSourceRef): boolean {
  return knowledgeSourceRefKey(left) === knowledgeSourceRefKey(right);
}

function sameRefArray(left: readonly KnowledgeSourceRef[], right: readonly KnowledgeSourceRef[]): boolean {
  if (left.length !== right.length) return false;
  for (const [index, ref] of left.entries()) {
    const rightRef = right[index];
    if (rightRef === undefined || !sameRef(ref, rightRef)) return false;
  }
  return true;
}

function sameDiscussion(left: KnowledgeDiscussion, right: KnowledgeDiscussion): boolean {
  return left.summary === right.summary && sameRefArray(left.sources, right.sources);
}

function sameCandidateCard(left: KnowledgeCard, right: KnowledgeCard): boolean {
  if (left.id !== right.id
    || left.parentId !== right.parentId
    || left.title !== right.title
    || left.description !== right.description
    || left.revision !== right.revision
    || !sameStringSet(left.aliases, right.aliases)
    || left.discussions.length !== right.discussions.length) return false;
  for (const [index, discussion] of left.discussions.entries()) {
    const rightDiscussion = right.discussions[index];
    if (rightDiscussion === undefined || !sameDiscussion(discussion, rightDiscussion)) return false;
  }
  return true;
}

function sameCandidateConnection(left: KnowledgeConnection, right: KnowledgeConnection): boolean {
  return left.id === right.id
    && left.fromId === right.fromId
    && left.toId === right.toId
    && left.directed === right.directed
    && left.label === right.label
    && left.explanation === right.explanation
    && left.origin === right.origin
    && left.revision === right.revision
    && sameRefArray(left.fromSources, right.fromSources)
    && sameRefArray(left.toSources, right.toSources);
}

function sameScopedGraph(
  left: { cards: readonly KnowledgeCard[]; connections: readonly KnowledgeConnection[] },
  right: { cards: readonly KnowledgeCard[]; connections: readonly KnowledgeConnection[] },
): boolean {
  if (left.cards.length !== right.cards.length || left.connections.length !== right.connections.length) return false;
  const leftCards = [...left.cards].sort((a, b) => a.id.localeCompare(b.id));
  const rightCards = [...right.cards].sort((a, b) => a.id.localeCompare(b.id));
  for (const [index, card] of leftCards.entries()) {
    const rightCard = rightCards[index];
    if (rightCard === undefined || !sameCandidateCard(card, rightCard)) return false;
  }
  const leftConnections = [...left.connections].sort((a, b) => a.id.localeCompare(b.id));
  const rightConnections = [...right.connections].sort((a, b) => a.id.localeCompare(b.id));
  for (const [index, connection] of leftConnections.entries()) {
    const rightConnection = rightConnections[index];
    if (rightConnection === undefined || !sameCandidateConnection(connection, rightConnection)) return false;
  }
  return true;
}

function allocateSectionIds(taken: ReadonlySet<string>): string[] {
  const pool: string[] = [];
  while (pool.length < SECTION_ID_POOL_SIZE) {
    const id = ulid();
    if (!taken.has(id) && !pool.includes(id)) pool.push(id);
  }
  return pool;
}

function collectCandidateRefs(
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
): KnowledgeSourceRef[] {
  const seen = new Set<string>();
  const refs: KnowledgeSourceRef[] = [];
  const add = (ref: KnowledgeSourceRef): void => {
    const key = knowledgeSourceRefKey(ref);
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };
  for (const card of cards) {
    for (const discussion of card.discussions) {
      for (const ref of discussion.sources) add(ref);
    }
  }
  for (const connection of connections) {
    for (const ref of connection.fromSources) add(ref);
    for (const ref of connection.toSources) add(ref);
  }
  return refs;
}

type CandidateInputCheck =
  | Readonly<{ status: 'ok'; currentRefs: readonly KnowledgeSourceRef[] }>
  | Readonly<{ status: 'blocked' }>;

/**
 * Pure candidate input rule. An unavailable or
 * unclassified ref blocks generation. A superseded ref
 * does not block and does not count as a current input.
 * Only current refs stay in the input list. Passage refs
 * classify only through the stored material policy.
 */
function candidateInputDecision(
  refs: readonly KnowledgeSourceRef[],
  classified: readonly KnowledgeClassifiedSourceRef[],
): CandidateInputCheck {
  const statusByKey = new Map(classified.map((entry) => [knowledgeSourceRefKey(entry.ref), entry.status]));
  const currentRefs: KnowledgeSourceRef[] = [];
  for (const ref of refs) {
    const status = statusByKey.get(knowledgeSourceRefKey(ref));
    if (status === undefined || status === 'unavailable') return { status: 'blocked' };
    if (status === 'current') currentRefs.push(ref);
  }
  return { status: 'ok', currentRefs };
}

async function classifyNoteInputs(
  db: SqlDriver,
  projectId: string,
  refs: readonly KnowledgeSourceRef[],
  signal: AbortSignal | undefined,
): Promise<readonly KnowledgeClassifiedSourceRef[]> {
  return [
    ...await classifyKnowledgeScopedMessageRefs(
      db, projectId,
      refs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> => ref.kind === 'message'),
      { signal },
    ),
    ...await classifyKnowledgePassageRefs(
      db, projectId,
      refs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'passage' }> => ref.kind === 'passage'),
      { signal },
    ),
  ];
}

async function checkCandidateInputs(
  db: SqlDriver,
  projectId: string,
  refs: readonly KnowledgeSourceRef[],
  signal: AbortSignal | undefined,
): Promise<CandidateInputCheck> {
  return candidateInputDecision(refs, await classifyNoteInputs(db, projectId, refs, signal));
}

async function invokeGenerateNotes(
  generateNotes: KnowledgeGenerateNotesFunction,
  ctx: KnowledgeEngineContext,
  input: KnowledgeGenerateNotesInput,
  signal: AbortSignal | undefined,
): Promise<ModelCallOutcome> {
  throwIfAborted(signal);
  try {
    const result = await generateNotes(ctx, input);
    throwIfAborted(signal);
    return { status: 'ok', result };
  } catch (error) {
    if (aborted(error instanceof Error ? error : undefined, signal)) {
      return {
        status: 'error',
        error: { code: 'cancelled', message: 'Knowledge notes refresh was cancelled.', retryable: true },
      };
    }
    if (error instanceof Error && error.message === 'Invalid knowledge notes.') {
      return {
        status: 'error',
        error: { code: 'invalid-output', message: 'Invalid knowledge notes.', retryable: true },
      };
    }
    if (error instanceof Error && error.message === 'Knowledge notes input exceeds token budget.') {
      return {
        status: 'error',
        error: { code: 'unavailable', message: 'Knowledge notes exceed the configured model input budget.', retryable: false },
      };
    }
    if (error instanceof Error && error.message === 'Knowledge notes source is unavailable.') {
      return {
        status: 'error',
        error: { code: 'source-unavailable', message: 'Knowledge notes source is unavailable.', retryable: false },
      };
    }
    return {
      status: 'error',
      error: { code: 'unavailable', message: 'Knowledge notes model is unavailable.', retryable: true },
    };
  }
}

type TrackedModelCall = Readonly<{
  outcome: ModelCallOutcome;
  openedRefs: readonly KnowledgeSourceRef[];
}>;

async function invokeTrackedGenerateNotes(
  generateNotes: KnowledgeGenerateNotesFunction,
  ctx: KnowledgeEngineContext,
  input: KnowledgeGenerateNotesInput,
  run: KnowledgeModelRun,
  signal: AbortSignal | undefined,
): Promise<TrackedModelCall> {
  run.calls = 0;
  run.textChars = 0;
  const opened = new Map<string, KnowledgeSourceRef>();
  const outcome = await invokeGenerateNotes(generateNotes, {
    ...ctx,
    reads: {
      ...ctx.reads,
      source: async (handle) => {
        const excerpt = await ctx.reads.source(handle);
        const ref = run.handleRef.get(handle);
        if (excerpt && ref) opened.set(knowledgeSourceRefKey(ref), ref);
        return excerpt;
      },
    },
  }, input, signal);
  return { outcome, openedRefs: [...opened.values()] };
}

function notesPlanBatches(
  cardIds: readonly string[],
  connections: readonly KnowledgeConnection[],
  callBudget: number,
): readonly Readonly<{ cardIds: readonly string[]; connectionIds: readonly string[] }>[] {
  const size = Math.max(1, Math.min(8, Math.floor(callBudget / 2)));
  if (cardIds.length + connections.length <= size) return [{ cardIds, connectionIds: connections.map(({ id }) => id) }];
  const assigned = new Set<string>();
  const batches: { cardIds: readonly string[]; connectionIds: readonly string[] }[] = [];
  for (let index = 0; index < cardIds.length; index += size) {
    const cards = cardIds.slice(index, index + size);
    const remaining = size - cards.length;
    const ids = new Set(cards);
    const related = connections.filter((connection) => ids.has(connection.fromId) && !assigned.has(connection.id));
    const connectionIds = related.slice(0, remaining).map(({ id }) => id);
    for (const id of connectionIds) assigned.add(id);
    batches.push({ cardIds: cards, connectionIds });
  }
  const remaining = connections.filter(({ id }) => !assigned.has(id)).map(({ id }) => id);
  for (let index = 0; index < remaining.length; index += size) {
    batches.push({ cardIds: [], connectionIds: remaining.slice(index, index + size) });
  }
  return batches;
}

async function graphWithCurrentEvidence(db: SqlDriver, projectId: string, signal?: AbortSignal) {
  const withheld = await getKnowledgeGraphEvidenceVisibility(db, projectId, signal);
  const cards = (await listKnowledgeCards(db, projectId)).filter((card) => !withheld.has(`card/${card.id}`));
  const connections = (await listActiveKnowledgeConnections(db, projectId)).filter(
    (connection) => !withheld.has(`connection/${connection.id}`)
      && !withheld.has(`card/${connection.fromId}`) && !withheld.has(`card/${connection.toId}`),
  );
  return { cards, connections };
}

export async function getKnowledgeNotes(
  db: SqlDriver,
  projectId: string,
  scope: KnowledgeScope,
  options?: Readonly<{ signal?: AbortSignal }>,
): Promise<KnowledgeNotesReadResult> {
  if (!db || typeof db.select !== 'function' || typeof db.transaction !== 'function') {
    throw new Error('Knowledge notes read requires a database.');
  }
  if (typeof projectId !== 'string' || projectId.length === 0) throw new Error('Project ID must not be empty.');
  if (!isValidScope(scope)) throw new Error('Knowledge note scope is invalid.');
  const signal = options?.signal;
  throwIfAborted(signal);
  const snapshot = await db.transaction(async (tx) => {
    throwIfAborted(signal);
    const { cards, connections } = await graphWithCurrentEvidence(tx, projectId, signal);
    const note = await getKnowledgeNote(tx, projectId, scope);
    throwIfAborted(signal);
    if (!note) {
      return {
        cards, connections, note: null,
        classified: [] as readonly KnowledgeClassifiedSourceRef[], evidence: null,
      };
    }
    const cardById = new Map(cards.map((card) => [card.id, card]));
    const connectionById = new Map(connections.map((connection) => [connection.id, connection]));
    const allRefs: KnowledgeSourceRef[] = [];
    const seen = new Set<string>();
    const addRef = (ref: KnowledgeSourceRef): void => {
      const key = knowledgeSourceRefKey(ref);
      if (seen.has(key)) return;
      seen.add(key);
      allRefs.push(ref);
    };
    for (const section of note.sections) {
      for (const ref of Object.values(section.citations)) addRef(ref);
      for (const cardId of Object.keys(section.cards)) {
        const card = cardById.get(cardId);
        if (!card) continue;
        for (const discussion of card.discussions) {
          for (const ref of discussion.sources) addRef(ref);
        }
      }
      for (const connectionId of Object.keys(section.connections)) {
        const connection = connectionById.get(connectionId);
        if (!connection) continue;
        for (const ref of connection.fromSources) addRef(ref);
        for (const ref of connection.toSources) addRef(ref);
      }
    }
    const evidence = await getKnowledgeNoteEvidence(tx, projectId, scope);
    throwIfAborted(signal);
    if (evidence) {
      for (const entry of Object.values(evidence.sections)) {
        for (const ref of entry.refs) addRef(ref);
      }
    }
    const classified = [
      ...await classifyKnowledgeScopedMessageRefs(
        tx, projectId,
        allRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> => ref.kind === 'message'),
        { signal },
      ),
      ...await classifyKnowledgePassageRefs(
        tx, projectId,
        allRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'passage' }> => ref.kind === 'passage'),
        { signal },
      ),
    ];
    throwIfAborted(signal);
    return { cards, connections, note, classified, evidence };
  });
  throwIfAborted(signal);
  if (!snapshot.note) return { status: 'missing', scope: copyScope(scope) };
  const note = snapshot.note;
  if (note.sections.length === 0) {
    return { status: 'stale', scope: copyScope(scope), staleSectionIds: [] };
  }
  const scoped = scopedGraph(snapshot.cards, snapshot.connections, scope);
  const cardRevisions = revisionMap(scoped.cards);
  const connectionRevisions = revisionMap(scoped.connections);
  const dependencyCardById = new Map(snapshot.cards.map((card) => [card.id, card]));
  const dependencyConnectionById = new Map(snapshot.connections.map((connection) => [connection.id, connection]));
  const statusByKey = new Map(
    snapshot.classified.map((entry) => [knowledgeSourceRefKey(entry.ref), entry.status]),
  );
  const accessibleSections: KnowledgeSection[] = [];
  const staleSectionIds: string[] = [];
  const coveredCards = new Set<string>();
  const coveredConnections = new Set<string>();
  for (const section of note.sections) {
    for (const cardId of Object.keys(section.cards)) coveredCards.add(cardId);
    for (const connectionId of Object.keys(section.connections)) coveredConnections.add(connectionId);
    const dependencyFresh = Object.entries(section.cards).every(([id, revision]) => cardRevisions[id] === revision)
      && Object.entries(section.connections).every(([id, revision]) => connectionRevisions[id] === revision);
    let citationLostAccess = false;
    let citationSuperseded = false;
    for (const ref of Object.values(section.citations)) {
      const status = statusByKey.get(knowledgeSourceRefKey(ref)) ?? 'unavailable';
      if (status === 'unavailable') citationLostAccess = true;
      if (status === 'superseded') citationSuperseded = true;
    }
    let dependencyLostAccess = false;
    let dependencySuperseded = false;
    let lineageLostAccess = false;
    let lineageSuperseded = false;
    const inspectDependencyRef = (ref: KnowledgeSourceRef): void => {
      const status = statusByKey.get(knowledgeSourceRefKey(ref)) ?? 'unavailable';
      if (status === 'unavailable') dependencyLostAccess = true;
      if (status === 'superseded') dependencySuperseded = true;
    };
    const lineageEntry = snapshot.evidence?.sections[section.id];
    if (lineageEntry) {
      for (const ref of lineageEntry.refs) {
        const status = statusByKey.get(knowledgeSourceRefKey(ref)) ?? 'unavailable';
        if (status === 'unavailable') lineageLostAccess = true;
        if (status === 'superseded') lineageSuperseded = true;
      }
    }
    for (const cardId of Object.keys(section.cards)) {
      const card = dependencyCardById.get(cardId);
      if (!card) { dependencyLostAccess = true; continue; }
      for (const discussion of card.discussions) {
        for (const ref of discussion.sources) inspectDependencyRef(ref);
      }
    }
    for (const connectionId of Object.keys(section.connections)) {
      const connection = dependencyConnectionById.get(connectionId);
      if (!connection) {
        dependencyLostAccess = true;
        continue;
      }
      for (const ref of connection.fromSources) inspectDependencyRef(ref);
      for (const ref of connection.toSources) inspectDependencyRef(ref);
    }
    if (citationLostAccess || dependencyLostAccess || lineageLostAccess) {
      staleSectionIds.push(section.id);
      continue;
    }
    if (!dependencyFresh || citationSuperseded || dependencySuperseded || lineageSuperseded) staleSectionIds.push(section.id);
    accessibleSections.push(section);
  }
  const coverageExact = sameStringSet([...coveredCards], Object.keys(cardRevisions))
    && sameStringSet([...coveredConnections], Object.keys(connectionRevisions));
  if (staleSectionIds.length === 0 && coverageExact && accessibleSections.length === note.sections.length) {
    return { status: 'fresh', scope: copyScope(scope), note };
  }
  if (accessibleSections.length === 0) {
    return { status: 'stale', scope: copyScope(scope), staleSectionIds };
  }
  return {
    status: 'stale',
    scope: copyScope(scope),
    note: { ...note, sections: accessibleSections },
    staleSectionIds,
  };
}

export async function refreshKnowledgeNotes(input: KnowledgeNotesRefreshInput): Promise<KnowledgeNotesRefreshResult> {
  validateRefreshInput(input);
  const { db, projectId, scope, complete, budgets, signal } = input;
  const generateNotes = resolveGenerateNotes(input.engine);
  try {
    throwIfAborted(signal);
    const snapshot: Snapshot = await db.transaction(async (tx) => {
      throwIfAborted(signal);
      const graph = await getKnowledgeGraphState(tx, projectId);
      const { cards, connections } = await graphWithCurrentEvidence(tx, projectId, signal);
      const note = await getKnowledgeNote(tx, projectId, scope);
      throwIfAborted(signal);
      return { graphRevision: graph.revision, cards, connections, note };
    });
    throwIfAborted(signal);
    const previous = snapshot.note;
    const materialPolicies = await loadKnowledgeMaterialPolicies(db, projectId, { signal });
    const previousEvidence = previous === null ? null : await getKnowledgeNoteEvidence(db, projectId, scope);
    throwIfAborted(signal);
    const scoped = scopedGraph(snapshot.cards, snapshot.connections, scope);
    if (scope.kind === 'card' && scoped.cards.length === 0) {
      return errorResult('source-unavailable', 'Knowledge card is unavailable.', false);
    }
    if (scoped.cards.length === 0 && scoped.connections.length === 0) {
      return errorResult('source-unavailable', 'Knowledge note source is unavailable.', false);
    }
    const cardRevisions = revisionMap(scoped.cards);
    const connectionRevisions = revisionMap(scoped.connections);
    const cardIds = scoped.cards.map((card) => card.id);
    const connectionIds = scoped.connections.map((connection) => connection.id);
    const candidateCheck = await checkCandidateInputs(
      db,
      projectId,
      collectCandidateRefs(scoped.cards, scoped.connections),
      signal,
    );
    throwIfAborted(signal);
    if (candidateCheck.status === 'blocked') {
      return errorResult('source-unavailable', 'Knowledge map reconciliation is required before notes refresh.', false);
    }
    const inputRefs: KnowledgeSourceRef[] = [...candidateCheck.currentRefs];

    const run: KnowledgeModelRun = createKnowledgeModelRun();
    const reads = buildKnowledgeModelReads({
      db,
      projectId,
      signal,
      budgets,
      snapshot: { cards: scoped.cards, connections: scoped.connections },
      run,
    });
    const ctx: KnowledgeEngineContext = {
      reads,
      complete,
      budgets,
      ...(signal ? { signal } : {}),
    };
    const newSectionIds = allocateSectionIds(new Set(previous?.sections.map((section) => section.id) ?? []));
    const generatedAt = input.now ?? new Date().toISOString();
    const partitionMaterial = materialPolicies.length > 0 && scoped.cards.length + scoped.connections.length > 1;
    const useComplete = previous === null && !partitionMaterial
      && scoped.cards.length + scoped.connections.length <= COMPLETE_MAX_CANDIDATES;

    const previousInputs = (previous?.sections ?? []).map((section) => ({
      id: section.id,
      refs: [...Object.values(section.citations), ...previousEvidence?.sections[section.id]?.refs ?? []],
    }));
    const previousClassifications = await classifyNoteInputs(
      db, projectId, dedupeKnowledgeSourceRefs(previousInputs.flatMap(({ refs }) => refs)), signal,
    );
    const currentPreviousRefs = new Set(previousClassifications.filter(({ status }) => status === 'current')
      .map(({ ref }) => knowledgeSourceRefKey(ref)));
    const refreshSectionIds = previousInputs
      .filter(({ refs }) => refs.some((ref) => !currentPreviousRefs.has(knowledgeSourceRefKey(ref))))
      .map(({ id }) => id);
    const projectContext = await getProjectContext(db, projectId);
    const objective = projectContext?.contextEnabled ? projectContext.instructions.trim().slice(0, 1000) : '';
    const document = objective ? { objective } : {};
    const openedRefsByKey = new Map<string, readonly KnowledgeSourceRef[]>();
    let items: readonly KnowledgeNotesPlanItem[];
    let drafts: readonly KnowledgeNotesSectionDraft[];
    if (useComplete) {
      const { outcome, openedRefs } = await invokeTrackedGenerateNotes(generateNotes, ctx, {
        mode: 'complete',
        scope: copyScope(scope),
        cardIds,
        connectionIds,
        document,
      }, run, signal);
      if (outcome.status === 'error') return outcome;
      if (outcome.result.mode !== 'complete') {
        return errorResult('invalid-output', 'Knowledge notes mode does not match the request.', true);
      }
      drafts = outcome.result.sections;
      items = drafts.map((draft) => ({
        key: draft.key,
        title: draft.title,
        cardIds: [...draft.cardIds],
        connectionIds: [...draft.connectionIds],
      }));
      for (const draft of drafts) openedRefsByKey.set(draft.key, openedRefs);
    } else {
      const batches = notesPlanBatches(cardIds, scoped.connections, budgets.maxReadCalls);
      if (batches.length > SECTION_ID_POOL_SIZE) {
        return errorResult('invalid-output', 'Knowledge notes require more planning batches than the publication can hold.', false);
      }
      const gathered: KnowledgeNotesPlanItem[] = [];
      for (const [index, batch] of batches.entries()) {
        const { outcome } = await invokeTrackedGenerateNotes(generateNotes, ctx, {
          mode: 'plan',
          scope: copyScope(scope),
          ...batch,
          document: { ...document, outline: gathered.map(({ key, title }) => ({ key, title: partitionMaterial ? '' : title })) },
        }, run, signal);
        if (outcome.status === 'error') return outcome;
        if (outcome.result.mode !== 'plan') {
          return errorResult('invalid-output', 'Knowledge notes mode does not match the request.', true);
        }
        for (const [itemIndex, item] of outcome.result.items.entries()) {
          gathered.push(batches.length === 1 ? item : { ...item, key: `part-${index + 1}-${itemIndex + 1}-${item.key.slice(0, 44)}` });
        }
      }
      items = gathered;
      const plan = planKnowledgeNotePublication({
        scope,
        cards: cardRevisions,
        connections: connectionRevisions,
        previous,
        refreshSectionIds,
        items,
        newSectionIds,
      });
      if (plan.status !== 'ok') return { status: 'error', error: plan.error };
      const collectedDrafts: KnowledgeNotesSectionDraft[] = [];
      const written: { key: string; text: string }[] = [];
      for (const entry of plan.entries) {
        if (entry.disposition === 'retained') {
          if (!partitionMaterial && entry.section) written.push({ key: entry.key, text: entry.section.markdown.slice(0, 320) });
          continue;
        }
        const item = items.find((candidate) => candidate.key === entry.key);
        if (!item) return errorResult('invalid-output', 'Invalid knowledge note plan.', true);
        const tracked = await invokeTrackedGenerateNotes(generateNotes, ctx, {
          mode: 'section',
          scope: copyScope(scope),
          cardIds: item.cardIds,
          connectionIds: item.connectionIds,
          item,
          document: {
            ...document,
            outline: items.map(({ key, title }) => ({ key, title: partitionMaterial && key !== item.key ? '' : title })),
            written: written.slice(-2),
          },
        }, run, signal);
        if (tracked.outcome.status === 'error') return tracked.outcome;
        if (tracked.outcome.result.mode !== 'section') {
          return errorResult('invalid-output', 'Knowledge notes mode does not match the request.', true);
        }
        openedRefsByKey.set(entry.key, tracked.openedRefs);
        collectedDrafts.push(tracked.outcome.result.section);
        if (!partitionMaterial) written.push({ key: entry.key, text: tracked.outcome.result.section.markdown.slice(0, 320) });
      }
      drafts = collectedDrafts;
    }

    const published = publishKnowledgeNote({
      scope,
      cards: cardRevisions,
      connections: connectionRevisions,
      previous,
      refreshSectionIds,
      items,
      drafts,
      newSectionIds,
      generatedAt,
      resolveSource: (selection) => resolveKnowledgeModelSelection(run, selection),
    });
    if (published.status !== 'ok') return { status: 'error', error: published.error };
    const publishedNote = published.note;
    const cardById = new Map(scoped.cards.map((card) => [card.id, card]));
    const connectionById = new Map(scoped.connections.map((connection) => [connection.id, connection]));
    const dependencyRefsOf = (section: KnowledgeSection): KnowledgeSourceRef[] => {
      const refs: KnowledgeSourceRef[] = [];
      for (const cardId of Object.keys(section.cards)) {
        const card = cardById.get(cardId);
        if (card) for (const discussion of card.discussions) refs.push(...discussion.sources);
      }
      for (const connectionId of Object.keys(section.connections)) {
        const connection = connectionById.get(connectionId);
        if (connection) refs.push(...connection.fromSources, ...connection.toSources);
      }
      return refs;
    };
    const graphEvidence = await listKnowledgeGraphEvidence(db, projectId);
    const graphEvidenceRefs = (section: KnowledgeSection) => [
      ...Object.keys(section.cards).flatMap((id) => graphEvidence.get(`card/${id}`)?.refs ?? []),
      ...Object.keys(section.connections).flatMap((id) => graphEvidence.get(`connection/${id}`)?.refs ?? []),
    ];
    const snapshotRevisions = knowledgePolicyRevisions(materialPolicies);
    const keyBySectionId = new Map(published.entries.map((entry) => [entry.sectionId, entry.key]));
    const retainedIds = new Set(published.entries.filter((entry) => entry.disposition === 'retained').map((entry) => entry.sectionId));
    const sectionsEvidence: Record<string, { refs: KnowledgeSourceRef[]; policyRevisions: Record<string, number> }> = {};
    for (const section of publishedNote.sections) {
      const carried = previousEvidence?.sections[section.id];
      if (carried && retainedIds.has(section.id)) {
        sectionsEvidence[section.id] = { refs: [...carried.refs], policyRevisions: { ...carried.policyRevisions } };
        continue;
      }
      const key = keyBySectionId.get(section.id);
      sectionsEvidence[section.id] = {
        refs: dedupeKnowledgeSourceRefs([
          ...(key ? (openedRefsByKey.get(key) ?? []) : []),
          ...Object.values(section.citations),
          ...dependencyRefsOf(section),
          ...graphEvidenceRefs(section),
        ]),
        policyRevisions: { ...snapshotRevisions },
      };
    }
    throwIfAborted(signal);

    const outcome = await db.transaction(async (tx) => {
      throwIfAborted(signal);
      if (!(await getProject(tx, projectId))) return { status: 'conflict' as const };
      const graph = await getKnowledgeGraphState(tx, projectId);
      if (graph.revision !== snapshot.graphRevision) return { status: 'conflict' as const };
      const { cards: currentCards, connections: currentConnections } = await graphWithCurrentEvidence(tx, projectId, signal);
      const currentNote = await getKnowledgeNote(tx, projectId, scope);
      if ((currentNote?.revision ?? null) !== (previous?.revision ?? null)) return { status: 'conflict' as const };
      const currentScoped = scopedGraph(currentCards, currentConnections, scope);
      if (!sameScopedGraph(scoped, currentScoped)) return { status: 'conflict' as const };
      const finalRefs = dedupeKnowledgeSourceRefs([
        ...inputRefs,
        ...run.usedRefs.values(),
        ...publishedNote.sections.flatMap((section) => Object.values(section.citations)),
        ...Object.values(sectionsEvidence).flatMap((entry) => entry.refs),
      ]);
      const sourcesCurrent = await checkKnowledgeScopedSourcesCurrent(
        tx, projectId, finalRefs, materialPolicies, { signal },
      );
      if (!sourcesCurrent) return { status: 'conflict' as const };
      await writeKnowledgeNote(tx, projectId, publishedNote);
      await writeKnowledgeNoteEvidence(tx, projectId, scope, { sections: sectionsEvidence });
      return { status: 'committed' as const, note: publishedNote };
    });
    if (outcome.status === 'conflict') {
      return errorResult('conflict', 'Knowledge note changed during refresh.', true);
    }
    return { status: 'refreshed', scope: copyScope(scope), note: outcome.note };
  } catch (error) {
    if (aborted(error instanceof Error ? error : undefined, signal)) {
      return errorResult('cancelled', 'Knowledge notes refresh was cancelled.', true);
    }
    throw error;
  }
}
