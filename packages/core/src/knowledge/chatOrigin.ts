import { z } from 'zod';
import type { SqlDriver } from '../db/sqlDriver';
import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import { createChat as insertChat } from '../db/repos/chatsRepo';
import { loadVisibleGraph } from './navigation';
import type {
  KnowledgeChatOrigin,
  KnowledgeChatOriginReadOptions,
  KnowledgeChatOriginReadResult,
  StartKnowledgeDiscussionInput,
  StartKnowledgeDiscussionResult,
} from './types';

/**
 * Durable Knowledge chat origins.
 *
 * One chat row stores at most one origin. The stored
 * value is a versioned JSON object. It names one card
 * or one connection in the chat project. The value
 * stays private to this module. Only the two exported
 * operations read or write it.
 *
 * Start checks the target in the current T14 visible
 * graph and creates the chat and the origin in one
 * transaction. A missing, invalid, foreign, or hidden
 * target starts no chat. A read returns unavailable
 * for a corrupt origin or a target that is no longer
 * visible in the chat project. A read returns none
 * for an ordinary chat. A corrupt card or connection
 * record throws, as other Knowledge reads do.
 */

const nonEmpty = z.string().min(1);

const cardOriginSchema = z
  .object({ kind: z.literal('card'), cardId: nonEmpty })
  .strict();

const connectionOriginSchema = z
  .object({ kind: z.literal('connection'), connectionId: nonEmpty })
  .strict();

const originInputSchema = z.discriminatedUnion('kind', [
  cardOriginSchema,
  connectionOriginSchema,
]);

const storedOriginSchema = z.discriminatedUnion('kind', [
  z
    .object({
      schemaVersion: z.literal(1),
      kind: z.literal('card'),
      cardId: nonEmpty,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(1),
      kind: z.literal('connection'),
      connectionId: nonEmpty,
    })
    .strict(),
]);

export function encodeKnowledgeChatOrigin(origin: KnowledgeChatOrigin): string {
  const result = originInputSchema.safeParse(origin);
  if (!result.success) throw new Error('Knowledge chat origin is invalid.');
  return result.data.kind === 'card'
    ? JSON.stringify({ schemaVersion: 1, kind: 'card', cardId: result.data.cardId })
    : JSON.stringify({
        schemaVersion: 1,
        kind: 'connection',
        connectionId: result.data.connectionId,
      });
}

export function decodeStoredKnowledgeChatOrigin(raw: string): KnowledgeChatOrigin | null {
  try {
    const result = storedOriginSchema.safeParse(JSON.parse(raw));
    if (!result.success) return null;
    return result.data.kind === 'card'
      ? { kind: 'card', cardId: result.data.cardId }
      : { kind: 'connection', connectionId: result.data.connectionId };
  } catch {
    return null;
  }
}

export async function writeKnowledgeChatOrigin(
  tx: SqlDriver,
  chatId: string,
  origin: KnowledgeChatOrigin,
): Promise<void> {
  const encoded = encodeKnowledgeChatOrigin(origin);
  const result = await tx.execute('UPDATE chats SET knowledge_origin_json = $2 WHERE id = $1', [
    chatId,
    encoded,
  ]);
  if (result.rowsAffected !== 1) throw new Error('Knowledge chat origin target chat is missing.');
}

type StoredChatOriginRow = Readonly<{
  projectId: string | null;
  knowledgeOriginJson: string | null;
}>;

export async function readStoredChatOrigin(
  db: SqlDriver,
  chatId: string,
): Promise<StoredChatOriginRow | null> {
  const rows = await db.select<StoredChatOriginRow>(
    'SELECT project_id AS projectId, knowledge_origin_json AS knowledgeOriginJson FROM chats WHERE id = $1',
    [chatId],
  );
  return rows[0] ?? null;
}

async function assertOriginVisible(
  db: SqlDriver,
  projectId: string,
  origin: KnowledgeChatOrigin,
  signal: AbortSignal | undefined,
): Promise<void> {
  signal?.throwIfAborted();
  const graph = await loadVisibleGraph(db, projectId, signal);
  const visible =
    origin.kind === 'card' ? graph.cardById.has(origin.cardId) : graph.connectionById.has(origin.connectionId);
  if (!visible) throw new Error('Knowledge discussion origin is unavailable.');
}

export async function startKnowledgeDiscussion(
  ctx: CoreCtx,
  input: StartKnowledgeDiscussionInput,
): Promise<StartKnowledgeDiscussionResult> {
  if (typeof input.projectId !== 'string' || input.projectId.length === 0) {
    throw new Error('Project ID must not be empty.');
  }
  input.signal?.throwIfAborted();
  encodeKnowledgeChatOrigin(input.origin);
  const now = iso(ctx);
  return ctx.db.transaction(async (tx) => {
    await assertOriginVisible(tx, input.projectId, input.origin, input.signal);
    const chat = await insertChat(tx, {
      projectId: input.projectId,
      title: input.title,
      now,
    });
    if (!chat.mainThreadId) throw new Error('chat missing after insert');
    await writeKnowledgeChatOrigin(tx, chat.id, input.origin);
    return { chatId: chat.id, mainThreadId: chat.mainThreadId };
  });
}

export async function getKnowledgeChatOrigin(
  db: SqlDriver,
  chatId: string,
  options?: KnowledgeChatOriginReadOptions,
): Promise<KnowledgeChatOriginReadResult> {
  if (typeof chatId !== 'string' || chatId.length === 0) {
    throw new Error('Chat ID must not be empty.');
  }
  const signal = options?.signal;
  signal?.throwIfAborted();
  const row = await readStoredChatOrigin(db, chatId);
  if (!row) return { status: 'unavailable' };
  if (row.knowledgeOriginJson === null) return { status: 'none' };
  const origin = decodeStoredKnowledgeChatOrigin(row.knowledgeOriginJson);
  if (!origin || row.projectId === null) return { status: 'unavailable' };
  signal?.throwIfAborted();
  const graph = await loadVisibleGraph(db, row.projectId, signal);
  const visible =
    origin.kind === 'card' ? graph.cardById.has(origin.cardId) : graph.connectionById.has(origin.connectionId);
  if (!visible) return { status: 'unavailable' };
  return { status: 'available', origin };
}
