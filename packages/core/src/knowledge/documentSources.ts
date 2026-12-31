import { mapMessage, type MessageRow } from '../db/repos/rows';
import type { SqlDriver } from '../db/sqlDriver';
import { sha256Hex } from '../domain/ulid';
import { authorizeKnowledgeDocumentAnchor } from './materialScope';
import {
  isEligibleDialogue, isValidKnowledgeMessageSpan, knowledgeMessageVersion, type KnowledgeSource, type KnowledgeSourceOptions,
} from './sources';
import type { KnowledgeSourceRef } from './types';

type DocumentMessageRow = MessageRow & Readonly<{ materialId: string }>;
type MessageRef = Extract<KnowledgeSourceRef, { kind: 'message' }>;

const documentQuery = `SELECT m.*, t.anchor_material_id AS materialId
  FROM messages m JOIN threads t ON t.id = m.thread_id
  JOIN materials b ON b.id = t.anchor_material_id AND b.project_id = t.document_project_id
  WHERE t.document_project_id = $1 AND t.chat_id IS NULL AND t.anchor_type = 'document'
  AND m.role = 'user' AND m.kind = 'dialogue' AND m.is_active_version = 1
  AND m.deleted_at IS NULL AND m.excluded_from_context = 0 AND m.status IN ('complete', 'stopped')`;

async function bookThread(
  db: SqlDriver, projectId: string, materialId: string, threadId: string, options?: KnowledgeSourceOptions,
): Promise<string | null> {
  const ranges = await authorizeKnowledgeDocumentAnchor(db, projectId, materialId, threadId, options?.signal);
  if (!ranges) return null;
  return JSON.stringify(ranges.map(({ version, page, span }) => [version, page, span]));
}

async function makeSource(row: DocumentMessageRow, threadProof: string, requested?: MessageRef): Promise<KnowledgeSource | null> {
  const message = mapMessage(row);
  if (!isEligibleDialogue(message) || message.role !== 'user') return null;
  const version = await sha256Hex(new TextEncoder().encode(JSON.stringify([
    await knowledgeMessageVersion(message), row.materialId, threadProof,
  ])));
  if (requested && requested.version !== version) return null;
  const span = requested?.span;
  if (span && !isValidKnowledgeMessageSpan(span, message.content.length)) return null;
  return {
    ref: { kind: 'message', chatId: null, documentMaterialId: row.materialId, threadId: message.threadId,
      messageId: message.id, version, ...(span ? { span } : {}) },
    sourceKey: message.id, streamKey: message.threadId, role: message.role,
    text: span ? message.content.slice(span.start, span.end) : message.content,
    createdAt: message.createdAt, sequence: message.historySeq,
  };
}

/** Read user-authored discussion turns only. Historical assistant context has no scope proof. */
export async function listAuthorizedDocumentMessages(
  db: SqlDriver, projectId: string, options?: KnowledgeSourceOptions,
): Promise<readonly KnowledgeSource[]> {
  const threads = await db.select<{ id: string; materialId: string }>(
    `SELECT t.id, t.anchor_material_id AS materialId FROM threads t
     JOIN materials b ON b.id = t.anchor_material_id AND b.project_id = t.document_project_id
     WHERE t.document_project_id = $1 AND t.chat_id IS NULL AND t.anchor_type = 'document'
     ORDER BY t.created_at, t.id`, [projectId],
  );
  const sources: KnowledgeSource[] = [];
  for (const { id, materialId } of threads) {
    options?.signal?.throwIfAborted();
    const proof = await bookThread(db, projectId, materialId, id, options);
    if (!proof) continue;
    const rows = await db.select<DocumentMessageRow>(
      documentQuery + ' AND t.id = $2 ORDER BY m.history_seq', [projectId, id],
    );
    for (const row of rows) {
      options?.signal?.throwIfAborted();
      const source = await makeSource(row, proof);
      if (source) sources.push(source);
    }
  }
  return sources;
}

export async function resolveAuthorizedDocumentMessage(
  db: SqlDriver, projectId: string, ref: MessageRef, options?: KnowledgeSourceOptions,
): Promise<KnowledgeSource | null> {
  if (ref.chatId !== null || !ref.documentMaterialId) return null;
  options?.signal?.throwIfAborted();
  const proof = await bookThread(db, projectId, ref.documentMaterialId, ref.threadId, options);
  if (!proof) return null;
  const [row] = await db.select<DocumentMessageRow>(
    documentQuery + ' AND t.id = $2 AND m.id = $3 AND t.anchor_material_id = $4',
    [projectId, ref.threadId, ref.messageId, ref.documentMaterialId],
  );
  return row ? makeSource(row, proof, ref) : null;
}

export async function hasBookConversations(db: SqlDriver, projectId: string): Promise<boolean> {
  const rows = await db.select<{ any: number }>(
    `SELECT 1 AS any FROM messages m JOIN threads t ON t.id = m.thread_id
     LEFT JOIN chats c ON c.id = t.chat_id
     WHERE (t.document_project_id = $1 OR (c.project_id = $1 AND c.source_material_id IS NOT NULL))
     AND m.kind = 'dialogue' AND m.deleted_at IS NULL AND m.excluded_from_context = 0 LIMIT 1`,
    [projectId],
  );
  return rows.length > 0;
}
