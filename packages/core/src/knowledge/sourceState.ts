import type { SqlDriver } from '../db/sqlDriver';
import { resolveKnowledgeMessage, type KnowledgeSourceOptions } from './sources';
import type { KnowledgeSourceRef, KnowledgeSpan } from './types';

/**
 * Scoped source state for Knowledge V1, task T10a.
 *
 * A saved message reference is current only when the
 * existing exact resolver accepts it. The resolver
 * rechecks project, chat, thread, message, version,
 * span, and eligibility. This module writes no storage.
 *
 * When the resolver rejects a reference, this module
 * reads only metadata for one project. It never reads
 * message text for the distinction. A row that stays
 * in the same chat and thread, keeps dialogue kind,
 * stays complete or stopped, and stays undeleted and
 * unexcluded is superseded when its active version or
 * content changed. Every other case is unavailable.
 * A row absent from the project is missing. This
 * includes a chat moved to another project. The
 * reader does not report detail from another project.
 */

export type KnowledgeSourceStateStatus = 'current' | 'superseded' | 'unavailable';

export type KnowledgeSourceStateReason =
  | 'current'
  | 'version-changed'
  | 'inactive-version'
  | 'missing'
  | 'ownership-mismatch'
  | 'deleted'
  | 'excluded'
  | 'ineligible-kind'
  | 'ineligible-status'
  | 'invalid-reference';

export type KnowledgeSourceClassification = Readonly<{
  status: KnowledgeSourceStateStatus;
  reason: KnowledgeSourceStateReason;
}>;

export type KnowledgeClassifiedSourceRef = KnowledgeSourceClassification &
  Readonly<{
    ref: KnowledgeSourceRef;
  }>;

/** Stable exact key for one source reference. It includes the span. */
export function knowledgeSourceRefKey(ref: KnowledgeSourceRef): string {
  if (ref.kind === 'message') {
    return JSON.stringify([
      'message',
      ref.chatId ?? ref.documentMaterialId ?? null,
      ref.threadId,
      ref.messageId,
      ref.version,
      ref.span ? [ref.span.start, ref.span.end] : null,
    ]);
  }
  return JSON.stringify([
    'passage',
    ref.materialId,
    ref.version,
    ref.page,
    [ref.span.start, ref.span.end],
  ]);
}

function copyRef(ref: KnowledgeSourceRef): KnowledgeSourceRef {
  if (ref.kind === 'message') {
    return {
      kind: 'message',
      chatId: ref.chatId,
      ...(ref.documentMaterialId ? { documentMaterialId: ref.documentMaterialId } : {}),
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

function isWellFormedSpan(span: unknown): span is KnowledgeSpan {
  if (!span || typeof span !== 'object' || Array.isArray(span)) return false;
  const { start, end } = span as { start?: unknown; end?: unknown };
  return (
    typeof start === 'number' &&
    typeof end === 'number' &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    end > start
  );
}

function isWellFormedMessageRef(
  ref: KnowledgeSourceRef,
): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> {
  if (!ref || typeof ref !== 'object' || ref.kind !== 'message') return false;
  if (typeof ref.chatId !== 'string' || ref.chatId.length === 0) return false;
  if (typeof ref.threadId !== 'string' || ref.threadId.length === 0) return false;
  if (typeof ref.messageId !== 'string' || ref.messageId.length === 0) return false;
  if (typeof ref.version !== 'string' || ref.version.length === 0) return false;
  return ref.span === undefined || isWellFormedSpan(ref.span);
}

type SourceStateMetadataRow = Readonly<{
  threadId: string;
  kind: string;
  status: string;
  isActiveVersion: number;
  deletedAt: string | null;
  excludedFromContext: number;
  chatId: string | null;
  sourceMaterialId: string | null;
}>;

function classifyMetadata(
  ref: Extract<KnowledgeSourceRef, { kind: 'message' }>,
  row: SourceStateMetadataRow | undefined,
): KnowledgeSourceClassification {
  if (!row) return { status: 'unavailable', reason: 'missing' };
  if (row.chatId !== ref.chatId || row.threadId !== ref.threadId) {
    return { status: 'unavailable', reason: 'ownership-mismatch' };
  }
  if (row.deletedAt !== null && row.deletedAt !== undefined) {
    return { status: 'unavailable', reason: 'deleted' };
  }
  if (row.excludedFromContext === 1) {
    return { status: 'unavailable', reason: 'excluded' };
  }
  if (
    row.kind !== 'dialogue' ||
    (row.sourceMaterialId !== null &&
      row.sourceMaterialId !== undefined &&
      row.sourceMaterialId !== '')
  ) {
    return { status: 'unavailable', reason: 'ineligible-kind' };
  }
  if (row.status !== 'complete' && row.status !== 'stopped') {
    return { status: 'unavailable', reason: 'ineligible-status' };
  }
  if (row.isActiveVersion !== 1) {
    return { status: 'superseded', reason: 'inactive-version' };
  }
  return { status: 'superseded', reason: 'version-changed' };
}

/**
 * Classify one saved reference in one project.
 * Use resolveKnowledgeMessage first. Read metadata
 * only when the exact resolver rejects the reference.
 * A cancelled signal throws. A database error
 * propagates to the caller.
 */
export async function classifyKnowledgeMessageRef(
  db: SqlDriver,
  projectId: string,
  ref: KnowledgeSourceRef,
  options?: KnowledgeSourceOptions,
): Promise<KnowledgeClassifiedSourceRef> {
  options?.signal?.throwIfAborted();
  if (!isWellFormedMessageRef(ref)) {
    return { ref: copyRefOrRaw(ref), status: 'unavailable', reason: 'invalid-reference' };
  }
  const resolved = await resolveKnowledgeMessage(db, projectId, ref, options);
  options?.signal?.throwIfAborted();
  if (resolved) {
    return { ref: copyRef(ref), status: 'current', reason: 'current' };
  }
  const rows = await db.select<SourceStateMetadataRow>(
    `SELECT m.thread_id AS threadId, m.kind AS kind, m.status AS status,
            m.is_active_version AS isActiveVersion, m.deleted_at AS deletedAt,
            m.excluded_from_context AS excludedFromContext,
            t.chat_id AS chatId, c.source_material_id AS sourceMaterialId
     FROM messages m
     JOIN threads t ON t.id = m.thread_id
     JOIN chats c ON c.id = t.chat_id
     WHERE c.project_id = $1 AND m.id = $2`,
    [projectId, ref.messageId],
  );
  options?.signal?.throwIfAborted();
  return { ref: copyRef(ref), ...classifyMetadata(ref, rows[0]) };
}

function copyRefOrRaw(ref: KnowledgeSourceRef): KnowledgeSourceRef {
  if (!ref || typeof ref !== 'object') return ref;
  try {
    return copyRef(ref);
  } catch {
    return ref;
  }
}

/**
 * Classify each distinct saved reference in input order.
 * Duplicate exact references appear once. The result
 * order matches the first occurrence of each reference.
 */
export async function classifyKnowledgeMessageRefs(
  db: SqlDriver,
  projectId: string,
  refs: readonly KnowledgeSourceRef[],
  options?: KnowledgeSourceOptions,
): Promise<readonly KnowledgeClassifiedSourceRef[]> {
  if (!Array.isArray(refs)) throw new Error('Knowledge source refs are required.');
  const seen = new Set<string>();
  const distinct: KnowledgeSourceRef[] = [];
  for (const ref of refs) {
    let key: string;
    try {
      key = knowledgeSourceRefKey(ref as KnowledgeSourceRef);
    } catch {
      throw new Error('Knowledge source ref is invalid.');
    }
    if (seen.has(key)) continue;
    seen.add(key);
    distinct.push(ref as KnowledgeSourceRef);
  }
  const classified: KnowledgeClassifiedSourceRef[] = [];
  for (const ref of distinct) {
    classified.push(await classifyKnowledgeMessageRef(db, projectId, ref, options));
  }
  return classified;
}
