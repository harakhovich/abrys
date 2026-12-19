import type { EmbeddingProvider } from '../llm/types';
import type { CoreCtx } from '../ctx';
import { HashEmbedding } from '../llm/hashEmbedding';
import { decodeVec, encodeVec, knn } from './vectors';

export interface SearchHit {
  chunkId: number;
  materialId: string;
  title: string;
  version: string | null;
  text: string;
  pageStart: number;
  pageEnd: number;
  score: number;
  sources: Array<'fts' | 'vec'>;
}

export type SemanticSearchResult =
  | { status: 'ok'; hits: SearchHit[] }
  | { status: 'semantic_unavailable'; hits: [] }
  | { status: 'search_failed'; hits: [] };

const RRF_K = 60;

export type ExplicitHybridSearchResult =
  | { status: 'ok'; hits: SearchHit[]; retrieval: 'hybrid' }
  | { status: 'semantic_unavailable'; hits: [] }
  | { status: 'search_failed'; hits: [] };

type HybridSearchInput = {
  query: string;
  projectId: string | null;
  k?: number;
  materialId?: string;
  signal?: AbortSignal;
  embedder?: EmbeddingProvider | null;
};

export function hybridSearch(ctx: CoreCtx, input: HybridSearchInput & { mode?: 'keyword' }): Promise<{ hits: SearchHit[]; retrieval: 'hybrid' | 'fts-only' }>;
export async function hybridSearch(
  ctx: CoreCtx,
  input: HybridSearchInput & { mode?: 'keyword' },
): Promise<{ hits: SearchHit[]; retrieval: 'hybrid' | 'fts-only' }> {
  const k = input.k ?? 8;
  if (input.mode === 'keyword') {
    return { hits: await keywordSearch(ctx, input, k), retrieval: 'fts-only' };
  }
  const fts = await ftsSearch(ctx, input.query, input.projectId, input.materialId ?? null);
  const embedder = input.embedder === undefined ? await ctx.providers.embedding().catch(() => null) : input.embedder;
  const vec = embedder ? await vectorSearch(ctx, input.projectId, embedder, input).catch(() => []) : [];
  input.signal?.throwIfAborted();
  const { scores, ranked } = combineRanks(fts, vec, k);
  const hits = await hydrateHits(ctx, ranked.map(([chunkId]) => chunkId), input.projectId, input.materialId ?? null, scores, input.signal);
  return { hits, retrieval: vec.length ? 'hybrid' : 'fts-only' };
}

/**
 * Explicit hybrid search requires a compatible vector index. It deliberately
 * does not fall back to keyword search: callers can let the model choose that
 * mode when semantic retrieval is unavailable.
 */
export async function explicitHybridSearch(
  ctx: CoreCtx,
  input: {
    query: string;
    projectId: string | null;
    k?: number;
    materialId?: string;
    signal?: AbortSignal;
    embedder?: EmbeddingProvider | null;
  },
): Promise<ExplicitHybridSearchResult> {
  input.signal?.throwIfAborted();
  const k = input.k ?? 8;
  if (k < 1) return { status: 'ok', hits: [], retrieval: 'hybrid' };

  let embedder: EmbeddingProvider | null;
  try {
    embedder = input.embedder === undefined ? await ctx.providers.embedding() : input.embedder;
  } catch {
    input.signal?.throwIfAborted();
    return { status: 'search_failed', hits: [] };
  }
  input.signal?.throwIfAborted();
  if (!embedder) return { status: 'semantic_unavailable', hits: [] };

  try {
    const vectors = await vectorSearchDetailed(ctx, input.projectId, embedder, input, 40);
    input.signal?.throwIfAborted();
    if (vectors.status === 'unavailable') return { status: 'semantic_unavailable', hits: [] };
    if (vectors.status === 'invalid') return { status: 'search_failed', hits: [] };
    const fts = await keywordSearchRanked(ctx, input, 40);
    input.signal?.throwIfAborted();
    const { scores, ranked } = combineRanks(fts, vectors.hits, k);
    return {
      status: 'ok',
      hits: await hydrateHits(ctx, ranked.map(([chunkId]) => chunkId), input.projectId, input.materialId ?? null, scores, input.signal),
      retrieval: 'hybrid',
    };
  } catch {
    input.signal?.throwIfAborted();
    return { status: 'search_failed', hits: [] };
  }
}

function combineRanks(
  fts: Array<{ id: number }>,
  vectors: ReturnType<typeof knn>,
  k: number,
) {
  const scores = new Map<number, { score: number; sources: Array<'fts' | 'vec'> }>();
  const add = (chunkId: number, rank: number, source: 'fts' | 'vec') => {
    const current = scores.get(chunkId) ?? { score: 0, sources: [] };
    current.score += 1 / (RRF_K + rank);
    if (!current.sources.includes(source)) current.sources.push(source);
    scores.set(chunkId, current);
  };
  fts.forEach((row, index) => add(row.id, index + 1, 'fts'));
  vectors.forEach((row) => add(row.chunkId, row.rank, 'vec'));
  const ranked = [...scores.entries()]
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, k);
  return { scores, ranked };
}

/**
 * Search only vectors from the configured embedding space. Unlike hybridSearch,
 * this deliberately does not consult FTS and reports whether semantic search
 * could not be attempted separately from an embedding failure.
 */
export async function semanticSearch(
  ctx: CoreCtx,
  input: {
    query: string;
    projectId: string | null;
    k?: number;
    materialId?: string;
    signal?: AbortSignal;
  },
): Promise<SemanticSearchResult> {
  input.signal?.throwIfAborted();
  const k = input.k ?? 8;
  if (k < 1) return { status: 'ok', hits: [] };

  let embedder: EmbeddingProvider | null;
  try {
    embedder = await ctx.providers.embedding();
  } catch {
    input.signal?.throwIfAborted();
    return { status: 'search_failed', hits: [] };
  }
  input.signal?.throwIfAborted();
  if (!embedder) return { status: 'semantic_unavailable', hits: [] };

  try {
    const result = await vectorSearchDetailed(ctx, input.projectId, embedder, { query: input.query, materialId: input.materialId, signal: input.signal }, k);
    input.signal?.throwIfAborted();
    if (result.status === 'unavailable') return { status: 'semantic_unavailable', hits: [] };
    if (result.status === 'invalid') return { status: 'search_failed', hits: [] };
    const scores = new Map(result.hits.map((hit) => [hit.chunkId, { score: hit.score, sources: ['vec' as const] }]));
    return { status: 'ok', hits: await hydrateHits(ctx, result.hits.map((hit) => hit.chunkId), input.projectId, input.materialId ?? null, scores, input.signal) };
  } catch {
    input.signal?.throwIfAborted();
    return { status: 'search_failed', hits: [] };
  }
}

async function keywordSearch(
  ctx: CoreCtx,
  input: { query: string; projectId: string | null; materialId?: string; signal?: AbortSignal },
  k: number,
) {
  const best = await keywordSearchRanked(ctx, input, k);
  const scores = new Map(best.map((entry) => [entry.id, { score: entry.matches, sources: ['fts' as const] }]));
  return hydrateHits(ctx, best.map((entry) => entry.id), input.projectId, input.materialId ?? null, scores, input.signal);
}

async function keywordSearchRanked(
  ctx: CoreCtx,
  input: { query: string; projectId: string | null; materialId?: string; signal?: AbortSignal },
  k: number,
) {
  const terms = new Set(wordTokens(input.query));
  if (!terms.size || k < 1) return [];
  const match = [...terms].map((term) => `"${term.replace(/"/g, '')}"`).join(' OR ');
  const best: Array<{ id: number; matches: number }> = [];
  let cursor = 0;
  let useFts = true;
  for (;;) {
    input.signal?.throwIfAborted();
    let rows: Array<{ id: number; text: string }>;
    if (useFts) {
      try {
        rows = await ctx.db.select<{ id: number; text: string }>(
          `SELECT c.id,c.text FROM chunks_fts f JOIN chunks c ON c.id=f.rowid
           WHERE chunks_fts MATCH $1 AND c.project_id IS $2 AND ($3 IS NULL OR c.material_id=$3)
             AND c.id>$4 ORDER BY c.id LIMIT 128`,
          [match, input.projectId, input.materialId ?? null, cursor],
        );
      } catch {
        useFts = false;
        rows = await ctx.db.select<{ id: number; text: string }>(
          `SELECT id,text FROM chunks WHERE project_id IS $1 AND ($2 IS NULL OR material_id=$2)
             AND id>$3 ORDER BY id LIMIT 128`,
          [input.projectId, input.materialId ?? null, cursor],
        );
      }
    } else {
      rows = await ctx.db.select<{ id: number; text: string }>(
        `SELECT id,text FROM chunks WHERE project_id IS $1 AND ($2 IS NULL OR material_id=$2)
           AND id>$3 ORDER BY id LIMIT 128`,
        [input.projectId, input.materialId ?? null, cursor],
      );
    }
    if (!rows.length) {
      break;
    }
    for (const row of rows) {
      const matches = [...new Set(wordTokens(row.text))].filter((term) => terms.has(term)).length;
      if (!matches) continue;
      best.push({ id: row.id, matches });
    }
    best.sort((a, b) => b.matches - a.matches || a.id - b.id);
    if (best.length > k) best.length = k;
    cursor = rows.at(-1)!.id;
    input.signal?.throwIfAborted();
    if (rows.length < 128) break;
  }
  return best;
}

const wordTokens = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

async function hydrateHits(
  ctx: CoreCtx,
  chunkIds: number[],
  projectId: string | null,
  materialId: string | null,
  scores?: Map<number, { score: number; sources: Array<'fts' | 'vec'> }>,
  signal?: AbortSignal,
) {
  const hits: SearchHit[] = [];
  for (const chunkId of chunkIds) {
    signal?.throwIfAborted();
    const rows = await ctx.db.select<{
      id: number;
      material_id: string;
      text: string;
      page_start: number;
      page_end: number;
      title: string;
      version: string | null;
    }>(
      `SELECT c.id, c.material_id, c.text, c.page_start, c.page_end, m.title,m.blob_sha256 AS version
       FROM chunks c JOIN materials m ON m.id = c.material_id WHERE c.id = $1 AND c.project_id IS $2 AND ($3 IS NULL OR c.material_id=$3)`,
      [chunkId, projectId, materialId],
    );
    signal?.throwIfAborted();
    const row = rows[0];
    if (!row) continue;
    const info = scores?.get(chunkId);
    hits.push({
      chunkId,
      materialId: row.material_id,
      title: row.title,
      version: row.version,
      text: row.text,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      score: info?.score ?? 0,
      sources: info?.sources ?? ['fts'],
    });
  }
  return hits;
}

async function ftsSearch(ctx: CoreCtx, query: string, projectId: string | null, material: string | null) {
  const match = query
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 1)
    .slice(0, 40)
    .map((token) => `"${token.replace(/"/g, '')}"`)
    .join(' OR ');
  if (!match) return [];
  try {
    const rows = await ctx.db.select<{ id: number }>(
      `SELECT c.id AS id FROM chunks_fts f
       JOIN chunks c ON c.id = f.rowid
       WHERE chunks_fts MATCH $1 AND c.project_id IS $2 AND ($3 IS NULL OR c.material_id=$3)
       ORDER BY bm25(chunks_fts) LIMIT 40`,
      [match, projectId, material],
    );
    if (rows.length > 0) return rows;
  } catch {
    /* wasm sql.js has no FTS5 */
  }
  // The browser SQLite build has no FTS5. Keep the scope ahead of the limit.
  const tokens = [...new Set(query.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1))].slice(0, 20);
  if (!tokens.length) return [];
  const score = tokens.map((_, i) => '(text LIKE $' + (i + 3) + ')').join('+');
  return ctx.db.select<{ id: number }>(
    `SELECT id, ${score} AS relevance FROM chunks
     WHERE project_id IS $1 AND ($2 IS NULL OR material_id=$2) AND (${score})>0
     ORDER BY relevance DESC,id LIMIT 40`,
    [projectId, material, ...tokens.map((token) => '%' + token + '%')],
  );
}

async function vectorSearch(
  ctx: CoreCtx,
  projectId: string | null,
  model: EmbeddingProvider,
  input: { query: string; materialId?: string; signal?: AbortSignal },
) {
  const result = await vectorSearchDetailed(ctx, projectId, model, input, 40);
  return result.status === 'ok' ? result.hits : [];
}

async function vectorSearchDetailed(
  ctx: CoreCtx,
  projectId: string | null,
  model: EmbeddingProvider,
  input: { query: string; materialId?: string; signal?: AbortSignal },
  k: number,
): Promise<{ status: 'ok'; hits: ReturnType<typeof knn> } | { status: 'unavailable' } | { status: 'invalid' }> {
  let best: ReturnType<typeof knn> = [];
  let cursor = 0;
  let vector: Float32Array | undefined;
  let valid = false;
  for (;;) {
    input.signal?.throwIfAborted();
    const rows = await ctx.db.select<{ id: number; vec: string }>(
      `SELECT v.chunk_id AS id,v.vec FROM chunk_vectors v JOIN chunks c ON c.id=v.chunk_id
       JOIN embedding_spaces s ON s.id=v.space_id
       WHERE c.project_id IS $1 AND ($2 IS NULL OR c.material_id=$2)
       AND s.provider_id=$3 AND s.model_id=$4 AND s.dim=$5 AND v.chunk_id>$6
       ORDER BY v.chunk_id LIMIT 128`,
      [projectId, input.materialId ?? null, model.id, model.modelId, model.dim, cursor],
    );
    input.signal?.throwIfAborted();
    if (!rows.length) break;
    const batch = rows
      .map((row) => ({ chunkId: row.id, vec: decodeVec(row.vec) }))
      .filter((row) => row.vec.length === model.dim);
    if (batch.length) {
      valid = true;
      vector ??= (await model.embed([input.query], 'query', input.signal))[0];
      input.signal?.throwIfAborted();
      if (!vector || vector.length !== model.dim) return { status: 'invalid' };
      best = best
      .concat(knn(vector, batch, k))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
    }
    cursor = rows.at(-1)!.id;
    if (rows.length < 128) break;
  }
  if (!valid) return { status: 'unavailable' };
  return { status: 'ok', hits: best.map((hit, index) => ({ ...hit, rank: index + 1 })) };
}

export async function indexChunkVector(
  ctx: CoreCtx,
  input: { chunkId: number; projectId: string | null; text: string; spaceId: string },
) {
  const embedder = (await ctx.providers.embedding()) ?? new HashEmbedding();
  const [vec] = await embedder.embed([input.text], 'passage');
  if (!vec) return;
  await ctx.db.execute(
    `INSERT INTO chunk_vectors (chunk_id, space_id, vec) VALUES ($1,$2,$3)
     ON CONFLICT(chunk_id, space_id) DO UPDATE SET vec = excluded.vec`,
    [input.chunkId, input.spaceId, encodeVec(vec)],
  );
}
