import { z } from 'zod';
import type { SqlDriver } from '../db/sqlDriver';
import {
  knowledgePageFingerprint,
  readScopedPage,
  type KnowledgeMaterialReadPolicy,
} from './materialSources';
import {
  getKnowledgeMaterialScopeState,
  writeKnowledgeMaterialScopeState,
} from './storage';
import type {
  KnowledgeMaterialSavedSelection,
  KnowledgeMaterialScopeState,
  KnowledgeSpan,
} from './types';

/**
 * Material read scope for Knowledge V1, task T19a.
 *
 * One knowledge_state row per material in one project
 * stores one page limit and the saved selections. The
 * row revision is the policy revision. It changes when
 * the page limit changes or when the effective saved
 * selections change. A save that adds only selections
 * that are already stored does not change it.
 *
 * A build reads only pages named by a candidate and
 * within the limit. It checks the material project,
 * the current page fingerprint, and the exact span
 * and text before it builds a policy. A stored build
 * keeps saved selections above a narrowed limit in
 * storage and reads them only after a later permitted
 * expansion. It writes only the material scope row.
 * It never writes materials, reader state, threads,
 * chats, or citations. Cancellation stays in the
 * caller wiring through an optional abort signal.
 */

export type KnowledgeMaterialScopeOptions = Readonly<{
  signal?: AbortSignal;
}>;

/** One explicit selection. Offsets use UTF-16. */
export type KnowledgeMaterialSelectionInput = Readonly<{
  page: number;
  start: number;
  end: number;
  text: string;
}>;

export type KnowledgeMaterialSelectionSourceInput =
  | Readonly<{ kind: 'explicit'; selections: readonly KnowledgeMaterialSelectionInput[] }>
  | Readonly<{ kind: 'anchors'; threadIds: readonly string[] }>;

export type KnowledgeMaterialPolicyInput =
  | KnowledgeMaterialSelectionSourceInput
  | Readonly<{ kind: 'stored' }>;

export type KnowledgeMaterialScopeErrorReason =
  | 'invalid-input'
  | 'material-unavailable'
  | 'no-limit'
  | 'above-limit'
  | 'ambiguous'
  | 'stale-selection'
  | 'anchor-unavailable'
  | 'anchor-invalid';

export type KnowledgeMaterialScopeReadResult =
  | Readonly<{ status: 'available'; scope: KnowledgeMaterialScopeState }>
  | Readonly<{ status: 'none' }>
  | Readonly<{ status: 'error'; reason: KnowledgeMaterialScopeErrorReason }>;

export type KnowledgeMaterialPageLimitResult =
  | Readonly<{ status: 'saved'; scope: KnowledgeMaterialScopeState }>
  | Readonly<{ status: 'error'; reason: KnowledgeMaterialScopeErrorReason }>;

export type KnowledgeMaterialSelectionsSaveResult =
  | Readonly<{ status: 'saved'; scope: KnowledgeMaterialScopeState }>
  | Readonly<{ status: 'error'; reason: KnowledgeMaterialScopeErrorReason }>;

export type KnowledgeMaterialPolicyBuildResult =
  | Readonly<{
      status: 'built';
      policy: KnowledgeMaterialReadPolicy;
      policyRevision: number;
      scope: KnowledgeMaterialScopeState;
    }>
  | Readonly<{ status: 'error'; reason: KnowledgeMaterialScopeErrorReason }>;

const nonEmpty = z.string().min(1);

const anchorRangeSchema = z
  .object({
    page: z.number().int().safe().min(1),
    start: z.number().int().safe().min(0),
    end: z.number().int().safe().min(0),
    text: z.string().min(1),
  })
  .strict()
  .refine((range) => range.end > range.start);

const anchorTextSelectionSchema = z
  .object({ type: z.literal('text'), ranges: z.array(anchorRangeSchema).min(1) })
  .strict();

const anchorRegionSelectionSchema = z
  .object({
    type: z.literal('region'),
    page: z.number().int().safe().min(1),
    rotation: z.number().int().safe(),
    rect: z
      .object({
        x: z.number().refine((value) => Number.isFinite(value)),
        y: z.number().refine((value) => Number.isFinite(value)),
        width: z.number().refine((value) => Number.isFinite(value)),
        height: z.number().refine((value) => Number.isFinite(value)),
      })
      .strict(),
    image: z.string(),
  })
  .strict();

const documentAnchorSchema = z
  .object({
    id: nonEmpty,
    projectId: nonEmpty,
    materialId: nonEmpty,
    version: nonEmpty.nullable(),
    selection: z.discriminatedUnion('type', [
      anchorTextSelectionSchema,
      anchorRegionSelectionSchema,
    ]),
    title: z.string(),
    before: z.string(),
    after: z.string(),
  })
  .strict();

type DocumentAnchorData = z.infer<typeof documentAnchorSchema>;

type UnverifiedCandidate = Readonly<{
  kind: KnowledgeMaterialSavedSelection['kind'];
  page: number;
  span: KnowledgeSpan;
  text: string;
  expectedVersion?: string;
}>;

type MaterialCheck =
  | Readonly<{ status: 'ok'; blobSha256: string }>
  | Readonly<{ status: 'error'; reason: 'material-unavailable' }>;

type ScopeLoad =
  | Readonly<{ status: 'ok'; scope: KnowledgeMaterialScopeState }>
  | Readonly<{ status: 'error'; reason: 'no-limit' }>;

type CandidateLoad =
  | Readonly<{ status: 'ok'; candidates: readonly UnverifiedCandidate[] }>
  | Readonly<{ status: 'error'; reason: KnowledgeMaterialScopeErrorReason }>;

type Verification =
  | Readonly<{ status: 'verified'; selections: readonly KnowledgeMaterialSavedSelection[] }>
  | Readonly<{ status: 'stale' }>;

type MaterialMetadataRow = Readonly<{
  kind: string;
  blobSha256: string | null;
}>;

type AnchorRow = Readonly<{
  documentAnchor: string | null;
}>;

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function isNonEmptyString(value: string): boolean {
  return typeof value === 'string' && value.length > 0;
}

function isValidMaxPage(value: number): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isValidExplicitSelection(selection: KnowledgeMaterialSelectionInput): boolean {
  if (!selection || typeof selection !== 'object') return false;
  return typeof selection.page === 'number'
    && Number.isSafeInteger(selection.page)
    && selection.page >= 1
    && typeof selection.start === 'number'
    && Number.isSafeInteger(selection.start)
    && selection.start >= 0
    && typeof selection.end === 'number'
    && Number.isSafeInteger(selection.end)
    && selection.end > selection.start
    && typeof selection.text === 'string'
    && selection.text.length > 0;
}

function selectionSort(left: KnowledgeMaterialSavedSelection, right: KnowledgeMaterialSavedSelection): number {
  if (left.page !== right.page) return left.page - right.page;
  if (left.span.start !== right.span.start) return left.span.start - right.span.start;
  if (left.span.end !== right.span.end) return left.span.end - right.span.end;
  return left.kind === right.kind ? 0 : left.kind === 'anchor' ? -1 : 1;
}

function selectionIdentity(selection: KnowledgeMaterialSavedSelection): string {
  return JSON.stringify([
    selection.kind,
    selection.page,
    selection.span.start,
    selection.span.end,
    selection.text,
    selection.version,
  ]);
}

function selectionsEqual(
  left: readonly KnowledgeMaterialSavedSelection[],
  right: readonly KnowledgeMaterialSavedSelection[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((selection, index) => selectionIdentity(selection) === selectionIdentity(right[index]!));
}

function candidateSort(left: UnverifiedCandidate, right: UnverifiedCandidate): number {
  if (left.page !== right.page) return left.page - right.page;
  if (left.span.start !== right.span.start) return left.span.start - right.span.start;
  if (left.span.end !== right.span.end) return left.span.end - right.span.end;
  return left.kind === right.kind ? 0 : left.kind === 'anchor' ? -1 : 1;
}

async function checkMaterial(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  signal: AbortSignal | undefined,
): Promise<MaterialCheck> {
  throwIfAborted(signal);
  const rows = await db.select<MaterialMetadataRow>(
    'SELECT kind AS kind, blob_sha256 AS blobSha256 FROM materials WHERE project_id = $1 AND id = $2',
    [projectId, materialId],
  );
  throwIfAborted(signal);
  const row = rows[0];
  if (!row || row.kind === 'knowledge_note' || typeof row.blobSha256 !== 'string' || row.blobSha256.length === 0) {
    return { status: 'error', reason: 'material-unavailable' };
  }
  return { status: 'ok', blobSha256: row.blobSha256 };
}

async function loadScope(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  signal: AbortSignal | undefined,
): Promise<ScopeLoad> {
  throwIfAborted(signal);
  const scope = await getKnowledgeMaterialScopeState(db, projectId, materialId);
  throwIfAborted(signal);
  if (!scope) return { status: 'error', reason: 'no-limit' };
  return { status: 'ok', scope };
}

function explicitCandidates(input: Extract<KnowledgeMaterialSelectionSourceInput, { kind: 'explicit' }>): CandidateLoad {
  if (!Array.isArray(input.selections) || input.selections.length === 0) {
    return { status: 'error', reason: 'invalid-input' };
  }
  const candidates: UnverifiedCandidate[] = [];
  const bySpan = new Map<string, string>();
  for (const selection of input.selections) {
    if (!isValidExplicitSelection(selection)) return { status: 'error', reason: 'invalid-input' };
    const key = `${selection.page}:${selection.start}:${selection.end}`;
    const seenText = bySpan.get(key);
    if (seenText !== undefined) {
      if (seenText !== selection.text) return { status: 'error', reason: 'ambiguous' };
      continue;
    }
    bySpan.set(key, selection.text);
    candidates.push({
      kind: 'selection',
      page: selection.page,
      span: { start: selection.start, end: selection.end },
      text: selection.text,
    });
  }
  return { status: 'ok', candidates };
}

async function loadAnchorCandidates(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  input: Extract<KnowledgeMaterialSelectionSourceInput, { kind: 'anchors' }>,
  blobSha256: string,
  signal: AbortSignal | undefined,
): Promise<CandidateLoad> {
  if (!Array.isArray(input.threadIds) || input.threadIds.length === 0) {
    return { status: 'error', reason: 'invalid-input' };
  }
  const seenThreadIds = new Set<string>();
  for (const threadId of input.threadIds) {
    if (!isNonEmptyString(threadId) || seenThreadIds.has(threadId)) {
      return { status: 'error', reason: 'invalid-input' };
    }
    seenThreadIds.add(threadId);
  }
  const candidates: UnverifiedCandidate[] = [];
  for (const threadId of input.threadIds) {
    throwIfAborted(signal);
    const rows = await db.select<AnchorRow>(
      'SELECT document_anchor AS documentAnchor FROM threads WHERE id = $1 AND document_project_id = $2',
      [threadId, projectId],
    );
    throwIfAborted(signal);
    const raw = rows[0]?.documentAnchor;
    if (typeof raw !== 'string' || raw.length === 0) {
      return { status: 'error', reason: 'anchor-unavailable' };
    }
    let parsed: DocumentAnchorData;
    try {
      parsed = documentAnchorSchema.parse(JSON.parse(raw));
    } catch {
      return { status: 'error', reason: 'anchor-invalid' };
    }
    if (
      parsed.projectId !== projectId
      || parsed.materialId !== materialId
      || parsed.version !== blobSha256
    ) {
      return { status: 'error', reason: 'anchor-unavailable' };
    }
    if (parsed.selection.type !== 'text') return { status: 'error', reason: 'anchor-invalid' };
    for (let index = 0; index < parsed.selection.ranges.length; index += 1) {
      const range = parsed.selection.ranges[index]!;
      if (index > 0 && range.page !== parsed.selection.ranges[index - 1]!.page + 1) {
        return { status: 'error', reason: 'anchor-invalid' };
      }
      candidates.push({
        kind: 'anchor',
        page: range.page,
        span: { start: range.start, end: range.end },
        text: range.text,
      });
    }
  }
  return { status: 'ok', candidates };
}

function loadSourceCandidates(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  input: KnowledgeMaterialSelectionSourceInput,
  blobSha256: string,
  signal: AbortSignal | undefined,
): Promise<CandidateLoad> | CandidateLoad {
  if (input.kind === 'explicit') return explicitCandidates(input);
  return loadAnchorCandidates(db, projectId, materialId, input, blobSha256, signal);
}

function aboveLimit(candidates: readonly UnverifiedCandidate[], maxPage: number): boolean {
  return candidates.some((candidate) => candidate.page > maxPage);
}

async function verifyCandidates(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  candidates: readonly UnverifiedCandidate[],
  signal: AbortSignal | undefined,
): Promise<Verification> {
  const pages = [...new Set(candidates.map((candidate) => candidate.page))].sort((a, b) => a - b);
  const byPage = new Map<number, Readonly<{ text: string; fingerprint: string }>>();
  for (const page of pages) {
    throwIfAborted(signal);
    const row = await readScopedPage(db, projectId, materialId, page, { signal });
    throwIfAborted(signal);
    if (!row) return { status: 'stale' };
    byPage.set(page, {
      text: row.text,
      fingerprint: await knowledgePageFingerprint(materialId, row.blobSha256, page, row.text),
    });
  }
  const selections: KnowledgeMaterialSavedSelection[] = [];
  for (const candidate of candidates) {
    const cached = byPage.get(candidate.page);
    if (!cached) return { status: 'stale' };
    if (candidate.expectedVersion !== undefined && candidate.expectedVersion !== cached.fingerprint) {
      return { status: 'stale' };
    }
    if (candidate.span.end > cached.text.length) return { status: 'stale' };
    if (cached.text.slice(candidate.span.start, candidate.span.end) !== candidate.text) {
      return { status: 'stale' };
    }
    selections.push({
      kind: candidate.kind,
      page: candidate.page,
      span: { start: candidate.span.start, end: candidate.span.end },
      text: candidate.text,
      version: cached.fingerprint,
    });
  }
  return { status: 'verified', selections };
}

function buildPolicy(
  materialId: string,
  maxPage: number,
  selections: readonly KnowledgeMaterialSavedSelection[],
): KnowledgeMaterialReadPolicy {
  const sorted = [...selections].sort(selectionSort);
  return {
    materials: [{
      materialId,
      maxPage,
      spans: sorted.map((selection) => ({
        kind: selection.kind,
        version: selection.version,
        page: selection.page,
        span: { start: selection.span.start, end: selection.span.end },
      })),
    }],
  };
}

/**
 * Read the saved scope for one material. A missing
 * scope row returns none. A missing, foreign,
 * generated, or blob-less material returns an error.
 * This read reads no pages.
 */
export async function getKnowledgeMaterialScope(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  options?: KnowledgeMaterialScopeOptions,
): Promise<KnowledgeMaterialScopeReadResult> {
  const signal = options?.signal;
  throwIfAborted(signal);
  if (!isNonEmptyString(projectId) || !isNonEmptyString(materialId)) {
    return { status: 'error', reason: 'invalid-input' };
  }
  const material = await checkMaterial(db, projectId, materialId, signal);
  if (material.status === 'error') return material;
  const scope = await getKnowledgeMaterialScopeState(db, projectId, materialId);
  throwIfAborted(signal);
  return scope ? { status: 'available', scope } : { status: 'none' };
}

/**
 * Set the page limit for one material. Saved
 * selections stay stored. The policy revision
 * advances only when the limit changes. This write
 * reads no pages.
 */
export async function setKnowledgeMaterialPageLimit(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  maxPage: number,
  options?: KnowledgeMaterialScopeOptions,
): Promise<KnowledgeMaterialPageLimitResult> {
  const signal = options?.signal;
  throwIfAborted(signal);
  if (!isNonEmptyString(projectId) || !isNonEmptyString(materialId) || !isValidMaxPage(maxPage)) {
    return { status: 'error', reason: 'invalid-input' };
  }
  return db.transaction(async (tx) => {
    const material = await checkMaterial(tx, projectId, materialId, signal);
    if (material.status === 'error') return material;
    const existing = await getKnowledgeMaterialScopeState(tx, projectId, materialId);
    throwIfAborted(signal);
    if (existing && existing.maxPage === maxPage) return { status: 'saved', scope: existing };
    const next: KnowledgeMaterialScopeState = existing
      ? {
          materialId,
          maxPage,
          policyRevision: existing.policyRevision + 1,
          selections: existing.selections.map((selection) => ({ ...selection, span: { ...selection.span } })),
        }
      : { materialId, maxPage, policyRevision: 1, selections: [] };
    await writeKnowledgeMaterialScopeState(tx, projectId, materialId, next);
    return { status: 'saved', scope: next };
  });
}

async function saveSelections(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  input: KnowledgeMaterialSelectionSourceInput,
  mode: 'add' | 'replace',
  options: KnowledgeMaterialScopeOptions | undefined,
): Promise<KnowledgeMaterialSelectionsSaveResult> {
  const signal = options?.signal;
  throwIfAborted(signal);
  if (!isNonEmptyString(projectId) || !isNonEmptyString(materialId) || !input || typeof input !== 'object') {
    return { status: 'error', reason: 'invalid-input' };
  }
  if (input.kind !== 'explicit' && input.kind !== 'anchors') {
    return { status: 'error', reason: 'invalid-input' };
  }
  // Replace with an empty explicit list clears all
  // stored selections. Other empty inputs stay invalid.
  const clearsAll = mode === 'replace' && input.kind === 'explicit' && Array.isArray(input.selections)
    && input.selections.length === 0;
  return db.transaction(async (tx) => {
    const material = await checkMaterial(tx, projectId, materialId, signal);
    if (material.status === 'error') return material;
    const loaded = await loadScope(tx, projectId, materialId, signal);
    if (loaded.status === 'error') return loaded;
    const candidates: CandidateLoad = clearsAll
      ? { status: 'ok', candidates: [] }
      : await loadSourceCandidates(tx, projectId, materialId, input, material.blobSha256, signal);
    if (candidates.status === 'error') return candidates;
    if (aboveLimit(candidates.candidates, loaded.scope.maxPage)) {
      return { status: 'error', reason: 'above-limit' };
    }
    const verified = await verifyCandidates(tx, projectId, materialId, candidates.candidates, signal);
    if (verified.status !== 'verified') return { status: 'error', reason: 'stale-selection' };
    const nextSelections: readonly KnowledgeMaterialSavedSelection[] = mode === 'replace'
      ? [...verified.selections].sort(selectionSort)
      : (() => {
          const merged = new Map<string, KnowledgeMaterialSavedSelection>();
          for (const selection of loaded.scope.selections) {
            merged.set(`${selection.page}:${selection.span.start}:${selection.span.end}:${selection.text}`, selection);
          }
          for (const selection of verified.selections) {
            merged.set(`${selection.page}:${selection.span.start}:${selection.span.end}:${selection.text}`, selection);
          }
          return [...merged.values()].sort(selectionSort);
        })();
    if (selectionsEqual(nextSelections, loaded.scope.selections)) {
      return { status: 'saved', scope: loaded.scope };
    }
    const next: KnowledgeMaterialScopeState = {
      materialId,
      maxPage: loaded.scope.maxPage,
      policyRevision: loaded.scope.policyRevision + 1,
      selections: nextSelections,
    };
    await writeKnowledgeMaterialScopeState(tx, projectId, materialId, next);
    return { status: 'saved', scope: next };
  });
}

/**
 * Save verified explicit selections or stored text
 * discussion anchors. A page limit must exist first.
 * A candidate above the limit is rejected before any
 * page read. A stale candidate saves nothing. Saving
 * keeps existing selections. The policy revision
 * advances only when the effective selections change.
 */
export async function saveKnowledgeMaterialSelections(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  input: KnowledgeMaterialSelectionSourceInput,
  options?: KnowledgeMaterialScopeOptions,
): Promise<KnowledgeMaterialSelectionsSaveResult> {
  return saveSelections(db, projectId, materialId, input, 'add', options);
}

/**
 * Replace all stored selections for one material with
 * verified explicit selections or stored text discussion
 * anchors. An empty explicit list removes all stored
 * selections. A candidate above the limit is rejected
 * before any page read. A stale candidate saves
 * nothing. The policy revision advances only when the
 * effective selections change, including removal or
 * replacement of a stored selection.
 */
export async function replaceKnowledgeMaterialSelections(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  input: KnowledgeMaterialSelectionSourceInput,
  options?: KnowledgeMaterialScopeOptions,
): Promise<KnowledgeMaterialSelectionsSaveResult> {
  return saveSelections(db, projectId, materialId, input, 'replace', options);
}

/**
 * Build one read policy for one material. A page
 * limit must exist first. Explicit and anchor inputs
 * are verified before they build a policy. A stored
 * input reuses saved selections and skips selections
 * above the limit without reading their pages. This
 * build writes nothing.
 */
export async function buildKnowledgeMaterialReadPolicy(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  input: KnowledgeMaterialPolicyInput,
  options?: KnowledgeMaterialScopeOptions,
): Promise<KnowledgeMaterialPolicyBuildResult> {
  const signal = options?.signal;
  throwIfAborted(signal);
  if (!isNonEmptyString(projectId) || !isNonEmptyString(materialId) || !input || typeof input !== 'object') {
    return { status: 'error', reason: 'invalid-input' };
  }
  if (input.kind !== 'explicit' && input.kind !== 'anchors' && input.kind !== 'stored') {
    return { status: 'error', reason: 'invalid-input' };
  }
  const material = await checkMaterial(db, projectId, materialId, signal);
  if (material.status === 'error') return material;
  const loaded = await loadScope(db, projectId, materialId, signal);
  if (loaded.status === 'error') return loaded;
  const scope = loaded.scope;

  let candidates: readonly UnverifiedCandidate[];
  if (input.kind === 'stored') {
    candidates = scope.selections
      .filter((selection) => selection.page <= scope.maxPage)
      .map((selection) => ({
        kind: selection.kind,
        page: selection.page,
        span: { start: selection.span.start, end: selection.span.end },
        text: selection.text,
        expectedVersion: selection.version,
      }));
  } else {
    const loadedCandidates = await loadSourceCandidates(db, projectId, materialId, input, material.blobSha256, signal);
    if (loadedCandidates.status === 'error') return loadedCandidates;
    if (aboveLimit(loadedCandidates.candidates, scope.maxPage)) {
      return { status: 'error', reason: 'above-limit' };
    }
    candidates = loadedCandidates.candidates;
  }
  const verified = await verifyCandidates(db, projectId, materialId, [...candidates].sort(candidateSort), signal);
  if (verified.status !== 'verified') return { status: 'error', reason: 'stale-selection' };
  return {
    status: 'built',
    policy: buildPolicy(materialId, scope.maxPage, verified.selections),
    policyRevision: scope.policyRevision,
    scope,
  };
}

/** Prove that all text ranges in one discussion anchor stay in the approved material scope. */
export async function authorizeKnowledgeDocumentAnchor(
  db: SqlDriver, projectId: string, materialId: string, threadId: string, signal?: AbortSignal,
): Promise<readonly KnowledgeMaterialSavedSelection[] | null> {
  const material = await checkMaterial(db, projectId, materialId, signal);
  if (material.status !== 'ok') return null;
  const stored = await getKnowledgeMaterialScopeState(db, projectId, materialId);
  if (!stored?.maxPage) return null;
  const source = await loadAnchorCandidates(db, projectId, materialId, { kind: 'anchors', threadIds: [threadId] }, material.blobSha256, signal);
  if (source.status !== 'ok' || aboveLimit(source.candidates, stored.maxPage)) return null;
  const checked = await verifyCandidates(db, projectId, materialId, source.candidates, signal);
  if (checked.status !== 'verified' || checked.selections.length === 0) return null;
  const permits = checked.selections.every((range) => stored.selections.some((approved) =>
    approved.version === range.version && approved.page === range.page
    && approved.span.start <= range.span.start && approved.span.end >= range.span.end));
  return permits ? checked.selections : null;
}
