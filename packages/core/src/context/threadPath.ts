import type { Message } from '../domain/types';
import { mapMessage, type MessageRow } from '../db/repos/rows';
import type { SqlDriver } from '../db/sqlDriver';

/** One database read, including over Tauri IPC; UNION and seen guard malformed cycles. */
export async function ancestorPath(db: SqlDriver, startId: string | null, includeRemoved = false): Promise<Message[]> {
  if (!startId) return [];
  const rows = await db.select<MessageRow>(`WITH RECURSIVE ancestors AS (
    SELECT * FROM messages WHERE id=$1
    UNION SELECT m.* FROM messages m JOIN ancestors a ON m.id=a.parent_id
  ) SELECT * FROM ancestors`, [startId]);
  const messages = new Map(rows.map((row) => [row.id, mapMessage(row)]));
  const out: Message[] = [];
  const seen = new Set<string>();
  let cursor: string | null = startId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const message = messages.get(cursor);
    if (!message) break;
    if (message.kind === 'dialogue' && (includeRemoved || !message.deletedAt && !message.excludedFromContext) && (message.status === 'complete' || message.status === 'stopped')) out.push(message);
    cursor = message.parentId;
  }
  return out.reverse();
}
