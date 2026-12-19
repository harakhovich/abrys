import { expect, test } from 'bun:test';
import { createProject } from '../../src/chats/chatService';
import { insertChunk, insertEmbeddingSpace, insertMaterial } from '../../src/db/repos/materialsRepo';
import { HashEmbedding } from '../../src/llm/hashEmbedding';
import { parseCitations, saveCitations } from '../../src/search/citations';
import { explicitHybridSearch, hybridSearch, indexChunkVector, semanticSearch } from '../../src/search/hybrid';
import { testCtx, testDb } from '../helpers';

test('HashEmbedding puts the relevant chunk in the top 3 and unknown citations stay unknown', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Search' });
  const material = 'mat-search';
  await insertMaterial(db, { id: material, projectId: project.id, kind: 'text', title: 'Notes', status: 'ready', now: ctx.now().toISOString() });
  const texts = ['abelian group commutes', ...Array.from({ length: 8 }, (_, i) => `cooking pasta recipe ${i}`) ];
  await insertEmbeddingSpace(db, { id: 'space-mock-hash-v1', providerId: 'hash', modelId: 'hash-v1', dim: 64, now: ctx.now().toISOString() });
  const ids: number[] = [];
  for (const [ord, text] of texts.entries()) {
    ids.push(await insertChunk(db, { materialId: material, projectId: project.id, ord, text, tokenCount: 8 }));
  }
  for (const [index, text] of texts.entries()) {
    const chunkId = ids[index];
    if (chunkId === undefined) continue;
    await indexChunkVector(ctx, { chunkId, projectId: project.id, text, spaceId: 'space-mock-hash-v1' });
  }
  const found = await hybridSearch(ctx, { query: 'abelian group', projectId: project.id, k: 3, embedder: new HashEmbedding() });
  expect(found.retrieval).toBe('hybrid');
  expect(found.hits.some((hit) => hit.text.includes('abelian'))).toBe(true);
  expect(found.hits.length).toBeLessThanOrEqual(3);

  const ftsOnly = await hybridSearch(ctx, { query: 'abelian group', projectId: project.id, k: 3, embedder: null });
  expect(ftsOnly.retrieval).toBe('fts-only');
  expect(ftsOnly.hits.some((hit) => hit.text.includes('abelian'))).toBe(true);

  const parsed = parseCitations('See [S1] and [S9].', [{ marker: 1, chunkId: ids[0] ?? 1 }]);
  expect(parsed.find((item) => item.marker === 9)?.known).toBe(false);
  await saveCitations(ctx, 'missing', 'See [S9].', [{ marker: 1, chunkId: ids[0] ?? 1 }]);
  const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM citations');
  expect(rows[0]?.n).toBe(0);
});

test('keyword search ranks distinct Unicode terms without requesting embeddings', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Keyword search' });
  const other = await createProject(ctx, { title: 'Other' });
  await insertMaterial(db, { id: 'mat-keyword', projectId: project.id, kind: 'text', title: 'Book', status: 'ready', now: ctx.now().toISOString() });
  await insertMaterial(db, { id: 'mat-other', projectId: other.id, kind: 'text', title: 'Other book', status: 'ready', now: ctx.now().toISOString() });
  await insertChunk(db, { materialId: 'mat-keyword', projectId: project.id, ord: 0, text: 'alpha alpha technical', tokenCount: 3 });
  for (let ord = 1; ord <= 45; ord++) {
    await insertChunk(db, { materialId: 'mat-keyword', projectId: project.id, ord, text: 'alpha common distractor', tokenCount: 3 });
  }
  await insertChunk(db, { materialId: 'mat-keyword', projectId: project.id, ord: 46, text: 'alpha beta ТЕХНИЧЕСКИЙ', tokenCount: 3 });
  await insertChunk(db, { materialId: 'mat-other', projectId: other.id, ord: 0, text: 'alpha beta outside', tokenCount: 3 });
  ctx.providers.embedding = async () => {
    throw new Error('keyword mode must not request embeddings');
  };

  const result = await hybridSearch(ctx, {
    projectId: project.id,
    materialId: 'mat-keyword',
    query: 'alpha alpha beta',
    mode: 'keyword',
    k: 2,
  });
  expect(result.retrieval).toBe('fts-only');
  expect(result.hits.map((hit) => hit.text)).toEqual(['alpha beta ТЕХНИЧЕСКИЙ', 'alpha alpha technical']);
  expect(result.hits.every((hit) => hit.materialId === 'mat-keyword')).toBe(true);

  const native = await hybridSearch(ctx, {
    projectId: project.id,
    materialId: 'mat-keyword',
    query: 'технический',
    mode: 'keyword',
    k: 1,
  });
  expect(native.hits[0]?.text).toBe('alpha beta ТЕХНИЧЕСКИЙ');

  const select = db.select.bind(db);
  db.select = async <T>(sql: string, params?: Parameters<typeof select>[1]) => {
    if (/chunks_fts/i.test(sql)) throw new Error('FTS unavailable');
    return select<T>(sql, params);
  };
  const fallback = await hybridSearch(ctx, {
    projectId: project.id,
    materialId: 'mat-keyword',
    query: 'ТЕХНИЧЕСКИЙ',
    mode: 'keyword',
    k: 1,
  });
  expect(fallback.hits[0]?.text).toBe('alpha beta ТЕХНИЧЕСКИЙ');
});

test('explicit hybrid fuses distinct keyword and vector matches once by chunk identity', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Explicit hybrid' });
  const now = ctx.now().toISOString();
  await insertMaterial(db, { id: 'mat-explicit-hybrid', projectId: project.id, kind: 'text', title: 'Book', status: 'ready', now });
  const embedder = {
    id: 'explicit-hybrid', modelId: 'v1', dim: 2,
    embed: async (texts: string[], kind: 'query' | 'passage') => texts.map((text) =>
      kind === 'query' || text.includes('semantic') ? new Float32Array([1, 0]) : new Float32Array([0, 1])),
  };
  ctx.providers.embedding = async () => embedder;
  await insertEmbeddingSpace(db, { id: 'space-explicit-hybrid', providerId: embedder.id, modelId: embedder.modelId, dim: 2, now });
  const chunks = await Promise.all([
    insertChunk(db, { materialId: 'mat-explicit-hybrid', projectId: project.id, ord: 0, text: 'alpha lexical', tokenCount: 2, pageStart: 1, pageEnd: 1 }),
    insertChunk(db, { materialId: 'mat-explicit-hybrid', projectId: project.id, ord: 1, text: 'alpha semantic', tokenCount: 2, pageStart: 2, pageEnd: 2 }),
    insertChunk(db, { materialId: 'mat-explicit-hybrid', projectId: project.id, ord: 2, text: 'semantic passage', tokenCount: 2, pageStart: 3, pageEnd: 3 }),
  ]);
  for (const [index, text] of ['alpha lexical', 'alpha semantic', 'semantic passage'].entries())
    await indexChunkVector(ctx, { chunkId: chunks[index]!, projectId: project.id, text, spaceId: 'space-explicit-hybrid' });

  const result = await explicitHybridSearch(ctx, { query: 'alpha vector', projectId: project.id, materialId: 'mat-explicit-hybrid', k: 3 });
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') return;
  expect(result.hits[0]?.text).toBe('alpha semantic');
  expect(result.hits[0]?.sources).toEqual(['fts', 'vec']);
  expect(result.hits.map((hit) => hit.chunkId)).toHaveLength(new Set(result.hits.map((hit) => hit.chunkId)).size);
  expect(result.hits.map((hit) => hit.text)).toEqual(expect.arrayContaining(['alpha lexical', 'semantic passage']));

  const missing = await explicitHybridSearch(ctx, { query: 'alpha', projectId: project.id, materialId: 'missing-material' });
  expect(missing).toEqual({ status: 'semantic_unavailable', hits: [] });
  const legacy = await hybridSearch(ctx, { query: 'alpha', projectId: project.id, materialId: 'mat-explicit-hybrid', embedder: null });
  expect(legacy.retrieval).toBe('fts-only');
  expect(legacy.hits.length).toBeGreaterThan(0);
});

test('semantic search uses only compatible scoped vectors and reports unavailable or failed states', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Semantic search' });
  const other = await createProject(ctx, { title: 'Other' });
  const now = ctx.now().toISOString();
  await insertMaterial(db, { id: 'mat-semantic', projectId: project.id, kind: 'text', title: 'Book', status: 'ready', now });
  await insertMaterial(db, { id: 'mat-other-semantic', projectId: other.id, kind: 'text', title: 'Other', status: 'ready', now });
  const embedder = {
    id: 'semantic-test', modelId: 'v1', dim: 2,
    embed: async (texts: string[]) => texts.map((text) => text === 'reduced risk' || text === 'lowered exposure' ? new Float32Array([1, 0]) : new Float32Array([0, 1])),
  };
  ctx.providers.embedding = async () => embedder;
  await insertEmbeddingSpace(db, { id: 'space-semantic-test', providerId: embedder.id, modelId: embedder.modelId, dim: embedder.dim, now });
  const matching = await insertChunk(db, { materialId: 'mat-semantic', projectId: project.id, ord: 0, text: 'lowered exposure', tokenCount: 2, pageStart: 1, pageEnd: 1 });
  const distractor = await insertChunk(db, { materialId: 'mat-semantic', projectId: project.id, ord: 1, text: 'unrelated distraction', tokenCount: 2, pageStart: 2, pageEnd: 2 });
  const outside = await insertChunk(db, { materialId: 'mat-other-semantic', projectId: other.id, ord: 0, text: 'Foreign excerpt.', tokenCount: 2, pageStart: 1, pageEnd: 1 });
  await indexChunkVector(ctx, { chunkId: matching, projectId: project.id, text: 'lowered exposure', spaceId: 'space-semantic-test' });
  await indexChunkVector(ctx, { chunkId: distractor, projectId: project.id, text: 'unrelated distraction', spaceId: 'space-semantic-test' });
  await indexChunkVector(ctx, { chunkId: outside, projectId: other.id, text: 'Foreign excerpt.', spaceId: 'space-semantic-test' });
  const found = await semanticSearch(ctx, { projectId: project.id, materialId: 'mat-semantic', query: 'reduced risk', k: 3 });
  expect(found.status).toBe('ok');
  expect(found.hits[0]?.text).toBe('lowered exposure');

  let queries = 0;
  ctx.providers.embedding = async () => ({ ...embedder, embed: async (...args: Parameters<typeof embedder.embed>) => { queries++; return embedder.embed(...args); } });
  const absent = await semanticSearch(ctx, { projectId: project.id, materialId: 'missing-material', query: 'unrelated query' });
  expect(absent.status).toBe('semantic_unavailable');
  expect(queries).toBe(0);
  ctx.providers.embedding = async () => ({ ...embedder, embed: async () => { throw new Error('provider down'); } });
  expect((await semanticSearch(ctx, { projectId: project.id, materialId: 'mat-semantic', query: 'unrelated query' })).status).toBe('search_failed');
  ctx.providers.embedding = async () => ({ ...embedder, embed: async () => [new Float32Array([1])] });
  expect((await semanticSearch(ctx, { projectId: project.id, materialId: 'mat-semantic', query: 'unrelated query' })).status).toBe('search_failed');
});

test('semantic vector reads preserve abort before embedding', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Abort search' });
  await insertMaterial(db, { id: 'mat-abort', projectId: project.id, kind: 'text', title: 'Book', status: 'ready', now: ctx.now().toISOString() });
  await insertEmbeddingSpace(db, { id: 'space-abort', providerId: 'abort-test', modelId: 'v1', dim: 2, now: ctx.now().toISOString() });
  const chunk = await insertChunk(db, { materialId: 'mat-abort', projectId: project.id, ord: 0, text: 'Excerpt', tokenCount: 1 });
  await db.execute('INSERT INTO chunk_vectors(chunk_id,space_id,vec) VALUES ($1,$2,$3)', [chunk, 'space-abort', btoa(String.fromCharCode(...new Uint8Array(new Float32Array([1, 0]).buffer)))]);
  let embeds = 0;
  ctx.providers.embedding = async () => ({ id: 'abort-test', modelId: 'v1', dim: 2, embed: async () => { embeds++; return [new Float32Array([1, 0])]; } });
  const abort = new AbortController();
  const select = db.select.bind(db);
  db.select = async <T>(sql: string, params?: Parameters<typeof select>[1]) => {
    const result = await select<T>(sql, params);
    if (/FROM chunk_vectors/i.test(sql)) abort.abort();
    return result;
  };
  await expect(semanticSearch(ctx, { projectId: project.id, materialId: 'mat-abort', query: 'query', signal: abort.signal })).rejects.toThrow();
  expect(embeds).toBe(0);
});
