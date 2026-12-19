import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import { insertChunk, insertMaterial } from '../db/repos/materialsRepo';
import { ulid } from '../domain/ulid';
import { countTokens } from '../context/tokens';

/** A knowledge note is a material the project can search, not a deleted chat. */
export async function createKnowledgeNote(
  ctx: CoreCtx,
  input: { projectId: string | null; title: string; body: string; chatId?: string | null },
): Promise<{ id: string }> {
  const now = iso(ctx);
  const id = ulid();
  await insertMaterial(ctx.db, {
    id,
    projectId: input.projectId,
    kind: 'knowledge_note',
    title: input.title,
    status: 'ready',
    now,
  });
  if (input.chatId) {
    await ctx.db.execute(`UPDATE materials SET chat_id = $2, origin_chat_id = $2, updated_at = $3 WHERE id = $1`, [
      id,
      input.chatId,
      now,
    ]);
  }
  await ctx.db.execute(`INSERT INTO pages (material_id, page_no, text) VALUES ($1,1,$2)`, [id, input.body]);
  await insertChunk(ctx.db, {
    materialId: id,
    projectId: input.projectId,
    ord: 0,
    text: input.body,
    tokenCount: countTokens(input.body),
  });
  return { id };
}
