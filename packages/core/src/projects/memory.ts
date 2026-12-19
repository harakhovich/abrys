import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import { ulid } from '../domain/ulid';

export interface MemoryItem {
  id: string;
  kind: 'goal' | 'preference' | 'fact' | 'covered';
  content: string;
  status: 'suggested' | 'active' | 'archived';
}

/** Pull "Remember that …" sentences into suggested project memory. Originals stay in the chat. */
export async function extractMemory(
  ctx: CoreCtx,
  input: { projectId: string | null; transcript: string },
): Promise<MemoryItem[]> {
  const found = [...input.transcript.matchAll(/Remember that ([^.]{1,280})/gi)];
  const created: MemoryItem[] = [];
  const now = iso(ctx);
  for (const match of found) {
    const content = (match[1] ?? '').trim().slice(0, 300);
    if (!content) continue;
    const id = ulid();
    await ctx.db.execute(
      `INSERT INTO project_memory (id, project_id, kind, content, origin, status, created_at, updated_at)
       VALUES ($1,$2,'fact',$3,'compaction','suggested',$4,$4)`,
      [id, input.projectId, content, now],
    );
    created.push({ id, kind: 'fact', content, status: 'suggested' });
  }
  return created;
}

export async function confirmMemory(ctx: CoreCtx, id: string): Promise<void> {
  await ctx.db.execute(`UPDATE project_memory SET status = 'active', updated_at = $2 WHERE id = $1`, [id, iso(ctx)]);
}

export async function listMemory(ctx: CoreCtx, projectId: string | null): Promise<MemoryItem[]> {
  const rows = await ctx.db.select<{ id: string; kind: MemoryItem['kind']; content: string; status: MemoryItem['status'] }>(
    `SELECT id, kind, content, status FROM project_memory WHERE project_id IS $1 ORDER BY created_at`,
    [projectId],
  );
  return rows;
}
