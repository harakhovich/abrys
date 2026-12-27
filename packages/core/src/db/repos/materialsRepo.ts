import type { SqlDriver, SqlValue } from '../sqlDriver';

export interface Material {
  id: string;
  projectId: string | null;
  title: string;
  author: string | null;
  sourceFilename: string | null;
  kind: string;
  status: string;
  blobSha256: string | null;
}

export interface ProjectMaterialState extends Material {
  chunkCount: number;
  queueSpace: string | null;
  queueAttempts: number;
  embeddingProviderId: string | null;
  embeddingModelId: string | null;
  embeddingDim: number | null;
}

export async function configuredEmbeddingModel(db: SqlDriver): Promise<{ providerId: string; modelId: string } | null> {
  const rows = await db.select<{ value_json: string }>('SELECT value_json FROM settings WHERE key=$1', ['models.embedding']);
  const value = rows[0]?.value_json;
  if (!value) return null;
  try {
    const ref = JSON.parse(value) as { providerId?: unknown; modelId?: unknown };
    return typeof ref.providerId === 'string' && typeof ref.modelId === 'string'
      ? { providerId: ref.providerId, modelId: ref.modelId }
      : null;
  } catch { return null; }
}

export async function listProjectMaterialStates(db: SqlDriver, projectId: string): Promise<ProjectMaterialState[]> {
  return db.select<ProjectMaterialState>(
    `SELECT m.id, m.project_id AS projectId, m.title, m.author, m.source_filename AS sourceFilename, m.kind,
      m.status, m.blob_sha256 AS blobSha256, COUNT(DISTINCT c.id) AS chunkCount,
      q.space_id AS queueSpace, COALESCE(q.attempts, 0) AS queueAttempts,
      s.provider_id AS embeddingProviderId, s.model_id AS embeddingModelId, s.dim AS embeddingDim
     FROM materials m
     LEFT JOIN chunks c ON c.material_id=m.id
     LEFT JOIN embed_queue q ON q.material_id=m.id
     LEFT JOIN embedding_spaces s ON s.id=m.embedding_space_id
     WHERE m.project_id=$1
     GROUP BY m.id, q.space_id, q.attempts, s.provider_id, s.model_id
     ORDER BY m.created_at`,
    [projectId],
  );
}

export async function insertMaterial(
  db: SqlDriver,
  input: {
    id: string;
    projectId: string | null;
    kind: string;
    title: string;
    sourceFilename?: string;
    status: string;
    blobSha256?: string | null;
    now: string;
  },
): Promise<void> {
  await db.execute(
    `INSERT INTO materials (id, project_id, kind, title, status, blob_sha256, created_at, updated_at, source_filename)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8)`,
    [input.id, input.projectId, input.kind, input.title, input.status, input.blobSha256 ?? null, input.now, input.sourceFilename ?? null],
  );
}

export async function setProjectMaterialTitle(
  db: SqlDriver, projectId: string, id: string, title: string, now: string,
): Promise<void> {
  const result = await db.execute(
    "UPDATE materials SET title=$3,title_source='user',updated_at=$4 WHERE id=$1 AND project_id=$2",
    [id, projectId, title, now],
  );
  if (!result.rowsAffected) throw new Error('material not found');
}

export async function applyMaterialMetadata(
  db: SqlDriver, id: string, metadata: { title: string | null; author: string | null | undefined },
): Promise<string | undefined> {
  await db.execute(
    `UPDATE materials SET title=CASE WHEN title_source='auto' THEN COALESCE($2,title) ELSE title END,
       author=CASE WHEN $3=1 THEN $4 ELSE author END WHERE id=$1`,
    [id, metadata.title, metadata.author === undefined ? 0 : 1, metadata.author ?? null],
  );
  const [material] = await db.select<{ title: string }>('SELECT title FROM materials WHERE id=$1', [id]);
  return material?.title;
}

export async function insertBlob(
  db: SqlDriver,
  input: { sha256: string; size: number; mime: string; relPath: string; now: string },
): Promise<void> {
  await db.execute(
    `INSERT INTO blobs (sha256, size, mime, rel_path, created_at) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT(sha256) DO NOTHING`,
    [input.sha256, input.size, input.mime, input.relPath, input.now],
  );
}

export async function deleteUnusedBlobs(db: SqlDriver): Promise<string[]> {
  const rows = await db.select<{ sha256: string }>(
    `SELECT b.sha256 FROM blobs b WHERE NOT EXISTS (SELECT 1 FROM materials m WHERE m.blob_sha256 = b.sha256)`,
  );
  for (const row of rows) await db.execute('DELETE FROM blobs WHERE sha256 = $1', [row.sha256]);
  return rows.map((r) => r.sha256);
}

export async function countMaterials(db: SqlDriver, projectId: string): Promise<number> {
  const rows = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM materials WHERE project_id = $1', [projectId]);
  return rows[0]?.n ?? 0;
}

export async function insertChunk(
  db: SqlDriver,
  input: {
    materialId: string;
    projectId: string | null;
    ord: number;
    text: string;
    tokenCount: number;
    pageStart?: number;
    pageEnd?: number;
    headingPath?: string | null;
  },
): Promise<number> {
  const result = await db.execute(
    `INSERT INTO chunks (material_id, project_id, ord, page_start, page_end, char_start, char_end, heading_path, text, token_count)
     VALUES ($1,$2,$3,$4,$5,0,0,$6,$7,$8)`,
    [
      input.materialId,
      input.projectId,
      input.ord,
      input.pageStart ?? 1,
      input.pageEnd ?? 1,
      input.headingPath ?? null,
      input.text,
      input.tokenCount,
    ],
  );
  return result.lastInsertId ?? 0;
}

export async function insertVector(
  db: SqlDriver,
  input: { chunkId: number; spaceId: string; vec: string },
): Promise<void> {
  await db.execute('INSERT INTO chunk_vectors (chunk_id, space_id, vec) VALUES ($1,$2,$3)', [
    input.chunkId,
    input.spaceId,
    input.vec,
  ]);
}

export async function insertEmbeddingSpace(
  db: SqlDriver,
  input: { id: string; providerId: string; modelId: string; dim: number; now: string },
): Promise<void> {
  await db.execute(
    'INSERT OR IGNORE INTO embedding_spaces (id, provider_id, model_id, dim, created_at) VALUES ($1,$2,$3,$4,$5)',
    [input.id, input.providerId, input.modelId, input.dim, input.now],
  );
}

export async function getProjectMaterial(db: SqlDriver, projectId: string, id: string): Promise<Material> {
  const [material] = await db.select<Material>(
    'SELECT id, project_id AS projectId, title, author, source_filename AS sourceFilename, kind, status, blob_sha256 AS blobSha256 FROM materials WHERE project_id = $1 AND id = $2',
    [projectId, id],
  );
  if (!material) throw new Error('material not found in project');
  return material;
}

export async function getMaterialProjectId(db: SqlDriver, id: string): Promise<string | null> {
  const [row] = await db.select<{ project_id: string }>('SELECT project_id FROM materials WHERE id = $1', [id]);
  return row?.project_id ?? null;
}

export async function readMaterialText(db: SqlDriver, materialId: string): Promise<string> {
  const pages = await db.select<{ text: string }>(
    'SELECT text FROM pages WHERE material_id = $1 ORDER BY page_no',
    [materialId],
  );
  return pages.map((page) => page.text).join('\n\n');
}

export async function listMaterials(
  db: SqlDriver,
  projectId: string | null,
): Promise<Material[]> {
  return db.select<Material>(
    `SELECT id, project_id AS projectId, title, author, source_filename AS sourceFilename, kind, status, blob_sha256 AS blobSha256 FROM materials WHERE project_id IS $1 ORDER BY created_at`,
    [projectId],
  );
}

export async function searchChunksFts(db: SqlDriver, query: string, limit = 6): Promise<Array<{ id: number; text: string }>> {
  const safe = query.replace(/["'*():^]/g, ' ').trim();
  if (!safe) return [];
  try {
    const rows = await db.select<{ id: number; text: string }>(
      `SELECT c.id AS id, c.text AS text FROM chunks_fts f
       JOIN chunks c ON c.id = f.rowid
       WHERE chunks_fts MATCH $1 LIMIT $2`,
      [safe, limit] as SqlValue[],
    );
    if (rows.length > 0) return rows;
  } catch {
    /* sql.js ships without FTS5; fall through to LIKE */
  }
  const token = safe.split(/\s+/).find((part) => part.length > 2);
  if (!token) return [];
  return db.select<{ id: number; text: string }>(
    `SELECT id, text FROM chunks WHERE text LIKE $1 LIMIT $2`,
    [`%${token}%`, limit],
  );
}
