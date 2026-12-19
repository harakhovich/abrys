import { iso, type CoreCtx } from '../ctx';
import { syncAutomaticBookChatTitles } from '../db/repos/chatsRepo';
import { getProjectMaterial, listProjectMaterialStates, readMaterialText, setProjectMaterialTitle } from '../db/repos/materialsRepo';
import { deleteMaterial, ingestMaterial, reindexMaterial, type IngestSource } from './ingest';
import { createKnowledgeNote } from './knowledgeNote';

export const materialFileExtensions = ['md', 'markdown', 'txt', 'pdf', 'png', 'jpg', 'jpeg', 'webp'] as const;

export function projectMaterials(ctx: CoreCtx, projectId: string, fetchUrl: typeof fetch) {
  const get = (id: string) => getProjectMaterial(ctx.db, projectId, id);

  async function add(source: IngestSource) {
    if (source.kind === 'file') {
      const name = source.name.toLowerCase();
      if (!materialFileExtensions.some((ext) => name.endsWith(`.${ext}`))) {
        throw new Error('unsupported material file');
      }
    }
    return ingestMaterial(ctx, { projectId, source, fetchImpl: fetchUrl, deferEmbeddings: true });
  }

  return {
    add,
    async list() {
      const rows = await listProjectMaterialStates(ctx.db, projectId);
      const model = await ctx.providers.embedding();
      return rows.map(({ id, title, author, status, kind, chunkCount, queueSpace, queueAttempts, embeddingProviderId, embeddingModelId, embeddingDim }) => {
        if (chunkCount === 0 || ['queued', 'parsing', 'chunking', 'needs_ocr', 'cancelled', 'error'].includes(status)) {
          return { id, title, author, kind, status };
        }
        if (model === null) return { id, title, author, kind, status: 'keyword_ready' };
        const current = model !== null && embeddingProviderId === model.id && embeddingModelId === model.modelId && embeddingDim === model.dim;
        if (queueAttempts > 0) return { id, title, author, kind, status: 'embedding_failed' };
        if (queueSpace === 'waiting') return { id, title, author, kind, status: 'embedding_waiting' };
        if (queueSpace !== null) {
          return { id, title, author, kind, status: queueSpace === 'pending' ? 'pending_embeddings' : 'embedding' };
        }
        if (current && status === 'ready') return { id, title, author, kind, status: 'ready' };
        return { id, title, author, kind, status: 'keyword_ready' };
      });
    },
    async preview(id: string) {
      const material = await get(id);
      const original =
        material.blobSha256 && ['markdown', 'text', 'knowledge_note'].includes(material.kind)
          ? await ctx.files.read(material.blobSha256)
          : null;
      const text = original ? new TextDecoder().decode(original) : await readMaterialText(ctx.db, id);
      return { title: material.title, text };
    },
    async rename(id: string, name: string) {
      const title = name.trim();
      if (!title) throw new Error('material title is required');
      const now = iso(ctx);
      await ctx.db.transaction(async (db) => {
        await setProjectMaterialTitle(db, projectId, id, title, now);
        await syncAutomaticBookChatTitles(db, id, title);
      });
    },
    async reindex(id: string) {
      await get(id);
      await reindexMaterial(ctx, id);
    },
    async remove(id: string) {
      const material = await get(id);
      const bytes = material.blobSha256 ? await ctx.files.read(material.blobSha256) : null;
      await deleteMaterial(ctx, id);
      if (!bytes) return null;
      // Keep the original bytes local to the operation, outside the UI state.
      return async () => {
        await ingestMaterial(ctx, { projectId, source: { kind: 'file', name: material.sourceFilename ?? material.title, bytes } });
      };
    },
    async saveNote(text: string) {
      const body = text.trim();
      if (!body) throw new Error('empty note');
      await createKnowledgeNote(ctx, { projectId, title: body.slice(0, 48), body });
    },
  };
}
