import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import { ulid } from '../domain/ulid';

const EDGE_TYPES = new Set(['generalizes', 'special_case_of', 'used_in', 'same_idea_as', 'prerequisite_of']);

export interface MapConceptDraft {
  slug: string;
  label: string;
  edges?: Array<{ dst: string; type: string }>;
}

export function parseMapExtract(raw: string): { ok: true; concepts: MapConceptDraft[] } | { ok: false; reason: string } {
  try {
    const parsed = JSON.parse(raw) as { concepts?: unknown };
    if (!parsed || !Array.isArray(parsed.concepts)) return { ok: false, reason: 'concepts array missing' };
    const concepts: MapConceptDraft[] = [];
    for (const item of parsed.concepts) {
      if (!item || typeof item !== 'object') continue;
      const row = item as { slug?: unknown; label?: unknown; edges?: unknown };
      if (typeof row.slug !== 'string' || typeof row.label !== 'string') continue;
      const edges = Array.isArray(row.edges)
        ? row.edges.flatMap((edge) => {
            if (!edge || typeof edge !== 'object') return [];
            const typed = edge as { dst?: unknown; type?: unknown };
            if (typeof typed.dst !== 'string' || typeof typed.type !== 'string' || !EDGE_TYPES.has(typed.type)) return [];
            return [{ dst: typed.dst, type: typed.type }];
          })
        : [];
      concepts.push({ slug: row.slug, label: row.label, edges });
    }
    return { ok: true, concepts };
  } catch {
    return { ok: false, reason: 'invalid json' };
  }
}

/** Invalid model JSON is skipped. New concepts stay unverified until the learner confirms them. */
export async function applyMapExtract(
  ctx: CoreCtx,
  input: { mapId?: string; raw: string },
): Promise<{ mapId: string; created: number; skipped: boolean }> {
  const parsed = parseMapExtract(input.raw);
  const mapId = input.mapId ?? (await ensureMap(ctx, 'Extracted', 'extracted'));
  if (!parsed.ok) return { mapId, created: 0, skipped: true };
  const now = iso(ctx);
  let created = 0;
  const ids = new Map<string, string>();
  for (const concept of parsed.concepts) {
    const id = ulid();
    await ctx.db.execute(
      `INSERT INTO concepts (id, map_id, slug, label_json, definition_json, verification, created_at)
       VALUES ($1,$2,$3,$4,'{}','unverified',$5)
       ON CONFLICT(map_id, slug) DO UPDATE SET label_json = excluded.label_json`,
      [id, mapId, concept.slug, JSON.stringify({ en: concept.label }), now],
    );
    const stored = await ctx.db.select<{ id: string }>(
      `SELECT id FROM concepts WHERE map_id = $1 AND slug = $2`,
      [mapId, concept.slug],
    );
    if (stored[0]) ids.set(concept.slug, stored[0].id);
    created += 1;
  }
  for (const concept of parsed.concepts) {
    const src = ids.get(concept.slug);
    if (!src) continue;
    for (const edge of concept.edges ?? []) {
      const dst = ids.get(edge.dst);
      if (!dst || dst === src) continue;
      await ctx.db.execute(
        `INSERT INTO concept_edges (id, map_id, src_id, dst_id, type, verification, created_at)
         VALUES ($1,$2,$3,$4,$5,'unverified',$6)
         ON CONFLICT(src_id, dst_id, type) DO NOTHING`,
        [ulid(), mapId, src, dst, edge.type, now],
      );
    }
  }
  return { mapId, created, skipped: false };
}

export async function setConceptVerification(
  ctx: CoreCtx,
  conceptId: string,
  verification: 'verified' | 'rejected' | 'unverified',
): Promise<void> {
  await ctx.db.execute(`UPDATE concepts SET verification = $2 WHERE id = $1`, [conceptId, verification]);
}

export async function listConcepts(ctx: CoreCtx, mapId: string) {
  return ctx.db.select<{ id: string; slug: string; label_json: string; verification: string }>(
    `SELECT id, slug, label_json, verification FROM concepts WHERE map_id = $1 ORDER BY slug`,
    [mapId],
  );
}

export async function ensureSeedMap(ctx: CoreCtx): Promise<string> {
  const existing = await ctx.db.select<{ id: string }>(
    `SELECT id FROM concept_maps WHERE source = 'seed' AND domain = 'algebra' LIMIT 1`,
  );
  if (existing[0]) return existing[0].id;
  const mapId = await ensureMap(ctx, 'Algebra', 'seed', 'algebra');
  const now = iso(ctx);
  const slugs = [
    ['group', 'Group'],
    ['ring', 'Ring'],
    ['field', 'Field'],
  ] as const;
  const ids = new Map<string, string>();
  for (const [slug, label] of slugs) {
    const id = ulid();
    await ctx.db.execute(
      `INSERT INTO concepts (id, map_id, slug, label_json, verification, created_at)
       VALUES ($1,$2,$3,$4,'seed',$5)`,
      [id, mapId, slug, JSON.stringify({ en: label }), now],
    );
    ids.set(slug, id);
  }
  const ring = ids.get('ring');
  const group = ids.get('group');
  const field = ids.get('field');
  if (ring && group) {
    await ctx.db.execute(
      `INSERT INTO concept_edges (id, map_id, src_id, dst_id, type, verification, created_at) VALUES ($1,$2,$3,$4,'prerequisite_of','seed',$5)`,
      [ulid(), mapId, group, ring, now],
    );
  }
  if (field && ring) {
    await ctx.db.execute(
      `INSERT INTO concept_edges (id, map_id, src_id, dst_id, type, verification, created_at) VALUES ($1,$2,$3,$4,'special_case_of','seed',$5)`,
      [ulid(), mapId, field, ring, now],
    );
  }
  return mapId;
}

async function ensureMap(ctx: CoreCtx, title: string, source: 'seed' | 'extracted', domain = 'general'): Promise<string> {
  const id = ulid();
  await ctx.db.execute(
    `INSERT INTO concept_maps (id, title, domain, source, created_at) VALUES ($1,$2,$3,$4,$5)`,
    [id, title, domain, source, iso(ctx)],
  );
  return id;
}

export async function listMaps(ctx: CoreCtx) {
  return ctx.db.select<{ id: string; title: string; source: string }>(
    `SELECT id, title, source FROM concept_maps ORDER BY created_at`,
  );
}
