import type { SqlDriver } from '../db/sqlDriver';
import { sha256Hex } from '../domain/ulid';
import type { KnowledgeSourceRef, KnowledgeSpan } from './types';
import type { KnowledgeSourceOptions } from './sources';

/**
 * Authorized material passages for Knowledge V1, task T06b.
 *
 * This module reads one page at a time. It returns text only
 * for a span inside one authorized span in the read policy.
 * The caller assembles the policy in T19. A missing or
 * duplicate policy entry grants no access. Generated
 * knowledge_note materials are omitted. Text always comes
 * from the current page row. Selection text and anchor
 * before and after values are never used.
 */

/** One authorized span in one material. Offsets use UTF-16. */
export type KnowledgeMaterialAuthorizedSpan = Readonly<{
  /** How the caller obtained the span. */
  kind: 'selection' | 'anchor';
  /**
   * The page fingerprint at authorization time. The caller
   * builds a span only after it checks a stored selection
   * against the current scoped page. Use the same digest
   * as KnowledgeSourceRef.version.
   */
  version: string;
  page: number;
  span: KnowledgeSpan;
}>;

/** Read policy for one material. One entry names one limit. */
export type KnowledgeMaterialPolicyEntry = Readonly<{
  materialId: string;
  /** The largest authorized page number. */
  maxPage: number;
  spans: readonly KnowledgeMaterialAuthorizedSpan[];
}>;

/** Explicit read policy for one run. */
export type KnowledgeMaterialReadPolicy = Readonly<{
  materials: readonly KnowledgeMaterialPolicyEntry[];
}>;

/** One authorized passage from one material page. */
export type KnowledgePassageSource = Readonly<{
  ref: Extract<KnowledgeSourceRef, { kind: 'passage' }>;
  sourceKey: string;
  streamKey: string;
  text: string;
  role: 'material';
  page: number;
}>;

function isWellFormedSpan(span: unknown): span is KnowledgeSpan {
  if (!span || typeof span !== 'object') return false;
  const { start, end } = span as { start?: unknown; end?: unknown };
  return typeof start === 'number'
    && typeof end === 'number'
    && Number.isSafeInteger(start)
    && Number.isSafeInteger(end)
    && start >= 0
    && end > start;
}

function isValidSpan(span: unknown, textLength: number): span is KnowledgeSpan {
  return isWellFormedSpan(span) && span.end <= textLength;
}

function isValidPage(page: unknown): page is number {
  return typeof page === 'number' && Number.isSafeInteger(page) && page >= 1;
}

function isValidMaxPage(maxPage: unknown): maxPage is number {
  return typeof maxPage === 'number' && Number.isSafeInteger(maxPage) && maxPage >= 1;
}

function isAuthorizedKind(span: KnowledgeMaterialAuthorizedSpan | undefined | null): boolean {
  return span?.kind === 'selection' || span?.kind === 'anchor';
}

function policyEntries(policy: KnowledgeMaterialReadPolicy | undefined): readonly KnowledgeMaterialPolicyEntry[] | null {
  if (!policy || typeof policy !== 'object' || !Array.isArray(policy.materials)) return null;
  return policy.materials;
}

function uniqueEntry(
  entries: readonly KnowledgeMaterialPolicyEntry[],
  materialId: string,
): KnowledgeMaterialPolicyEntry | null {
  const matches = entries.filter((entry) => entry?.materialId === materialId);
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * Compute the fingerprint for one current page.
 * The ordered tuple is material ID, blob version,
 * page number, and exact page text. Use this digest
 * for KnowledgeSourceRef.version and for the version
 * of each authorized policy span.
 */
export async function knowledgePageFingerprint(
  materialId: string,
  blobSha256: string,
  page: number,
  pageText: string,
): Promise<string> {
  return sha256Hex(new TextEncoder().encode(JSON.stringify([
    materialId,
    blobSha256,
    page,
    pageText,
  ])));
}

/** One current page row for one project and one material. */
export type KnowledgeScopedPageRow = Readonly<{
  blobSha256: string;
  text: string;
}>;

/**
 * Read only one page for one project. The query joins
 * materials and pages. It excludes generated
 * knowledge_note materials. It requires a blob version.
 * An empty result means the page is missing. A database
 * error propagates to the caller.
 */
/**
 * Read one current page for one project. Exported so
 * the T19a scope builder verifies a page with the same
 * project, generated-note, and blob checks.
 */
export async function readScopedPage(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  page: number,
  options?: KnowledgeSourceOptions,
): Promise<KnowledgeScopedPageRow | null> {
  options?.signal?.throwIfAborted();
  const rows = await db.select<KnowledgeScopedPageRow>(
    `SELECT m.blob_sha256 AS blobSha256, p.text AS text
     FROM pages p
     JOIN materials m ON m.id = p.material_id
     WHERE m.project_id = $1 AND m.id = $2 AND p.page_no = $3
       AND m.kind <> 'knowledge_note'
       AND m.blob_sha256 IS NOT NULL AND m.blob_sha256 <> ''`,
    [projectId, materialId, page],
  );
  options?.signal?.throwIfAborted();
  return rows[0] ?? null;
}

function coversRequestedSpan(
  span: KnowledgeMaterialAuthorizedSpan | undefined | null,
  page: number,
  requested: KnowledgeSpan,
): boolean {
  return isAuthorizedKind(span)
    && span!.page === page
    && isWellFormedSpan(span!.span)
    && span!.span.start <= requested.start
    && requested.end <= span!.span.end;
}

function toPassageSource(
  materialId: string,
  version: string,
  page: number,
  span: KnowledgeSpan,
  text: string,
): KnowledgePassageSource {
  return {
    ref: {
      kind: 'passage',
      materialId,
      version,
      page,
      span: { start: span.start, end: span.end },
    },
    sourceKey: `${materialId}:${page}:${span.start}:${span.end}`,
    streamKey: materialId,
    text,
    role: 'material',
    page,
  };
}

/**
 * List authorized passages for one project.
 * Each distinct page is read once. The fingerprint
 * for each page is computed once. Duplicate policy
 * entries for one material grant no access. Spans keep
 * policy order. A cancelled signal throws. A database
 * error propagates to the caller.
 */
export async function listAuthorizedKnowledgePassages(
  db: SqlDriver,
  projectId: string,
  policy: KnowledgeMaterialReadPolicy,
  options?: KnowledgeSourceOptions,
): Promise<readonly KnowledgePassageSource[]> {
  options?.signal?.throwIfAborted();
  const entries = policyEntries(policy);
  if (!entries) return [];
  const seenMaterials = new Set<string>();
  const ambiguous = new Set<string>();
  for (const entry of entries) {
    if (typeof entry?.materialId !== 'string' || !entry.materialId) continue;
    if (seenMaterials.has(entry.materialId)) ambiguous.add(entry.materialId);
    seenMaterials.add(entry.materialId);
  }

  const sources: KnowledgePassageSource[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry || typeof entry.materialId !== 'string' || !entry.materialId) continue;
    if (ambiguous.has(entry.materialId)) continue;
    if (!isValidMaxPage(entry.maxPage) || !Array.isArray(entry.spans)) continue;
    const pagesToRead = new Set<number>();
    for (const span of entry.spans) {
      if (!isAuthorizedKind(span)) continue;
      if (!isValidPage(span.page) || span.page > entry.maxPage) continue;
      if (!isWellFormedSpan(span.span)) continue;
      pagesToRead.add(span.page);
    }
    const byPage = new Map<number, { text: string; fingerprint: string }>();
    for (const page of pagesToRead) {
      options?.signal?.throwIfAborted();
      const row = await readScopedPage(db, projectId, entry.materialId, page, options);
      if (!row) continue;
      const fingerprint = await knowledgePageFingerprint(entry.materialId, row.blobSha256, page, row.text);
      options?.signal?.throwIfAborted();
      byPage.set(page, { text: row.text, fingerprint });
    }
    for (const span of entry.spans) {
      if (!isAuthorizedKind(span)) continue;
      if (!isValidPage(span.page) || span.page > entry.maxPage) continue;
      if (!isWellFormedSpan(span.span)) continue;
      const cached = byPage.get(span.page);
      if (!cached || span.version !== cached.fingerprint) continue;
      if (!isValidSpan(span.span, cached.text.length)) continue;
      const key = `${entry.materialId}:${span.page}:${span.span.start}:${span.span.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      options?.signal?.throwIfAborted();
      sources.push(toPassageSource(
        entry.materialId,
        cached.fingerprint,
        span.page,
        span.span,
        cached.text.slice(span.span.start, span.span.end),
      ));
    }
  }
  return sources;
}

/**
 * Resolve one passage reference against the current records.
 * Check the page limit and span coverage before any page
 * read. Read only the requested page. Recompute the page
 * fingerprint. Check the fingerprint in the reference and
 * in one covering policy span. It returns null for missing
 * or unauthorized text. A database error propagates to
 * the caller. The result reveals no project or record detail.
 */
export async function resolveKnowledgePassage(
  db: SqlDriver,
  projectId: string,
  ref: KnowledgeSourceRef,
  policy: KnowledgeMaterialReadPolicy,
  options?: KnowledgeSourceOptions,
): Promise<KnowledgePassageSource | null> {
  options?.signal?.throwIfAborted();
  if (!ref || typeof ref !== 'object' || ref.kind !== 'passage') return null;
  if (typeof ref.materialId !== 'string' || ref.materialId.length === 0) return null;
  if (typeof ref.version !== 'string' || ref.version.length === 0) return null;
  if (!isValidPage(ref.page)) return null;
  if (!isWellFormedSpan(ref.span)) return null;

  const entries = policyEntries(policy);
  if (!entries) return null;
  const entry = uniqueEntry(entries, ref.materialId);
  if (!entry || !isValidMaxPage(entry.maxPage) || !Array.isArray(entry.spans)) return null;
  if (ref.page > entry.maxPage) return null;
  if (!entry.spans.some((span) => coversRequestedSpan(span, ref.page, ref.span))) return null;

  const row = await readScopedPage(db, projectId, ref.materialId, ref.page, options);
  if (!row) return null;
  if (!isValidSpan(ref.span, row.text.length)) return null;

  const fingerprint = await knowledgePageFingerprint(ref.materialId, row.blobSha256, ref.page, row.text);
  options?.signal?.throwIfAborted();
  if (ref.version !== fingerprint) return null;

  const authorized = entry.spans.some((span) => coversRequestedSpan(span, ref.page, ref.span)
    && span!.version === fingerprint
    && span!.span.end <= row.text.length);
  if (!authorized) return null;

  return toPassageSource(
    ref.materialId,
    fingerprint,
    ref.page,
    ref.span,
    row.text.slice(ref.span.start, ref.span.end),
  );
}
