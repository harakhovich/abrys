import type { Message, MessageKind, MessageRole, MessageStatus, StyleOp } from '../../domain/types';
import type { SqlDriver } from '../sqlDriver';
import { mapMessage, type MessageRow } from './rows';

export async function getMessage(db: SqlDriver, id: string): Promise<Message | null> {
  const rows = await db.select<MessageRow>('SELECT * FROM messages WHERE id = $1', [id]);
  return rows[0] ? mapMessage(rows[0]) : null;
}

export async function insertMessage(
  db: SqlDriver,
  input: {
    id: string;
    threadId: string;
    parentId: string | null;
    role: MessageRole;
    content: string;
    kind?: MessageKind;
    metadata?: Record<string, unknown>;
    status?: MessageStatus;
    versionOf?: string | null;
    editOf?: string | null;
    styleOp?: StyleOp | null;
    pinnedContext?: boolean;
    now: string;
  },
): Promise<Message> {
  await db.execute(
    `INSERT INTO messages (id, thread_id, parent_id, role, content, status, version_of, edit_of, style_op, pinned_context, created_at, kind, metadata_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      input.id,
      input.threadId,
      input.parentId,
      input.role,
      input.content,
      input.status ?? 'complete',
      input.versionOf ?? null,
      input.editOf ?? null,
      input.styleOp ?? null,
      input.pinnedContext ? 1 : 0,
      input.now,
      input.kind ?? 'dialogue',
      JSON.stringify(input.metadata ?? {}),
    ],
  );
  const message = await getMessage(db, input.id);
  if (!message) throw new Error('message missing after insert');
  return message;
}

export async function updateMessage(
  db: SqlDriver,
  id: string,
  patch: Partial<Pick<Message, 'content' | 'status' | 'error' | 'providerId' | 'model' | 'promptTokens' | 'completionTokens' | 'cachedTokens' | 'isActiveVersion' | 'pinnedContext' | 'metadata' | 'excludedFromContext' | 'deletedAt'>>,
): Promise<void> {
  const columns = {
    content: 'content', status: 'status', error: 'error', providerId: 'provider_id', model: 'model',
    promptTokens: 'prompt_tokens', completionTokens: 'completion_tokens', cachedTokens: 'cached_tokens',
    isActiveVersion: 'is_active_version', pinnedContext: 'pinned_context', metadata: 'metadata_json',
    excludedFromContext: 'excluded_from_context', deletedAt: 'deleted_at',
  } as const;
  const assignments: string[] = [];
  const params: import('../sqlDriver').SqlValue[] = [id];
  for (const key of Object.keys(patch) as Array<keyof typeof patch>) {
    const value = patch[key];
    if (value === undefined) continue;
    params.push(typeof value === 'boolean' ? Number(value) : value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
    assignments.push(`${columns[key]}=$${params.length}`);
  }
  if (!assignments.length) return;
  const result = await db.execute(`UPDATE messages SET ${assignments.join(',')} WHERE id=$1`, params);
  if (!result.rowsAffected) throw new Error(`message not found: ${id}`);
}

export async function listMessages(db: SqlDriver, threadId: string): Promise<Message[]> {
  const rows = await db.select<MessageRow>(
    'SELECT * FROM messages WHERE thread_id = $1 ORDER BY history_seq',
    [threadId],
  );
  return rows.map(mapMessage);
}

export async function lastActiveMessage(db: SqlDriver, threadId: string): Promise<Message | null> {
  const rows = await db.select<MessageRow>(
    `SELECT * FROM messages WHERE thread_id = $1 AND kind = 'dialogue' AND deleted_at IS NULL AND is_active_version = 1 AND status IN ('complete','stopped','error')
     ORDER BY history_seq DESC LIMIT 1`,
    [threadId],
  );
  return rows[0] ? mapMessage(rows[0]) : null;
}

export async function versionSiblings(db: SqlDriver, message: Message): Promise<Message[]> {
  const root = message.versionOf ?? message.id;
  const rows = await db.select<MessageRow>(
    'SELECT * FROM messages WHERE id = $1 OR version_of = $1 ORDER BY created_at, id',
    [root],
  );
  return rows.map(mapMessage);
}

export async function recoverStreaming(db: SqlDriver): Promise<number> {
  const result = await db.execute(`UPDATE messages SET status = 'stopped' WHERE kind = 'dialogue' AND status = 'streaming'`);
  return result.rowsAffected;
}
