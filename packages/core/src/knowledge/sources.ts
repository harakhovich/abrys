import type { SqlDriver } from '../db/sqlDriver';
import type { Message, MessageRole } from '../domain/types';
import { sha256Hex } from '../domain/ulid';
import { mapMessage, type MessageRow } from '../db/repos/rows';
import type { KnowledgeSourceRef, KnowledgeSpan } from './types';

/**
 * Chat dialogue sources for Knowledge V1, task T06a.
 *
 * This module reads only chat-backed threads. It omits
 * material-derived chats and standalone reader discussions.
 * A later material-policy adapter handles those streams.
 *
 * The stream key is the stable thread ID. The source key is the
 * exact message ID. An edit or a regeneration is a new message
 * row. Reconciliation therefore sees a removal and an addition.
 * No inherited branch prefix is read. No compaction or merge
 * text is read. Only the dialogue rows of one thread are read.
 */

export type KnowledgeSource = Readonly<{
  ref: Extract<KnowledgeSourceRef, { kind: 'message' }>;
  sourceKey: string;
  streamKey: string;
  text: string;
  role: MessageRole;
  createdAt: string;
  sequence: number;
}>;

export type KnowledgeSourceOptions = Readonly<{
  signal?: AbortSignal;
}>;

/** One unique quote found in an authorized excerpt. */
export type KnowledgeQuoteMatch = Readonly<{
  span: KnowledgeSpan;
  text: string;
}>;

type MessageChatRow = MessageRow & { chatId: string };

export function isEligibleDialogue(message: Message): boolean {
  return message.kind === 'dialogue'
    && message.isActiveVersion
    && !message.deletedAt
    && !message.excludedFromContext
    && (message.status === 'complete' || message.status === 'stopped')
    && message.content.trim().length > 0;
}

/**
 * Compute the opaque version for one current message row.
 * The fingerprint covers the exact text, role, status, and
 * parent identity. It also covers the message, thread, and
 * version lineage IDs.
 */
export async function knowledgeMessageVersion(message: Message): Promise<string> {
  return sha256Hex(new TextEncoder().encode(JSON.stringify([
    message.id,
    message.threadId,
    message.content,
    message.role,
    message.status,
    message.parentId,
    message.versionOf,
    message.editOf,
  ])));
}

function toKnowledgeSource(
  chatId: string,
  message: Message,
  version: string,
  text: string,
  span?: KnowledgeSpan,
): KnowledgeSource {
  return {
    ref: {
      kind: 'message',
      chatId,
      threadId: message.threadId,
      messageId: message.id,
      version,
      ...(span ? { span: { start: span.start, end: span.end } } : {}),
    },
    sourceKey: message.id,
    streamKey: message.threadId,
    text,
    role: message.role,
    createdAt: message.createdAt,
    sequence: message.historySeq,
  };
}

/**
 * List eligible dialogue sources for one project.
 * Threads are ordered by created time and then by thread ID.
 * Messages are ordered by history sequence. A cancelled
 * signal throws before and during the enumeration.
 */
export async function listChatKnowledgeSources(
  db: SqlDriver,
  projectId: string,
  options?: KnowledgeSourceOptions,
): Promise<readonly KnowledgeSource[]> {
  options?.signal?.throwIfAborted();
  const rows = await db.select<MessageChatRow>(
    `SELECT m.*, t.chat_id AS chatId
     FROM messages m
     JOIN threads t ON t.id = m.thread_id
     JOIN chats c ON c.id = t.chat_id
     WHERE c.project_id = $1 AND c.source_material_id IS NULL
     ORDER BY t.created_at, t.id, m.history_seq`,
    [projectId],
  );
  options?.signal?.throwIfAborted();
  const sources: KnowledgeSource[] = [];
  for (const row of rows) {
    const message = mapMessage(row);
    if (!isEligibleDialogue(message)) continue;
    const version = await knowledgeMessageVersion(message);
    options?.signal?.throwIfAborted();
    sources.push(toKnowledgeSource(row.chatId, message, version, message.content));
  }
  return sources;
}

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

export function isValidKnowledgeMessageSpan(span: unknown, textLength: number): span is KnowledgeSpan {
  return isWellFormedSpan(span) && span.end <= textLength;
}

/**
 * Resolve one message reference against the current records.
 * Do not trust the supplied version. Read the current row.
 * Recompute the version. Check the
 * project, chat, thread, message, and eligibility. It returns
 * null for missing or unauthorized text. The result reveals
 * no project or record detail. A span uses UTF-16 offsets.
 * The end offset is exclusive. An invalid span returns null.
 */
export async function resolveKnowledgeMessage(
  db: SqlDriver,
  projectId: string,
  ref: KnowledgeSourceRef,
  options?: KnowledgeSourceOptions,
): Promise<KnowledgeSource | null> {
  options?.signal?.throwIfAborted();
  if (!ref || typeof ref !== 'object' || ref.kind !== 'message') return null;
  if (typeof ref.chatId !== 'string' || ref.chatId.length === 0 || ref.documentMaterialId) return null;
  if (typeof ref.threadId !== 'string' || ref.threadId.length === 0) return null;
  if (typeof ref.messageId !== 'string' || ref.messageId.length === 0) return null;
  if (typeof ref.version !== 'string' || ref.version.length === 0) return null;

  const rows = await db.select<MessageChatRow>(
    `SELECT m.*, t.chat_id AS chatId
     FROM messages m
     JOIN threads t ON t.id = m.thread_id
     JOIN chats c ON c.id = t.chat_id
     WHERE c.project_id = $1 AND c.id = $2 AND t.id = $3 AND m.id = $4
       AND c.source_material_id IS NULL`,
    [projectId, ref.chatId, ref.threadId, ref.messageId],
  );
  options?.signal?.throwIfAborted();
  const row = rows[0];
  if (!row) return null;
  const message = mapMessage(row);
  if (!isEligibleDialogue(message)) return null;

  const version = await knowledgeMessageVersion(message);
  options?.signal?.throwIfAborted();
  if (ref.version !== version) return null;

  let text = message.content;
  let span: KnowledgeSpan | undefined;
  if (ref.span !== undefined) {
    if (!isValidKnowledgeMessageSpan(ref.span, message.content.length)) return null;
    span = { start: ref.span.start, end: ref.span.end };
    text = message.content.slice(span.start, span.end);
  }
  return toKnowledgeSource(ref.chatId, message, version, text, span);
}

/**
 * Select one exact quote from an authorized excerpt.
 * The search is exact and case sensitive. It uses UTF-16
 * offsets. The end offset is exclusive. Return null when
 * the quote is empty, absent, or not unique. Map a unique
 * match back to the original text when the caller supplies
 * the span of the excerpt in that original text.
 */
export function selectKnowledgeQuote(
  excerpt: string,
  quote: string,
  excerptSpan?: KnowledgeSpan,
): KnowledgeQuoteMatch | null {
  if (!quote) return null;
  let base = 0;
  if (excerptSpan !== undefined) {
    if (!isWellFormedSpan(excerptSpan)) return null;
    if (excerptSpan.end - excerptSpan.start !== excerpt.length) return null;
    base = excerptSpan.start;
  }
  const first = excerpt.indexOf(quote);
  if (first < 0) return null;
  if (excerpt.indexOf(quote, first + 1) >= 0) return null;
  return {
    span: { start: base + first, end: base + first + quote.length },
    text: quote,
  };
}
