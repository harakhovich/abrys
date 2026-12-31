import { z } from 'zod';
import type { SqlDriver } from '../db/sqlDriver';
import {
  buildKnowledgeModelReads,
  createKnowledgeModelRun,
  resolveKnowledgeModelSource,
  type KnowledgeModelRun,
} from './modelReads';
import {
  classifyKnowledgeScopedMessageRefs,
  checkKnowledgeScopedSourcesCurrent,
  classifyKnowledgePassageRefs,
  dedupeKnowledgeSourceRefs,
  getKnowledgeGraphEvidenceVisibility,
  knowledgePolicyRevisions,
  loadKnowledgeMaterialPolicies,
} from './scopedSources';
import { knowledgeSourceRefKey } from './sourceState';
import {
  getKnowledgeCard,
  getKnowledgeSummaryEvidence,
  listKnowledgeGraphEvidence,
  writeKnowledgeCard,
  writeKnowledgeSummaryEvidence,
} from './storage';
import type {
  KnowledgeCard,
  KnowledgeDiscussion,
  KnowledgeDiscussionDraft,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeError,
  KnowledgeModelCompletion,
  KnowledgeSourceRef,
  KnowledgeSourceSelection,
  KnowledgeSummary,
  KnowledgeSummaryDraft,
} from './types';

/**
 * Card summary reads and refresh for Knowledge V1.
 *
 * The getter is read only. It returns fresh only when the
 * saved summary names the current card revision and every
 * discussion and summary source stays current. Superseded
 * evidence keeps the saved text and returns stale. Lost
 * access, or a source with no classification, returns stale
 * with no text. A saved summary with no sources returns
 * stale with no text.
 *
 * Refresh reads one scoped snapshot for the one card. It
 * builds discussion drafts from current sources, and calls
 * the model outside every SQLite transaction. Passage
 * sources resolve only through the stored material
 * policy. It verifies the draft against handles in
 * fully supported drafts only. It writes only the one
 * card and its evidence lineage in one final
 * transaction. The final transaction re-reads the card,
 * rechecks every snapshot material policy, and rechecks
 * every resolved draft source, opened source, and
 * verified source. A narrowed or replaced policy
 * rejects the in-flight result. The lineage records
 * every source sent to the model, including material
 * passages the draft did not cite. A conflict or abort
 * leaves the saved summary untouched. A summary write
 * preserves the card revision and all other card fields.
 * A getter withholds text when any lineage source loses
 * access, even when the summary cites no such source.
 */

export type KnowledgeGenerateSummaryFunction = KnowledgeEngine['generateSummary'];

export type KnowledgeSummaryStatus = 'missing' | 'stale' | 'fresh';

export type KnowledgeSummaryReadResult =
  | Readonly<{ status: 'missing'; cardId: string; cardRevision?: number }>
  | Readonly<{
      status: 'stale';
      cardId: string;
      cardRevision: number;
      generatedFromRevision: number;
      summary?: KnowledgeSummary;
    }>
  | Readonly<{
      status: 'fresh';
      cardId: string;
      cardRevision: number;
      generatedFromRevision: number;
      summary: KnowledgeSummary;
    }>;

export type KnowledgeSummaryRefreshInput = Readonly<{
  db: SqlDriver;
  engine: KnowledgeEngine | KnowledgeGenerateSummaryFunction;
  complete: KnowledgeModelCompletion;
  budgets: KnowledgeEngineBudgets;
  projectId: string;
  cardId: string;
  signal?: AbortSignal;
}>;

export type KnowledgeSummaryRefreshResult =
  | Readonly<{ status: 'refreshed'; cardId: string; cardRevision: number; summary: KnowledgeSummary }>
  | Readonly<{ status: 'error'; error: KnowledgeError }>;

const MAX_MARKDOWN_CHARS = 4000;
const MAX_OPEN_QUESTIONS = 8;
const MAX_OPEN_QUESTION_CHARS = 160;
const MAX_SOURCES = 16;
const MAX_HANDLE_CHARS = 160;
const MAX_QUOTE_CHARS = 4000;

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function isAbortError(error: Error): boolean {
  return error.name === 'AbortError';
}

function aborted(error: Error | undefined, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true || (error !== undefined && isAbortError(error));
}

function errorResult(code: KnowledgeError['code'], message: string, retryable: boolean): KnowledgeSummaryRefreshResult {
  return { status: 'error', error: { code, message, retryable } };
}

function resolveGenerateSummary(
  engine: KnowledgeEngine | KnowledgeGenerateSummaryFunction,
): KnowledgeGenerateSummaryFunction {
  if (typeof engine === 'function') return engine;
  if (engine && typeof engine.generateSummary === 'function') return engine.generateSummary;
  throw new Error('Knowledge engine generateSummary is required.');
}

function validateRefreshInput(input: KnowledgeSummaryRefreshInput): void {
  if (!input || typeof input !== 'object') throw new Error('Knowledge summary refresh input is required.');
  if (!input.db || typeof input.db.select !== 'function' || typeof input.db.transaction !== 'function') {
    throw new Error('Knowledge summary refresh requires a database.');
  }
  if (typeof input.projectId !== 'string' || input.projectId.length === 0) {
    throw new Error('Project ID must not be empty.');
  }
  if (typeof input.cardId !== 'string' || input.cardId.length === 0) {
    throw new Error('Card ID must not be empty.');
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
  resolveGenerateSummary(input.engine);
}

export async function getKnowledgeSummary(
  db: SqlDriver,
  projectId: string,
  cardId: string,
  options?: Readonly<{ signal?: AbortSignal }>,
): Promise<KnowledgeSummaryReadResult> {
  if (!db || typeof db.select !== 'function') throw new Error('Knowledge summary read requires a database.');
  if (typeof projectId !== 'string' || projectId.length === 0) throw new Error('Project ID must not be empty.');
  if (typeof cardId !== 'string' || cardId.length === 0) throw new Error('Card ID must not be empty.');
  const signal = options?.signal;
  throwIfAborted(signal);
  const card = await getKnowledgeCard(db, projectId, cardId);
  throwIfAborted(signal);
  if (!card || (await getKnowledgeGraphEvidenceVisibility(db, projectId, signal)).has(`card/${cardId}`)) return { status: 'missing', cardId };
  if (!card.summary) return { status: 'missing', cardId, cardRevision: card.revision };
  const summary = card.summary;
  if (summary.sources.length === 0) {
    return {
      status: 'stale',
      cardId,
      cardRevision: card.revision,
      generatedFromRevision: summary.generatedFromRevision,
    };
  }
  const allRefs: KnowledgeSourceRef[] = dedupeKnowledgeSourceRefs([
    ...card.discussions.flatMap((discussion) => discussion.sources),
    ...summary.sources,
  ]);
  const classified = [
    ...await classifyKnowledgeScopedMessageRefs(
      db, projectId,
      allRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> => ref.kind === 'message'),
      { signal },
    ),
    ...await classifyKnowledgePassageRefs(
      db, projectId,
      allRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'passage' }> => ref.kind === 'passage'),
      { signal },
    ),
  ];
  throwIfAborted(signal);
  const byKey = new Map(classified.map((entry) => [knowledgeSourceRefKey(entry.ref), entry.status]));
  const evidence = await getKnowledgeSummaryEvidence(db, projectId, cardId);
  throwIfAborted(signal);
  if (evidence) {
    const extraRefs = dedupeKnowledgeSourceRefs(evidence.refs)
      .filter((ref) => !byKey.has(knowledgeSourceRefKey(ref)));
    if (extraRefs.length > 0) {
      const extraClassified = [
        ...await classifyKnowledgeScopedMessageRefs(
          db, projectId,
          extraRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> => ref.kind === 'message'),
          { signal },
        ),
        ...await classifyKnowledgePassageRefs(
          db, projectId,
          extraRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'passage' }> => ref.kind === 'passage'),
          { signal },
        ),
      ];
      throwIfAborted(signal);
      for (const entry of extraClassified) byKey.set(knowledgeSourceRefKey(entry.ref), entry.status);
    }
    allRefs.push(...dedupeKnowledgeSourceRefs(evidence.refs).filter((ref) => !classified.some(
      (entry) => knowledgeSourceRefKey(entry.ref) === knowledgeSourceRefKey(ref),
    )));
  }
  const statusOf = (ref: KnowledgeSourceRef): string | undefined => byKey.get(knowledgeSourceRefKey(ref));
  const lostAccess = allRefs.some((ref) => statusOf(ref) === undefined || statusOf(ref) === 'unavailable');
  const superseded = allRefs.some((ref) => statusOf(ref) === 'superseded');
  const revisionMatches = summary.generatedFromRevision === card.revision;
  if (!lostAccess && !superseded && revisionMatches) {
    return {
      status: 'fresh',
      cardId,
      cardRevision: card.revision,
      generatedFromRevision: summary.generatedFromRevision,
      summary,
    };
  }
  const stale: Extract<KnowledgeSummaryReadResult, { status: 'stale' }> = {
    status: 'stale',
    cardId,
    cardRevision: card.revision,
    generatedFromRevision: summary.generatedFromRevision,
    ...(lostAccess ? {} : { summary }),
  };
  return stale;
}

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameRef(left: KnowledgeSourceRef, right: KnowledgeSourceRef): boolean {
  return knowledgeSourceRefKey(left) === knowledgeSourceRefKey(right);
}

function sameDiscussion(left: KnowledgeDiscussion, right: KnowledgeDiscussion): boolean {
  if (left.summary !== right.summary || left.sources.length !== right.sources.length) return false;
  for (const [index, ref] of left.sources.entries()) {
    const rightRef = right.sources[index];
    if (rightRef === undefined || !sameRef(ref, rightRef)) return false;
  }
  return true;
}

function sameSummary(left: KnowledgeSummary | undefined, right: KnowledgeSummary | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (left.markdown !== right.markdown
    || left.generatedFromRevision !== right.generatedFromRevision
    || !sameStringArray(left.openQuestions, right.openQuestions)
    || left.sources.length !== right.sources.length) return false;
  for (const [index, ref] of left.sources.entries()) {
    const rightRef = right.sources[index];
    if (rightRef === undefined || !sameRef(ref, rightRef)) return false;
  }
  return true;
}

function sameCardPublication(left: KnowledgeCard, right: KnowledgeCard): boolean {
  if (left.id !== right.id
    || left.parentId !== right.parentId
    || left.title !== right.title
    || left.description !== right.description
    || left.revision !== right.revision
    || !sameStringArray(left.aliases, right.aliases)
    || left.discussions.length !== right.discussions.length) return false;
  for (const [index, discussion] of left.discussions.entries()) {
    const rightDiscussion = right.discussions[index];
    if (rightDiscussion === undefined || !sameDiscussion(discussion, rightDiscussion)) return false;
  }
  return sameSummary(left.summary, right.summary);
}

function nonBlank(maxLength: number) {
  return z.string().max(maxLength).refine((value) => value.trim().length > 0);
}

const summaryDraftSchema = z
  .object({
    markdown: nonBlank(MAX_MARKDOWN_CHARS),
    openQuestions: z.array(nonBlank(MAX_OPEN_QUESTION_CHARS)).max(MAX_OPEN_QUESTIONS),
    sources: z
      .array(
        z
          .object({
            handle: nonBlank(MAX_HANDLE_CHARS),
            quote: nonBlank(MAX_QUOTE_CHARS).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_SOURCES),
  })
  .strict();

type VerifiedDraft = Readonly<{
  markdown: string;
  openQuestions: readonly string[];
  sources: readonly KnowledgeSourceRef[];
}>;

function verifyDraft(draft: KnowledgeSummaryDraft, run: KnowledgeModelRun, presentedHandles: ReadonlySet<string>): VerifiedDraft | null {
  const parsed = summaryDraftSchema.safeParse(draft);
  if (!parsed.success) return null;
  const seenHandles = new Set<string>();
  const sources: KnowledgeSourceRef[] = [];
  const seenRefKeys = new Set<string>();
  for (const item of parsed.data.sources) {
    if (!presentedHandles.has(item.handle)) return null;
    if (seenHandles.has(item.handle)) return null;
    seenHandles.add(item.handle);
    const selection: KnowledgeSourceSelection = item.quote === undefined
      ? { handle: item.handle }
      : { handle: item.handle, quote: item.quote };
    const ref = run.catalog.resolve(selection);
    if (!ref) return null;
    const key = knowledgeSourceRefKey(ref);
    if (!seenRefKeys.has(key)) {
      seenRefKeys.add(key);
      sources.push(ref);
    }
  }
  if (sources.length === 0) return null;
  return { markdown: parsed.data.markdown, openQuestions: [...parsed.data.openQuestions], sources };
}

export async function refreshKnowledgeSummary(input: KnowledgeSummaryRefreshInput): Promise<KnowledgeSummaryRefreshResult> {
  validateRefreshInput(input);
  const { db, projectId, cardId, complete, budgets, signal } = input;
  const generateSummary = resolveGenerateSummary(input.engine);
  try {
    throwIfAborted(signal);
    const snapshot = await db.transaction(async (tx) => getKnowledgeCard(tx, projectId, cardId));
    throwIfAborted(signal);
    if (!snapshot) {
      return errorResult('source-unavailable', 'Knowledge card is unavailable.', false);
    }
    const initialCard = snapshot;
    const graphRefs = (await listKnowledgeGraphEvidence(db, projectId)).get(`card/${cardId}`)?.refs ?? [];
    if ((await getKnowledgeGraphEvidenceVisibility(db, projectId, signal)).has(`card/${cardId}`)) {
      return errorResult('source-unavailable', 'Knowledge card is unavailable.', false);
    }
    const materialPolicies = await loadKnowledgeMaterialPolicies(db, projectId, { signal });
    throwIfAborted(signal);

    const run = createKnowledgeModelRun();
    const reads = buildKnowledgeModelReads({
      db,
      projectId,
      signal,
      budgets,
      snapshot: { cards: [initialCard], connections: [] },
      run,
    });
    const drafts: KnowledgeDiscussionDraft[] = [];
    const resolvedRefs: KnowledgeSourceRef[] = [];
    const resolvedKeys = new Set<string>();
    for (const discussion of initialCard.discussions) {
      if (discussion.sources.length === 0) continue;
      const handles: string[] = [];
      let completeDiscussion = true;
      for (const ref of discussion.sources) {
        const handle = await resolveKnowledgeModelSource(db, projectId, signal, run, ref);
        if (!handle) {
          completeDiscussion = false;
          continue;
        }
        handles.push(handle);
        const key = knowledgeSourceRefKey(ref);
        if (!resolvedKeys.has(key)) {
          resolvedKeys.add(key);
          resolvedRefs.push(ref);
        }
      }
      if (!completeDiscussion) continue;
      drafts.push({
        summary: discussion.summary,
        sources: handles.map((handle) => ({ handle })),
      });
    }
    if (drafts.length === 0 || resolvedRefs.length === 0) {
      return errorResult('source-unavailable', 'Knowledge summary source is unavailable.', false);
    }
    const presentedHandles = new Set(
      drafts.flatMap((draftItem) => draftItem.sources.map((source) => source.handle)),
    );

    const engineContext: KnowledgeEngineContext = {
      reads,
      complete,
      budgets,
      ...(signal ? { signal } : {}),
    };
    let draft: KnowledgeSummaryDraft;
    try {
      draft = await generateSummary(engineContext, {
        cardId: initialCard.id,
        title: initialCard.title,
        discussions: drafts,
      });
    } catch (error) {
      if (aborted(error instanceof Error ? error : undefined, signal)) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return errorResult('unavailable', 'Knowledge summary model is unavailable.', true);
    }
    throwIfAborted(signal);
    const verified = verifyDraft(draft, run, presentedHandles);
    if (!verified) {
      return errorResult('invalid-output', 'Invalid knowledge summary.', true);
    }
    const summary: KnowledgeSummary = {
      markdown: verified.markdown,
      openQuestions: verified.openQuestions,
      generatedFromRevision: initialCard.revision,
      sources: verified.sources,
    };

    const outcome = await db.transaction(async (tx) => {
      throwIfAborted(signal);
      const current = await getKnowledgeCard(tx, projectId, cardId);
      if (!current || !sameCardPublication(initialCard, current)) {
        return { status: 'conflict' as const };
      }
      const finalRefs = dedupeKnowledgeSourceRefs([
        ...resolvedRefs,
        ...graphRefs,
        ...verified.sources,
        ...run.usedRefs.values(),
      ]);
      const currentSources = await checkKnowledgeScopedSourcesCurrent(
        tx, projectId, finalRefs, materialPolicies, { signal },
      );
      if (!currentSources) {
        return { status: 'conflict' as const };
      }
      await writeKnowledgeCard(tx, projectId, { ...current, summary });
      await writeKnowledgeSummaryEvidence(tx, projectId, cardId, {
        refs: finalRefs,
        policyRevisions: knowledgePolicyRevisions(materialPolicies),
      });
      return { status: 'committed' as const, summary };
    });
    if (outcome.status === 'conflict') {
      return errorResult('conflict', 'Knowledge card changed during summary refresh.', true);
    }
    return { status: 'refreshed', cardId, cardRevision: initialCard.revision, summary: outcome.summary };
  } catch (error) {
    if (aborted(error instanceof Error ? error : undefined, signal)) {
      return errorResult('cancelled', 'Knowledge summary refresh was cancelled.', true);
    }
    throw error;
  }
}
