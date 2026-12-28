import type { Thread, ThreadKind } from '../../domain/types';
import type { SqlDriver } from '../sqlDriver';
import { mapThread, type ThreadRow } from './rows';

const COLS = `id, chat_id, parent_thread_id, kind, anchor_type, anchor_message_id, anchor_material_id,
  anchor_page, anchor_start, anchor_end, anchor_text, fork_message_id, title, status, summary, summary_at,
  reply_count, last_activity_at, last_read_message_id, unread_count, depth, created_at, updated_at`;

export async function getThread(db: SqlDriver, id: string): Promise<Thread | null> {
  const rows = await db.select<ThreadRow>(`SELECT ${COLS} FROM threads WHERE id = $1`, [id]);
  return rows[0] ? mapThread(rows[0]) : null;
}

export async function getDocumentProjectId(db: SqlDriver, id: string): Promise<string | null> {
  const [row] = await db.select<{ document_project_id: string | null }>(
    'SELECT document_project_id FROM threads WHERE id = $1', [id],
  );
  return row?.document_project_id ?? null;
}

export async function getMainThread(db: SqlDriver, chatId: string): Promise<Thread | null> {
  const rows = await db.select<ThreadRow>(`SELECT ${COLS} FROM threads WHERE chat_id = $1 AND kind = 'main'`, [chatId]);
  return rows[0] ? mapThread(rows[0]) : null;
}

export async function insertThread(
  db: SqlDriver,
  input: {
    id: string;
    chatId: string;
    parentThreadId: string | null;
    kind: ThreadKind;
    anchorType: Thread['anchorType'];
    anchorMessageId: string | null;
    anchorStart: number | null;
    anchorEnd: number | null;
    anchorText: string | null;
    forkMessageId: string | null;
    title: string | null;
    depth: number;
    now: string;
  },
): Promise<Thread> {
  await db.execute(
    `INSERT INTO threads (
      id, chat_id, parent_thread_id, kind, anchor_type, anchor_message_id, anchor_start, anchor_end, anchor_text,
      fork_message_id, title, depth, last_activity_at, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13,$13)`,
    [
      input.id,
      input.chatId,
      input.parentThreadId,
      input.kind,
      input.anchorType,
      input.anchorMessageId,
      input.anchorStart,
      input.anchorEnd,
      input.anchorText,
      input.forkMessageId,
      input.title,
      input.depth,
      input.now,
    ],
  );
  const thread = await getThread(db, input.id);
  if (!thread) throw new Error('thread missing after insert');
  return thread;
}

export async function listThreadsByChat(db: SqlDriver, chatId: string): Promise<Thread[]> {
  const rows = await db.select<ThreadRow>(
    `SELECT ${COLS} FROM threads WHERE chat_id = $1 AND kind <> 'main' AND status <> 'archived' ORDER BY last_activity_at DESC`,
    [chatId],
  );
  return rows.map(mapThread);
}

export async function listThreadsByAnchor(db: SqlDriver, messageId: string): Promise<Thread[]> {
  const rows = await db.select<ThreadRow>(
    `SELECT ${COLS} FROM threads WHERE anchor_message_id = $1 AND status <> 'archived' ORDER BY last_activity_at DESC, created_at DESC`,
    [messageId],
  );
  return rows.map(mapThread);
}

export async function threadCounts(
  db: SqlDriver,
  messageIds: string[],
): Promise<Array<{ anchorMessageId: string; n: number; unread: number }>> {
  if (messageIds.length === 0) return [];
  const placeholders = messageIds.map((_, i) => `$${i + 1}`).join(',');
  const rows = await db.select<{ anchor_message_id: string; n: number; unread: number }>(
    `SELECT anchor_message_id, COUNT(*) AS n, SUM(unread_count > 0) AS unread
     FROM threads WHERE anchor_message_id IN (${placeholders}) AND status <> 'archived'
     GROUP BY anchor_message_id`,
    messageIds,
  );
  return rows.map((r) => ({ anchorMessageId: r.anchor_message_id, n: r.n, unread: r.unread }));
}

export async function updateThread(
  db: SqlDriver,
  id: string,
  patch: Partial<{
    title: string | null;
    status: Thread['status'];
    summary: string | null;
    summaryAt: string | null;
    replyCount: number;
    unreadCount: number;
    lastReadMessageId: string | null;
    anchorStart: number | null;
    anchorEnd: number | null;
    anchorText: string | null;
    now: string;
  }>,
): Promise<Thread> {
  const current = await getThread(db, id);
  if (!current) throw new Error(`thread not found: ${id}`);
  const now = patch.now ?? current.updatedAt;
  await db.execute(
    `UPDATE threads SET title=$2, status=$3, summary=$4, summary_at=$5, reply_count=$6, unread_count=$7,
     last_read_message_id=$8, anchor_start=$9, anchor_end=$10, anchor_text=$11, last_activity_at=$12, updated_at=$12
     WHERE id=$1`,
    [
      id,
      patch.title === undefined ? current.title : patch.title,
      patch.status ?? current.status,
      patch.summary === undefined ? current.summary : patch.summary,
      patch.summaryAt === undefined ? current.summaryAt : patch.summaryAt,
      patch.replyCount ?? current.replyCount,
      patch.unreadCount ?? current.unreadCount,
      patch.lastReadMessageId === undefined ? current.lastReadMessageId : patch.lastReadMessageId,
      patch.anchorStart === undefined ? current.anchorStart : patch.anchorStart,
      patch.anchorEnd === undefined ? current.anchorEnd : patch.anchorEnd,
      patch.anchorText === undefined ? current.anchorText : patch.anchorText,
      now,
    ],
  );
  const next = await getThread(db, id);
  if (!next) throw new Error('thread missing after update');
  return next;
}

export async function closedSummariesOn(
  db: SqlDriver,
  messageIds: string[],
  excludeThreadId: string,
): Promise<Array<{ id: string; summary: string }>> {
  if (messageIds.length === 0) return [];
  const placeholders = messageIds.map((_, i) => `$${i + 1}`).join(',');
  const rows = await db.select<{ id: string; summary: string }>(
    `SELECT id, summary FROM threads
     WHERE anchor_message_id IN (${placeholders}) AND status = 'closed' AND summary IS NOT NULL AND id <> $${messageIds.length + 1}`,
    [...messageIds, excludeThreadId],
  );
  return rows.filter((r) => r.summary.length > 0);
}
