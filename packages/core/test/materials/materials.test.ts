import { expect, test } from 'bun:test';
import { createChat, createProject } from '../../src/chats/chatService';
import type { SqlDriver, SqlValue } from '../../src/db/sqlDriver';
import { chunkPages } from '../../src/materials/chunker';
import { deleteMaterial, ingestMaterial, reindexMaterial } from '../../src/materials/ingest';
import { createKnowledgeNote } from '../../src/materials/knowledgeNote';
import { parsePdf } from '../../src/materials/parse';
import { projectMaterials } from '../../src/materials/projectMaterials';
import { hybridSearch } from '../../src/search/hybrid';
import { testCtx, testDb } from '../helpers';

test('project material actions isolate projects and preserve file and note previews without a UI', async () => {
  const ctx = testCtx(await testDb());
  const project = await createProject(ctx, { title: 'Algebra' });
  const other = await createProject(ctx, { title: 'History' });
  const materials = projectMaterials(ctx, project.id, fetch);
  const unrelated = projectMaterials(ctx, other.id, fetch);
  const text = '# Groups\n\nIdentity';
  await materials.add({ kind: 'file', name: 'groups.md', bytes: new TextEncoder().encode(text) });
  const [book] = await materials.list();
  expect((await materials.preview(book!.id)).text).toBe(text);
  await expect(unrelated.preview(book!.id)).rejects.toThrow();
  await expect(unrelated.reindex(book!.id)).rejects.toThrow();
  await expect(unrelated.remove(book!.id)).rejects.toThrow();
  const restore = await materials.remove(book!.id);
  expect(await materials.list()).toHaveLength(0);
  await restore!();
  expect(await materials.list()).toHaveLength(1);
  await materials.saveNote('  Personal note  ');
  const note = (await materials.list()).find((item) => item.title === 'Personal note');
  expect((await materials.preview(note!.id)).text).toBe('Personal note');
  expect(await unrelated.list()).toHaveLength(0);
});

test('material list reports embedding state for the active provider and dimension', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Search' });
  const materials = projectMaterials(ctx, project.id, fetch);
  const add = async (name: string) => {
    const result = await ingestMaterial(ctx, {
      projectId: project.id,
      source: { kind: 'file', name, bytes: new TextEncoder().encode(`usable text for ${name}`) },
    });
    return result.id;
  };

  const ready = await add('ready.txt');
  const paused = await add('paused.txt');
  const active = await add('active.txt');
  const failed = await add('failed.txt');
  const otherDimension = await add('other-dimension.txt');
  await db.execute("INSERT INTO embed_queue(material_id,space_id,attempts,next_at) VALUES ($1,'waiting',0,$2)", [paused, '2026-04-01T12:00:00.000Z']);
  await db.execute("UPDATE materials SET status='embedding' WHERE id=$1", [paused]);
  await db.execute("INSERT INTO embed_queue(material_id,space_id,attempts,next_at) VALUES ($1,'space-mock-hash-v1-64',0,$2)", [active, '2026-04-01T12:00:00.000Z']);
  await db.execute("UPDATE materials SET status='embedding' WHERE id=$1", [active]);
  await db.execute('INSERT INTO embed_queue(material_id,space_id,attempts,next_at) VALUES ($1,$2,$3,$4)', [failed, 'pending', 1, '2026-04-01T12:00:00.000Z']);
  await db.execute('INSERT INTO embedding_spaces(id,provider_id,model_id,dim,created_at) VALUES ($1,$2,$3,$4,$5)', [
    'space-other-dimension', 'mock', 'hash-v1', 32, '2026-04-01T12:00:00.000Z',
  ]);
  await db.execute("UPDATE materials SET embedding_space_id='space-other-dimension' WHERE id=$1", [otherDimension]);

  const listed = await materials.list();
  expect(Object.fromEntries(listed.map((item) => [item.title, item.status]))).toMatchObject({
    ready: 'ready',
    paused: 'embedding_waiting',
    active: 'embedding',
    failed: 'embedding_failed',
    'other-dimension': 'keyword_ready',
  });

  const pending = await add('pending.txt');
  await db.execute("INSERT INTO embed_queue(material_id,space_id,attempts,next_at) VALUES ($1,'pending',0,$2)", [pending, '2026-04-01T12:00:00.000Z']);
  const pendingItem = (await materials.list()).find((item) => item.id === pending);
  expect(pendingItem?.status).toBe('pending_embeddings');

  ctx.providers.embedding = async () => null;
  const missing = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'missing.txt', bytes: new TextEncoder().encode('usable text while offline') },
  });
  expect(await db.select('SELECT space_id FROM embed_queue WHERE material_id=$1', [missing.id])).toEqual([{ space_id: 'waiting' }]);
  expect((await materials.list()).find((item) => item.id === ready)?.status).toBe('keyword_ready');
  expect((await materials.list()).find((item) => item.id === missing.id)?.status).toBe('keyword_ready');
});

function watch(db: SqlDriver, statuses: string[] = []) {
  const wrapped: SqlDriver = {
    async execute(sql: string, params?: SqlValue[]) {
      if (sql.includes('INSERT INTO materials')) statuses.push(String(params?.[4]));
      if (sql.includes('SET status')) statuses.push(String(params?.[1]));
      return db.execute(sql, params);
    },
    select: (sql, params) => db.select(sql, params),
    transaction: (fn) => db.transaction((tx) => fn(watch(tx,statuses).db)),
  };
  return { db: wrapped, statuses };
}

function pdf(pages: string[]): Uint8Array {
  const body = pages.map((text) => `/Type /Page\n(${text})`).join('\n');
  return new TextEncoder().encode(`%PDF-1.4\n${body}\n`);
}

test('chunker keeps display math intact and overlaps long pages', () => {
  const words = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ');
  const text = `${words}\n\n$$a+b=c$$\n\n${words}`;
  const chunks = chunkPages([{ pageNo: 1, text, headingPath: 'Algebra' }]);
  expect(chunks.length).toBeGreaterThan(1);
  for (const chunk of chunks) {
    const opens = chunk.text.split('$$').length - 1;
    expect(opens % 2).toBe(0);
  }
  expect(chunks.some((chunk) => chunk.text.includes('$$a+b=c$$'))).toBe(true);
});

test('algebra.pdf becomes three pages and a repeat is a duplicate; scan.pdf needs OCR', async () => {
  const raw = await testDb();
  const seen = watch(raw);
  const ctx = testCtx(seen.db);
  const project = await createProject(ctx, { title: 'Algebra' });
  const first = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'algebra.pdf', bytes: pdf(['Groups', 'Rings', 'Fields']) },
  });
  expect(first.status).toBe('ready');
  expect(first.duplicate).toBe(false);
  expect(seen.statuses).toEqual(['queued', 'parsing', 'chunking', 'embedding', 'ready']);
  const pages = await raw.select<{ page_no: number; text: string }>('SELECT page_no, text FROM pages WHERE material_id = $1 ORDER BY page_no', [
    first.id,
  ]);
  expect(pages.map((page) => page.text)).toEqual(['Groups', 'Rings', 'Fields']);
  const chunks = await raw.select<{ page_start: number }>('SELECT page_start FROM chunks WHERE material_id = $1 ORDER BY ord', [first.id]);
  expect(chunks.map((chunk) => chunk.page_start)).toEqual([1, 2, 3]);
  const again = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'algebra.pdf', bytes: pdf(['Groups', 'Rings', 'Fields']) },
  });
  expect(again.duplicate).toBe(true);
  expect(again.id).toBe(first.id);
  const scan = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'scan.pdf', bytes: pdf(['', '']) },
  });
  expect(scan.status).toBe('needs_ocr');
  expect(parsePdf('%PDF\n/Type /Page\n').needsOcr).toBe(true);
});

test('cancel, url import, size limit, reindex, and delete drop the blob', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Notes' });
  const stopped = new AbortController();
  stopped.abort();
  const cancelled = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'late.txt', bytes: new TextEncoder().encode('hello') },
    signal: stopped.signal,
  });
  expect(cancelled.status).toBe('cancelled');
  const chunks = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM chunks WHERE material_id = $1', [cancelled.id]);
  expect(chunks[0]?.n).toBe(0);

  const html = '<html><title>Lecture</title><article><h1>Groups</h1><p>A group is closed.</p></article></html>';
  const url = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'url', url: 'https://example.test/groups' },
    fetchImpl: async () => new Response(html),
  });
  expect(url.status).toBe('ready');
  const title = await db.select<{ title: string }>('SELECT title FROM materials WHERE id = $1', [url.id]);
  expect(title[0]?.title).toBe('Lecture');
  await expect(
    ingestMaterial(ctx, { projectId: project.id, source: { kind: 'url', url: 'file:///etc/passwd' }, fetchImpl: fetch }),
  ).rejects.toThrow('only http');
  await expect(
    ingestMaterial(ctx, {
      projectId: project.id,
      source: { kind: 'file', name: 'big.txt', bytes: new TextEncoder().encode('too-big') },
      maxBytes: 4,
    }),
  ).rejects.toThrow('200MB');

  await db.execute(`UPDATE pages SET text = $2 WHERE material_id = $1`, [url.id, 'quaternion division algebra']);
  await reindexMaterial(ctx, url.id);
  const found = await hybridSearch(ctx, { query: 'quaternion', projectId: project.id, k: 3 });
  expect(found.hits[0]?.text).toContain('quaternion');

  const file = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'solo.txt', bytes: new TextEncoder().encode('unique blob text') },
  });
  const sha = await db.select<{ blob_sha256: string }>('SELECT blob_sha256 FROM materials WHERE id = $1', [file.id]);
  const digest = sha[0]?.blob_sha256 ?? '';
  await deleteMaterial(ctx, file.id);
  expect(await ctx.files.exists(digest)).toBe(false);
  const blobs = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM blobs WHERE sha256 = $1', [digest]);
  expect(blobs[0]?.n).toBe(0);

  const queued = testCtx(db, { embedding: false });
  const waiting = await ingestMaterial(queued, {
    projectId: project.id,
    source: { kind: 'file', name: 'wait.txt', bytes: new TextEncoder().encode('waiting for an embedder') },
  });
  expect(waiting.status).toBe('embedding');
  const queue = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM embed_queue WHERE material_id = $1', [waiting.id]);
  expect(queue[0]?.n).toBe(1);

  const note = await createKnowledgeNote(ctx, { projectId: project.id, title: 'Closure', body: 'A group is closed under its operation.' });
  const chat = await createChat(ctx, { projectId: project.id, title: 'Other' });
  expect(chat.projectId).toBe(project.id);
  const hit = await hybridSearch(ctx, { query: 'closed operation', projectId: project.id, k: 5 });
  expect(hit.hits.some((item) => item.materialId === note.id)).toBe(true);
  const other = await createProject(ctx, { title: 'Elsewhere' });
  const leaked = await hybridSearch(ctx, { query: 'closed operation', projectId: other.id, k: 5 });
  expect(leaked.hits.some((item) => item.materialId === note.id)).toBe(false);
});
