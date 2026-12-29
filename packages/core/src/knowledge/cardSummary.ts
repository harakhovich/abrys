import type { SqlDriver } from '../db/sqlDriver';
import {
  checkKnowledgeModelSourcesCurrent,
  buildKnowledgeModelReads,
  createKnowledgeModelRun,
  resolveKnowledgeModelSource,
  type KnowledgeModelRun,
} from './modelReads';
import { classifyKnowledgeMessageRefs, knowledgeSourceRefKey } from './sourceState';
import {
  getKnowledgeCard,
  writeKnowledgeCard,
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
 * the model outside every SQLite transaction. It verifies
 * the draft against handles in fully supported drafts only.
 * It writes only the one card in one final transaction.
 * The final transaction re-reads the card and rechecks
 * every resolved draft source and every verified source.
 * A conflict or abort leaves the saved summary untouched.
 * A summary write preserves the card revision and all other
 * card fields.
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

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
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
  if (!card) return { status: 'missing', cardId };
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
  const allRefs: KnowledgeSourceRef[] = [
    ...card.discussions.flatMap((discussion) => discussion.sources),
    ...summary.sources,
  ];
  const messageRefs = allRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> => ref.kind === 'message');
  const classified = await classifyKnowledgeMessageRefs(db, projectId, messageRefs, { signal });
  throwIfAborted(signal);
  const byKey = new Map(classified.map((entry) => [knowledgeSourceRefKey(entry.ref), entry.status]));
  const statusOf = (ref: KnowledgeSourceRef): string | undefined => (
    ref.kind === 'message' ? byKey.get(knowledgeSourceRefKey(ref)) : undefined
  );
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
  return left.summary === right.summary
    && left.sources.length === right.sources.length
    && left.sources.every((ref, index) => sameRef(ref, right.sources[index]!));
}

function sameSummary(left: KnowledgeSummary | undefined, right: KnowledgeSummary | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.markdown === right.markdown
    && left.generatedFromRevision === right.generatedFromRevision
    && sameStringArray(left.openQuestions, right.openQuestions)
    && left.sources.length === right.sources.length
    && left.sources.every((ref, index) => sameRef(ref, right.sources[index]!));
}

function sameCardPublication(left: KnowledgeCard, right: KnowledgeCard): boolean {
  return left.id === right.id
    && left.parentId === right.parentId
    && left.title === right.title
    && left.description === right.description
    && left.revision === right.revision
    && sameStringArray(left.aliases, right.aliases)
    && left.discussions.length === right.discussions.length
    && left.discussions.every((discussion, index) => sameDiscussion(discussion, right.discussions[index]!))
    && sameSummary(left.summary, right.summary);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

type VerifiedDraft = Readonly<{
  markdown: string;
  openQuestions: readonly string[];
  sources: readonly KnowledgeSourceRef[];
}>;

function verifyDraft(draft: unknown, run: KnowledgeModelRun, presentedHandles: ReadonlySet<string>): VerifiedDraft | null {
  if (!isRecord(draft)) return null;
  const keys = Object.keys(draft);
  if (keys.length !== 3 || !keys.every((key) => key === 'markdown' || key === 'openQuestions' || key === 'sources')) {
    return null;
  }
  if (!isNonBlankString(draft.markdown, MAX_MARKDOWN_CHARS)) return null;
  if (
    !Array.isArray(draft.openQuestions)
    || draft.openQuestions.length > MAX_OPEN_QUESTIONS
    || !draft.openQuestions.every((item) => isNonBlankString(item, MAX_OPEN_QUESTION_CHARS))
  ) {
    return null;
  }
  if (!Array.isArray(draft.sources) || draft.sources.length < 1 || draft.sources.length > MAX_SOURCES) {
    return null;
  }
  const seenHandles = new Set<string>();
  const sources: KnowledgeSourceRef[] = [];
  const seenRefKeys = new Set<string>();
  for (const item of draft.sources) {
    if (!isRecord(item)) return null;
    if (!Object.keys(item).every((key) => key === 'handle' || key === 'quote')) return null;
    if (!isNonBlankString(item.handle, MAX_HANDLE_CHARS)) return null;
    if (!presentedHandles.has(item.handle)) return null;
    if (seenHandles.has(item.handle)) return null;
    seenHandles.add(item.handle);
    if (item.quote !== undefined && !isNonBlankString(item.quote, MAX_QUOTE_CHARS)) return null;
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
  return { markdown: draft.markdown, openQuestions: [...draft.openQuestions], sources };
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
    let draft: unknown;
    try {
      draft = await generateSummary(engineContext, {
        cardId: initialCard.id,
        title: initialCard.title,
        discussions: drafts,
      });
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) {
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
      const finalRefs: KnowledgeSourceRef[] = [];
      const finalKeys = new Set<string>();
      for (const ref of [...resolvedRefs, ...verified.sources]) {
        const key = knowledgeSourceRefKey(ref);
        if (!finalKeys.has(key)) {
          finalKeys.add(key);
          finalRefs.push(ref);
        }
      }
      const currentSources = await checkKnowledgeModelSourcesCurrent(tx, projectId, finalRefs, signal);
      if (!currentSources) {
        return { status: 'conflict' as const };
      }
      await writeKnowledgeCard(tx, projectId, { ...current, summary });
      return { status: 'committed' as const, summary };
    });
    if (outcome.status === 'conflict') {
      return errorResult('conflict', 'Knowledge card changed during summary refresh.', true);
    }
    return { status: 'refreshed', cardId, cardRevision: initialCard.revision, summary: outcome.summary };
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      return errorResult('cancelled', 'Knowledge summary refresh was cancelled.', true);
    }
    throw error;
  }
}
