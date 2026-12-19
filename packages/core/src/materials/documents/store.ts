import type { CoreCtx } from '../../ctx';
import { iso } from '../../ctx';
import { ulid } from '../../domain/ulid';
import { createKnowledgeNote } from '../knowledgeNote';
import { DocumentGenerationError, type ChapterSummary, type DocumentArtifact, type DocumentPart, type DocumentPoint, type DocumentState, type SourcePositions } from './types';

export async function getConversationDocument(ctx: CoreCtx, chatId: string): Promise<DocumentState | null> {
  const rows = await ctx.db.select<{ id: string; chat_id: string; title: string; purpose: string | null; last_part_id: string | null;
    positions_json: string; summary_json: string; generation: number; rebuild: number }>('SELECT * FROM conversation_documents WHERE chat_id=$1', [chatId]);
  const row = rows[0];
  return row ? { id: row.id, chatId: row.chat_id, title: row.title, purpose: row.purpose, lastPartId: row.last_part_id,
    positions: JSON.parse(row.positions_json) as SourcePositions, summary: JSON.parse(row.summary_json) as ChapterSummary,
    generation: row.generation, rebuild: Boolean(row.rebuild) } : null;
}

export async function listConversationDocumentParts(ctx: CoreCtx, chatId: string): Promise<DocumentPart[]> {
  const rows = await ctx.db.select<{ id: string; document_id: string; part_no: number; previous_part_id: string | null; material_id: string;
    status: 'active' | 'outdated'; title: string; body: string }>(`SELECT p.*, pages.text AS body FROM conversation_document_parts p
    JOIN conversation_documents d ON d.id=p.document_id JOIN materials m ON m.id=p.material_id
    JOIN pages ON pages.material_id=m.id AND pages.page_no=1 WHERE d.chat_id=$1 AND p.status<>'deleted' ORDER BY p.part_no`, [chatId]);
  const parts: DocumentPart[] = [];
  for (const row of rows) {
    const artifacts = await ctx.db.select<{ id: string; format: 'markdown' | 'pdf'; storage_ref: string | null; error: string | null }>(
      'SELECT * FROM conversation_document_artifacts WHERE part_id=$1 ORDER BY format', [row.id]);
    parts.push({ id: row.id, documentId: row.document_id, chatId, partNumber: row.part_no, previousPartId: row.previous_part_id,
      materialId: row.material_id, status: row.status, title: row.title, body: row.body,
      artifacts: artifacts.map((a): DocumentArtifact => ({ id: a.id, format: a.format, storageRef: a.storage_ref, error: a.error })) });
  }
  return parts;
}

export async function getConversationArtifact(ctx: CoreCtx, artifactId: string): Promise<{ part: DocumentPart; artifact: DocumentArtifact } | null> {
  const rows = await ctx.db.select<{ chat_id: string }>(`SELECT d.chat_id FROM conversation_document_artifacts a
    JOIN conversation_document_parts p ON p.id=a.part_id JOIN conversation_documents d ON d.id=p.document_id WHERE a.id=$1`, [artifactId]);
  if (!rows[0]) return null;
  for (const part of await listConversationDocumentParts(ctx, rows[0].chat_id)) {
    const artifact = part.artifacts.find((a) => a.id === artifactId);
    if (artifact) return { part, artifact };
  }
  return null;
}

export async function saveDocumentPart(ctx: CoreCtx, input: {
  documentId: string; partNumber: number; previousPartId: string | null; projectId: string | null; chatId: string;
  title: string; body: string; summary: ChapterSummary; positions: SourcePositions; points: DocumentPoint[];
}): Promise<string> {
  const id = ulid();
  const material = await createKnowledgeNote(ctx, { projectId: input.projectId, chatId: input.chatId, title: input.title, body: input.body });
  await ctx.db.execute(`INSERT INTO conversation_document_parts (id,document_id,part_no,previous_part_id,material_id,summary_json,positions_json,points_json,title,created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id, input.documentId, input.partNumber, input.previousPartId, material.id,
    JSON.stringify(input.summary), JSON.stringify(input.positions), JSON.stringify(input.points), input.title, iso(ctx)]);
  for (const format of ['markdown', 'pdf']) await ctx.db.execute(
    'INSERT INTO conversation_document_artifacts (id,part_id,format,storage_ref) VALUES ($1,$2,$3,$4)',
    [ulid(), id, format, format === 'markdown' ? material.id : null]);
  return id;
}

/** Called inside the material deletion transaction, also when deletion comes from project materials. */
export async function detachDocumentMaterial(ctx: CoreCtx, materialId: string): Promise<string[]> {
  const rows = await ctx.db.select<{ id: string; document_id: string; part_no: number; status: string }>(
    'SELECT * FROM conversation_document_parts WHERE material_id=$1', [materialId]);
  const part = rows[0];
  if (!part) return [];
  const artifacts = await ctx.db.select<{ storage_ref: string | null }>("SELECT storage_ref FROM conversation_document_artifacts WHERE part_id=$1 AND format='pdf'", [part.id]);
  await ctx.db.execute("UPDATE conversation_document_parts SET status='deleted',summary_json='{}' WHERE id=$1", [part.id]);
  await ctx.db.execute('DELETE FROM conversation_document_artifacts WHERE part_id=$1', [part.id]);
  if (part.status === 'active') {
    await ctx.db.execute("UPDATE conversation_document_parts SET status='outdated' WHERE document_id=$1 AND part_no>$2 AND status='active'", [part.document_id, part.part_no]);
    const previous = await ctx.db.select<{ id: string; summary_json: string; positions_json: string }>(
      "SELECT * FROM conversation_document_parts WHERE document_id=$1 AND status='active' AND part_no<$2 ORDER BY part_no DESC LIMIT 1", [part.document_id, part.part_no]);
    await ctx.db.execute(`UPDATE conversation_documents SET last_part_id=$2,summary_json=$3,positions_json=$4,rebuild=1,generation=generation+1 WHERE id=$1`,
      [part.document_id, previous[0]?.id ?? null, previous[0]?.summary_json ?? '{"discussed":"","recorded":""}', previous[0]?.positions_json ?? '{}']);
  }
  return artifacts.flatMap((a) => a.storage_ref ? [a.storage_ref] : []);
}

export async function deleteConversationDocumentPart(ctx: CoreCtx, partId: string): Promise<void> {
  const refs = await ctx.db.transaction(async (db) => {
    const tx = { ...ctx, db };
    const rows = await db.select<{ material_id: string | null }>('SELECT material_id FROM conversation_document_parts WHERE id=$1', [partId]);
    const materialId = rows[0]?.material_id;
    if (!materialId) return [];
    const refs = await detachDocumentMaterial(tx, materialId);
    await db.execute('DELETE FROM materials WHERE id=$1', [materialId]);
    return refs;
  });
  for (const ref of refs) await ctx.files.remove(ref);
}

/** Export is retryable, uses saved Markdown, and never invokes a language model. */
export async function exportConversationDocumentPdf(ctx: CoreCtx, artifactId: string, render: (markdown: string, title: string) => Promise<Uint8Array>): Promise<void> {
  const result = await getConversationArtifact(ctx, artifactId);
  if (!result || result.artifact.format !== 'pdf') throw new DocumentGenerationError('pdf', 'artifact unavailable');
  const previous = result.artifact.storageRef;
  const ref = `document-pdf-${ulid()}`;
  try {
    const bytes = await render(result.part.body, result.part.title);
    await ctx.files.write(ref, bytes);
    const updated = await ctx.db.execute(`UPDATE conversation_document_artifacts SET storage_ref=$2,error=NULL WHERE id=$1 AND storage_ref IS $4
      AND EXISTS (SELECT 1 FROM conversation_document_parts p JOIN pages ON pages.material_id=p.material_id
        WHERE p.id=part_id AND p.status<>'deleted' AND pages.page_no=1 AND pages.text=$3)`, [artifactId, ref, result.part.body, previous]);
    if (!updated.rowsAffected) {
      const current = await getConversationArtifact(ctx, artifactId);
      if (!current?.artifact.storageRef) throw new Error('artifact changed during export');
      await ctx.files.remove(ref);
      return;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await ctx.files.remove(ref).catch(() => undefined);
    await ctx.db.execute('UPDATE conversation_document_artifacts SET error=$2 WHERE id=$1 AND storage_ref IS $3', [artifactId, message, previous]);
    throw new DocumentGenerationError('pdf', message);
  }
  if (previous) await ctx.files.remove(previous).catch(() => undefined);
}
