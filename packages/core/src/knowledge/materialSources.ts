import type { SqlDriver } from '../db/sqlDriver';
import { getProjectMaterial } from '../db/repos/materialsRepo';
import { readPages } from '../materials/reader';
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
  /** The material version at authorization time. */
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

async function pageVersion(materialId: string, materialVersion: string, page: number, pageText: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(JSON.stringify([
    materialId,
    materialVersion,
    page,
    pageText,
  ])));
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

async function currentMaterial(
  db: SqlDriver,
  projectId: string,
  materialId: string,
  options?: KnowledgeSourceOptions,
) {
  options?.signal?.throwIfAborted();
  let material;
  try {
    material = await getProjectMaterial(db, projectId, materialId);
  } catch {
    return null;
  }
  options?.signal?.throwIfAborted();
  if (material.kind === 'knowledge_note' || !material.blobSha256) return null;
  return material;
}

/**
 * List authorized passages for one project.
 * Each distinct page is read once. Duplicate policy
 * entries for one material grant no access. Spans keep
 * policy order. A cancelled signal throws.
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
    const material = await currentMaterial(db, projectId, entry.materialId, options);
    if (!material) continue;
    const version = material.blobSha256!;
    const pageTexts = new Map<number, string>();
    for (const span of entry.spans) {
      if (!span || (span.kind !== 'selection' && span.kind !== 'anchor')) continue;
      if (span.version !== version || !isValidPage(span.page) || span.page > entry.maxPage) continue;
      if (!isWellFormedSpan(span.span) || pageTexts.has(span.page)) continue;
      options?.signal?.throwIfAborted();
      const pages = await readPages(db, entry.materialId, span.page, span.page);
      options?.signal?.throwIfAborted();
      if (pages.length === 1) pageTexts.set(span.page, pages[0]!.text);
    }
    for (const span of entry.spans) {
      if (!span || (span.kind !== 'selection' && span.kind !== 'anchor')) continue;
      if (span.version !== version || !isValidPage(span.page) || span.page > entry.maxPage) continue;
      if (!isWellFormedSpan(span.span)) continue;
      const pageText = pageTexts.get(span.page);
      if (pageText === undefined || !isValidSpan(span.span, pageText.length)) continue;
      const key = `${entry.materialId}:${span.page}:${span.span.start}:${span.span.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const fingerprint = await pageVersion(entry.materialId, version, span.page, pageText);
      options?.signal?.throwIfAborted();
      sources.push(toPassageSource(
        entry.materialId,
        fingerprint,
        span.page,
        span.span,
        pageText.slice(span.span.start, span.span.end),
      ));
    }
  }
  return sources;
}

/**
 * Resolve one passage reference against the current records.
 * Do not trust the supplied version. Read the current page.
 * Recompute the page fingerprint. Check the project, the
 * page limit, the authorized span, and the UTF-16 offsets.
 * It returns null for missing or unauthorized text. The
 * result reveals no project or record detail.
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

  const material = await currentMaterial(db, projectId, ref.materialId, options);
  if (!material) return null;
  const version = material.blobSha256!;

  options?.signal?.throwIfAborted();
  const pages = await readPages(db, ref.materialId, ref.page, ref.page);
  options?.signal?.throwIfAborted();
  if (pages.length !== 1) return null;
  const pageText = pages[0]!.text;
  if (!isValidSpan(ref.span, pageText.length)) return null;

  const authorized = entry.spans.some((span) => span
    && (span.kind === 'selection' || span.kind === 'anchor')
    && span.version === version
    && span.page === ref.page
    && isWellFormedSpan(span.span)
    && span.span.end <= pageText.length
    && span.span.start <= ref.span.start
    && ref.span.end <= span.span.end);
  if (!authorized) return null;

  const fingerprint = await pageVersion(ref.materialId, version, ref.page, pageText);
  options?.signal?.throwIfAborted();
  if (ref.version !== fingerprint) return null;

  return toPassageSource(
    ref.materialId,
    fingerprint,
    ref.page,
    ref.span,
    pageText.slice(ref.span.start, ref.span.end),
  );
}
