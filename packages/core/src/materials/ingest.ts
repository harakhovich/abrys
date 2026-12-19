import { syncAutomaticBookChatTitles } from '../db/repos/chatsRepo';
import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import {
  applyMaterialMetadata,
  deleteUnusedBlobs,
  insertBlob,
  insertChunk,
  insertEmbeddingSpace,
  insertMaterial,
} from '../db/repos/materialsRepo';
import { sha256Hex, ulid } from '../domain/ulid';
import type { EmbeddingProvider } from '../llm/types';
import { encodeVec } from '../search/vectors';
import { chunkPages } from './chunker';
import { htmlToMarkdown, parseByName, parseMarkdown, type ParsedPage } from './parse';
import { detachDocumentMaterial } from './documents/store';
import { extractedPdfTitle, fileStem, filenameTitle } from './materialTitle';

export type IngestSource = { kind: 'file'; name: string; bytes: Uint8Array } | { kind: 'url'; url: string };

export interface IngestResult {
  id: string;
  status: string;
  duplicate: boolean;
}

export const FILE_LIMIT = 200 * 1024 * 1024;
const MAX_URL_BYTES = 5 * 1024 * 1024;

export async function ingestMaterial(
  ctx: CoreCtx,
  input: {
    projectId: string | null;
    source: IngestSource;
    deferEmbeddings?: boolean;
    signal?: AbortSignal;
    fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
    maxBytes?: number;
  },
): Promise<IngestResult> {
  const now = iso(ctx);
  const source = input.source;
  const pdf = ctx.extractPdf && source.kind === 'file' && /\.pdf$/i.test(source.name);
  const loaded =
    pdf && source.kind === 'file'
      ? {
          kind: 'pdf' as const,
          title: filenameTitle(source.name),
          bytes: source.bytes,
          mime: 'application/pdf',
          pages: [],
          needsOcr: false,
        }
      : await loadSource(source, input.fetchImpl ?? fetch);
  if (loaded.bytes.byteLength > (input.maxBytes ?? FILE_LIMIT)) throw new Error('file is larger than 200MB');
  const sha = await sha256Hex(loaded.bytes);
  const existing = await ctx.db.select<{ id: string; status: string }>(
    `SELECT id, status FROM materials WHERE project_id IS $1 AND blob_sha256 = $2`,
    [input.projectId, sha],
  );
  const prior = existing[0];
  if (prior) return { id: prior.id, status: prior.status, duplicate: true };

  const id = ulid();
  await insertBlob(ctx.db, {
    sha256: sha,
    size: loaded.bytes.byteLength,
    mime: loaded.mime,
    relPath: `blobs/${sha.slice(0, 2)}/${sha}`,
    now,
  });
  await ctx.files.write(sha, loaded.bytes);
  await insertMaterial(ctx.db, {
    id,
    projectId: input.projectId,
    kind: loaded.kind,
    title: loaded.title,
    ...(source.kind === 'file' ? { sourceFilename: source.name } : {}),
    status: 'queued',
    blobSha256: sha,
    now,
  });
  if (input.signal?.aborted) {
    await setStatus(ctx, id, 'cancelled');
    return { id, status: 'cancelled', duplicate: false };
  }
  await setStatus(ctx, id, 'parsing');
  if (pdf) {
    void reindexMaterial(ctx, id, input.signal).catch(() =>
      setStatus(ctx, id, input.signal?.aborted ? 'cancelled' : 'error').catch(() => undefined),
    );
    return { id, status: 'parsing', duplicate: false };
  }
  if (loaded.needsOcr) {
    await setStatus(ctx, id, 'needs_ocr');
    return { id, status: 'needs_ocr', duplicate: false };
  }
  await ctx.db.transaction(async (db) => {
    const tx = { ...ctx, db };
    await writePages(tx, id, loaded.pages);
    await db.execute('UPDATE materials SET reader_version=1 WHERE id=$1', [id]);
    await publishText(tx, { materialId: id, projectId: input.projectId, pages: loaded.pages });
  });
  if (input.deferEmbeddings) void resumeEmbeddings(ctx, id).catch(() => undefined);
  else await resumeEmbeddings(ctx, id);
  const status = await currentStatus(ctx, id);
  return { id, status, duplicate: false };
}

export async function reindexMaterial(ctx: CoreCtx, materialId: string, signal?: AbortSignal): Promise<IngestResult> {
  const [book] = await ctx.db.select<{ project: string | null; kind: string; sha: string | null; filename: string | null; title: string }>(
    'SELECT project_id AS project, kind, blob_sha256 AS sha, source_filename AS filename, title FROM materials WHERE id=$1',
    [materialId],
  );
  if (!book) throw new Error('material not found');
  let pages: ParsedPage[];
  let author: string | null | undefined;
  const filename = book.filename;
  let title = filename && (book.title === filename || book.title === fileStem(filename)) ? filenameTitle(filename) : book.title;
  if (book.kind === 'pdf' && ctx.extractPdf) {
    const bytes = book.sha && (await ctx.files.read(book.sha));
    if (!bytes) throw new Error('original unavailable');
    const extracted = await ctx.extractPdf(bytes, signal);
    pages = extracted.pages;
    author = extracted.author;
    title = extractedPdfTitle(extracted, filename) ?? title;
  } else {
    pages = await ctx.db.select<ParsedPage>(
      'SELECT page_no AS pageNo,text,NULL AS headingPath FROM pages WHERE material_id=$1 ORDER BY page_no',
      [materialId],
    );
  }
  if (!pages.length) throw new Error('no pages');
  signal?.throwIfAborted();
  const input = { materialId, projectId: book.project, pages, signal };
  await ctx.db.transaction(async (db) => {
    const tx = { ...ctx, db };
    await db.execute('DELETE FROM chunks WHERE material_id=$1', [materialId]);
    await db.execute('DELETE FROM pages WHERE material_id=$1', [materialId]);
    await writePages(tx, materialId, pages);
    if (author !== undefined || title !== book.title) {
      const currentTitle = await applyMaterialMetadata(db, materialId, {
        title: title !== book.title ? title : null,
        author,
      });
      if (currentTitle) await syncAutomaticBookChatTitles(db, materialId, currentTitle);
    }
    await db.execute('UPDATE materials SET reader_version=1,embedded=0,embedding_space_id=NULL WHERE id=$1', [
      materialId,
    ]);
    if (pages.some((page) => page.text.trim())) await publishText(tx, input);
    else await setStatus(tx, materialId, 'needs_ocr');
    signal?.throwIfAborted();
  });
  await resumeEmbeddings(ctx, materialId);
  return { id: materialId, status: await currentStatus(ctx, materialId), duplicate: false };
}

export async function deleteMaterial(ctx: CoreCtx, materialId: string): Promise<void> {
  const artifacts = await ctx.db.transaction(async (db) => {
    const refs = await detachDocumentMaterial({ ...ctx, db }, materialId);
    await db.execute('DELETE FROM materials WHERE id = $1', [materialId]);
    return refs;
  });
  for (const ref of artifacts) await ctx.files.remove(ref);
  const unused = await deleteUnusedBlobs(ctx.db);
  for (const sha of unused) await ctx.files.remove(sha);
}

async function publishText(ctx: CoreCtx, input: { materialId: string; projectId: string | null; pages: ParsedPage[] }) {
  await setStatus(ctx, input.materialId, 'chunking');
  const chunks = chunkPages(
    input.pages.map((page) => ({ pageNo: page.pageNo, text: page.text, headingPath: page.headingPath })),
  );

  let ord = 0;
  for (const chunk of chunks) {
    await insertChunk(ctx.db, {
      materialId: input.materialId,
      projectId: input.projectId,
      ord,
      text: chunk.text,
      tokenCount: chunk.tokenCount,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      headingPath: chunk.headingPath,
    });

    ord += 1;
  }
  await setStatus(ctx, input.materialId, 'embedding');
  await ctx.db.execute(
    `INSERT INTO embed_queue(material_id,space_id,attempts,next_at) VALUES ($1,'pending',0,$2)
     ON CONFLICT(material_id) DO UPDATE SET space_id='pending',attempts=0,next_at=excluded.next_at`,
    [input.materialId, iso(ctx)],
  );
}

// A terminated worker leaves the original intact. Make the interrupted import retryable.
export async function recoverPdfImports(ctx: CoreCtx) {
  await ctx.db.execute(
    `UPDATE materials SET status='cancelled', updated_at=$1
     WHERE kind='pdf' AND status IN ('queued','parsing') AND reader_version=0`,
    [iso(ctx)],
  );
}

export async function resumeIndexQueue(ctx: CoreCtx) {
  const model = await ctx.providers.embedding();
  if (!model) return;
  const items = await ctx.db.select<{ id: string }>(
    `SELECT m.id FROM materials m LEFT JOIN embedding_spaces s ON s.id=m.embedding_space_id
     WHERE EXISTS (SELECT 1 FROM chunks c WHERE c.material_id=m.id)
       AND (EXISTS (SELECT 1 FROM embed_queue q WHERE q.material_id=m.id)
         OR (m.reader_version=1 AND (s.id IS NULL OR s.provider_id<>$1 OR s.model_id<>$2 OR s.dim<>$3)))`,
    [model.id, model.modelId, model.dim],
  );
  for (const { id } of items) await resumeEmbeddings(ctx, id);
}

export async function resumeEmbeddings(ctx: CoreCtx, materialId: string) {
  try {
    const model = await ctx.providers.embedding();
    if (!model) {
      await ctx.db.execute("UPDATE embed_queue SET space_id='waiting' WHERE material_id=$1", [materialId]);
      return;
    }
    const space = await spaceFor(ctx, model);
    await ctx.db.execute(
      `INSERT OR IGNORE INTO embed_queue(material_id,space_id,attempts,next_at)
       SELECT id,$2,0,$3 FROM materials WHERE id=$1 AND embedding_space_id IS NOT $2
         AND EXISTS(SELECT 1 FROM chunks WHERE material_id=$1)`,
      [materialId, space, iso(ctx)],
    );
    const [queued] = await ctx.db.select<{ id: string }>(
      'SELECT material_id AS id FROM embed_queue WHERE material_id=$1',
      [materialId],
    );
    if (!queued) return;
    await ctx.db.execute('UPDATE embed_queue SET space_id=$2, attempts=0 WHERE material_id=$1', [materialId, space]);
    for (;;) {
      const rows = await ctx.db.select<{ id: number; text: string }>(
        `SELECT c.id,c.text FROM chunks c WHERE c.material_id=$1 AND NOT EXISTS
         (SELECT 1 FROM chunk_vectors v WHERE v.chunk_id=c.id AND v.space_id=$2) ORDER BY c.id LIMIT 16`,
        [materialId, space],
      );
      if (!rows.length) break;
      const vectors = await model.embed(
        rows.map((row) => row.text),
        'passage',
      );
      await ctx.db.transaction(async (db) => {
        for (const [i, row] of rows.entries()) {
          const vector = vectors[i];
          if (!vector || vector.length !== model.dim) throw new Error('invalid embedding size');
          await db.execute(
            `INSERT OR IGNORE INTO chunk_vectors(chunk_id,space_id,vec)
            SELECT id,$2,$3 FROM chunks WHERE id=$1 AND material_id=$4 AND text=$5`,
            [row.id, space, encodeVec(vector), materialId, row.text],
          );
        }
      });
    }
    await ctx.db.transaction(async (db) => {
      await db.execute('DELETE FROM embed_queue WHERE material_id=$1', [materialId]);
      await db.execute(
        `UPDATE materials SET status=$2,embedded=1,embedding_space_id=$3,progress=1,updated_at=$4 WHERE id=$1`,
        [materialId, 'ready', space, iso(ctx)],
      );
    });
  } catch {
    await ctx.db.execute('UPDATE embed_queue SET attempts=attempts+1 WHERE material_id=$1', [materialId]);
  }
}

async function writePages(ctx: CoreCtx, materialId: string, pages: ParsedPage[]) {
  for (const page of pages) {
    await ctx.db.execute(`INSERT INTO pages (material_id, page_no, text,layout_json) VALUES ($1,$2,$3,$4)`, [
      materialId,
      page.pageNo,
      page.text,
      page.layout ?? null,
    ]);
  }
  await ctx.db.execute(`UPDATE materials SET page_count = $2 WHERE id = $1`, [materialId, pages.length]);
}

async function spaceFor(ctx: CoreCtx, embedder: EmbeddingProvider): Promise<string> {
  const rows = await ctx.db.select<{ id: string }>(
    `SELECT id FROM embedding_spaces WHERE provider_id = $1 AND model_id = $2 AND dim=$3`,
    [embedder.id, embedder.modelId, embedder.dim],
  );
  if (rows[0]) return rows[0].id;
  const id = `space-${embedder.id}-${embedder.modelId}-${embedder.dim}`;
  await insertEmbeddingSpace(ctx.db, {
    id,
    providerId: embedder.id,
    modelId: embedder.modelId,
    dim: embedder.dim,
    now: iso(ctx),
  });
  return id;
}

async function setStatus(ctx: CoreCtx, id: string, status: string) {
  await ctx.db.execute(`UPDATE materials SET status = $2, updated_at = $3 WHERE id = $1`, [id, status, iso(ctx)]);
}

async function currentStatus(ctx: CoreCtx, id: string): Promise<string> {
  const rows = await ctx.db.select<{ status: string }>('SELECT status FROM materials WHERE id = $1', [id]);
  return rows[0]?.status ?? 'error';
}

async function loadSource(source: IngestSource, fetchImpl: (input: string, init?: RequestInit) => Promise<Response>) {
  if (source.kind === 'file') {
    const parsed = parseByName(source.name, source.bytes);
    return {
      bytes: source.bytes,
      mime: parsed.kind === 'image' ? 'image/png' : parsed.kind === 'pdf' ? 'application/pdf' : 'text/plain',
      kind: parsed.kind,
      title: (parsed.kind === 'markdown' ? /^#\s+(.+?)\s*#*$/.exec(parsed.pages[0]?.text.split('\n')[0] ?? '')?.[1] : undefined)
        || filenameTitle(source.name),
      pages: parsed.pages,
      needsOcr: parsed.needsOcr,
    };
  }
  const url = new URL(source.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('only http(s) URLs');
  const res = await fetchImpl(source.url, { signal: AbortSignal.timeout(15_000) });
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_URL_BYTES) throw new Error('URL body is larger than 5MB');
  const html = new TextDecoder().decode(buf);
  const article = htmlToMarkdown(html);
  const parsed = parseMarkdown(article.markdown);
  return {
    bytes: buf,
    mime: 'text/html',
    kind: 'url' as const,
    title: article.title,
    pages: parsed.pages,
    needsOcr: false,
  };
}
