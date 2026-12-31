import type { KnowledgeSourceRef, KnowledgeSpan } from '@abrys/core';

/**
 * Pure source rules for the knowledge map inspectors.
 *
 * A locator names the existing location of one source. A
 * resolution names verified excerpt text for one reference.
 * The app boundary supplies resolution and opening. These
 * functions read no database, context, or engine.
 */

/** An existing location for one knowledge source. */
export type KnowledgeSourceLocator =
  | Readonly<{
      kind: 'message';
      chatId: string;
      threadId: string;
      messageId: string;
      span?: KnowledgeSpan;
    }>
  | Readonly<{
      kind: 'document-message';
      materialId: string;
      threadId: string;
      messageId: string;
    }>
  | Readonly<{
      kind: 'passage';
      materialId: string;
      page: number;
      span: KnowledgeSpan;
    }>;

/**
 * The result of checking one source reference.
 *
 * An available resolution carries verified excerpt text.
 * The text uses the reference span when the reference has one.
 */
export type KnowledgeSourceGroup = 'chats' | 'branches' | 'books' | 'other';

export type KnowledgeSourceResolution =
  | Readonly<{ status: 'available'; text: string; title?: string; group?: KnowledgeSourceGroup }>
  | Readonly<{ status: 'unavailable' }>;

/** One request to open a verified source. */
export type KnowledgeSourceOpenRequest = Readonly<{
  projectId: string;
  ref: KnowledgeSourceRef;
  locator: KnowledgeSourceLocator;
}>;

/** A span with safe integer offsets and a positive length. */
export function isKnowledgeSpan(span: KnowledgeSpan): boolean {
  return (
    Number.isSafeInteger(span.start) &&
    Number.isSafeInteger(span.end) &&
    span.start >= 0 &&
    span.end > span.start
  );
}

function isNonEmptyString(value: string | null): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Extract the existing location from one reference.
 *
 * Returns null when the reference has no usable locator.
 * A message with no chat belongs to a standalone reader
 * discussion. The chat route cannot open it. A passage
 * needs a positive page and a valid span.
 */
export function knowledgeSourceLocator(ref: KnowledgeSourceRef): KnowledgeSourceLocator | null {
  if (ref.kind === 'message') {
    if (ref.chatId === null && ref.documentMaterialId && ref.threadId && ref.messageId && ref.version &&
      (!ref.span || isKnowledgeSpan(ref.span))) {
      return { kind: 'document-message', materialId: ref.documentMaterialId, threadId: ref.threadId, messageId: ref.messageId };
    }
    if (
      !isNonEmptyString(ref.chatId) ||
      !isNonEmptyString(ref.threadId) ||
      !isNonEmptyString(ref.messageId) ||
      !isNonEmptyString(ref.version)
    ) {
      return null;
    }
    if (ref.span !== undefined && !isKnowledgeSpan(ref.span)) return null;
    return {
      kind: 'message',
      chatId: ref.chatId,
      threadId: ref.threadId,
      messageId: ref.messageId,
      ...(ref.span ? { span: { start: ref.span.start, end: ref.span.end } } : {}),
    };
  }
  if (!isNonEmptyString(ref.materialId) || !isNonEmptyString(ref.version)) return null;
  if (!Number.isSafeInteger(ref.page) || ref.page < 1) return null;
  if (!isKnowledgeSpan(ref.span)) return null;
  return {
    kind: 'passage',
    materialId: ref.materialId,
    page: ref.page,
    span: { start: ref.span.start, end: ref.span.end },
  };
}

/**
 * Resolve one reference without an app boundary.
 *
 * A structurally valid locator is available without
 * excerpt text. A reference with no locator is
 * unavailable. The app boundary overrides this result
 * with a verified check.
 */
export function structuralKnowledgeSourceResolution(ref: KnowledgeSourceRef): KnowledgeSourceResolution {
  return knowledgeSourceLocator(ref) ? { status: 'available', text: '' } : { status: 'unavailable' };
}

/**
 * Build one open request from one reference.
 *
 * Returns null when the reference has no usable locator.
 * The caller must check the resolution first. This
 * function does not check whether the source is current.
 */
export function knowledgeSourceOpenRequest(
  projectId: string,
  ref: KnowledgeSourceRef,
): KnowledgeSourceOpenRequest | null {
  const locator = knowledgeSourceLocator(ref);
  if (!locator) return null;
  return { projectId, ref, locator };
}

/** Exact structural equality for one source reference. */
export function sameKnowledgeSourceRef(left: KnowledgeSourceRef, right: KnowledgeSourceRef): boolean {
  if (left.kind === 'message' && right.kind === 'message') {
    return (
      left.chatId === right.chatId &&
      left.documentMaterialId === right.documentMaterialId &&
      left.threadId === right.threadId &&
      left.messageId === right.messageId &&
      left.version === right.version &&
      (left.span?.start ?? null) === (right.span?.start ?? null) &&
      (left.span?.end ?? null) === (right.span?.end ?? null)
    );
  }
  if (left.kind === 'passage' && right.kind === 'passage') {
    return (
      left.materialId === right.materialId &&
      left.version === right.version &&
      left.page === right.page &&
      left.span.start === right.span.start &&
      left.span.end === right.span.end
    );
  }
  return false;
}
