import type { Chat } from '../../domain/types';
import { ulid } from '../../domain/ulid';
import type { SqlDriver } from '../sqlDriver';
import { mapChat, type ChatRow } from './rows';

export async function createChat(
  db: SqlDriver,
  input: { projectId?: string | null; title?: string; sourceMaterialId?: string; now: string },
): Promise<Chat> {
  const id = ulid();
  const threadId = ulid();
  const title = input.title ?? '';
  await db.transaction(async (tx) => {
    await tx.execute(
      `INSERT INTO chats (id, project_id, title, title_source, last_activity_at, created_at, updated_at,source_material_id)
       VALUES ($1,$2,$3,$4,$5,$5,$5,$6)`,
      [
        id,
        input.projectId ?? null,
        title,
        input.title && !input.sourceMaterialId ? 'user' : 'auto',
        input.now,
        input.sourceMaterialId ?? null,
      ],
    );
    await tx.execute(
      `INSERT INTO threads (id, chat_id, kind, depth, last_activity_at, created_at, updated_at)
       VALUES ($1,$2,'main',0,$3,$3,$3)`,
      [threadId, id, input.now],
    );
  });
  const chat = await getChat(db, id);
  if (!chat) throw new Error('chat missing after insert');
  return { ...chat, mainThreadId: threadId };
}

const UNREAD_COUNT = `COALESCE((
  SELECT COUNT(*) FROM threads t
  WHERE t.chat_id = c.id
    AND t.kind <> 'main'
    AND t.unread_count > 0
    AND t.last_activity_at >= COALESCE(c.last_read_at, c.created_at)
), 0) AS unread_count`;

export async function getChat(db: SqlDriver, id: string): Promise<Chat | null> {
  const rows = await db.select<ChatRow>(`SELECT c.*, ${UNREAD_COUNT} FROM chats c WHERE c.id = $1`, [id]);
  return rows[0] ? mapChat(rows[0]) : null;
}

export async function listChats(db: SqlDriver, projectId?: string | null): Promise<Chat[]> {
  const rows =
    projectId === undefined
      ? await db.select<ChatRow>(
          `SELECT c.*, ${UNREAD_COUNT} FROM chats c WHERE c.archived = 0
           ORDER BY c.pinned DESC, c.last_activity_at DESC`,
        )
      : await db.select<ChatRow>(
          `SELECT c.*, ${UNREAD_COUNT} FROM chats c
           WHERE c.archived = 0 AND c.project_id IS $1
           ORDER BY c.pinned DESC, c.last_activity_at DESC`,
          [projectId],
        );
  return rows.map(mapChat);
}

export async function updateChat(
  db: SqlDriver,
  id: string,
  patch: Partial<Pick<Chat, 'title' | 'titleSource' | 'pinned' | 'archived' | 'modelOverride'>> & { now: string },
): Promise<Chat> {
  const current = await getChat(db, id);
  if (!current) throw new Error(`chat not found: ${id}`);
  await db.execute(
    `UPDATE chats SET title=$2, title_source=$3, pinned=$4, archived=$5, model_override=$6, updated_at=$7, last_activity_at=$7 WHERE id=$1`,
    [
      id,
      patch.title ?? current.title,
      patch.titleSource ?? current.titleSource,
      (patch.pinned ?? current.pinned) ? 1 : 0,
      (patch.archived ?? current.archived) ? 1 : 0,
      patch.modelOverride === undefined ? current.modelOverride : patch.modelOverride,
      patch.now,
    ],
  );
  const next = await getChat(db, id);
  if (!next) throw new Error('chat missing after update');
  return next;
}

export async function touchChat(db: SqlDriver, id: string, now: string): Promise<void> {
  await db.execute('UPDATE chats SET last_activity_at=$2, updated_at=$2 WHERE id=$1', [id, now]);
}

export async function readChatTitleCandidate(db: SqlDriver, id: string) {
  const [candidate] = await db.select<{ title: string; projectId: string | null; question: string; answer: string }>(
    `SELECT c.title, c.project_id AS projectId, q.content AS question, a.content AS answer
     FROM chats c JOIN threads t ON t.chat_id=c.id AND t.kind='main'
     JOIN messages q ON q.thread_id=t.id AND q.kind='dialogue' AND q.role='user'
       AND q.is_active_version=1 AND q.deleted_at IS NULL
     JOIN messages a ON a.thread_id=t.id AND a.parent_id=q.id AND a.kind='dialogue'
       AND a.role='assistant' AND a.status='complete' AND a.error IS NULL
       AND a.is_active_version=1 AND a.deleted_at IS NULL AND trim(a.content)<>''
     WHERE c.id=$1 AND c.title_source='auto' AND c.source_material_id IS NULL
     ORDER BY q.history_seq LIMIT 1`,
    [id],
  );
  return candidate;
}

export async function replaceAutomaticTitle(db: SqlDriver, id: string, previous: string, next: string) {
  const { rowsAffected } = await db.execute(
    "UPDATE chats SET title=$3 WHERE id=$1 AND title=$2 AND title_source='auto' AND source_material_id IS NULL",
    [id, previous, next],
  );
  return rowsAffected > 0;
}

export async function syncAutomaticBookChatTitles(db: SqlDriver, materialId: string, title: string) {
  await db.execute(
    `UPDATE chats SET title=$2 WHERE source_material_id=$1 AND title_source='auto'
     AND project_id=(SELECT project_id FROM materials WHERE id=$1)`,
    [materialId, title],
  );
}
