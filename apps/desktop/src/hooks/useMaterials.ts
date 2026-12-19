import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { materialsFor } from '../app';

export const materialStatuses: Record<string, string> = {
  queued: 'material.queued',
  parsing: 'material.parsing',
  chunking: 'material.chunking',
  embedding: 'material.embedding',
  pending_embeddings: 'material.pendingEmbeddings',
  embedding_waiting: 'material.embeddingWaiting',
  embedding_failed: 'material.embeddingFailed',
  keyword_ready: 'material.keywordReady',
  ready: 'project.ready',
  error: 'material.error',
  needs_ocr: 'material.needsOcr',
  cancelled: 'material.cancelled',
};

export function useMaterials(projectId: string, importing = false) {
  return useQuery({
    queryKey: ['materials', projectId],
    queryFn: () => materialsFor(projectId).list(),
    refetchInterval: (query) =>
      importing || query.state.data?.some((item) => ['parsing', 'embedding', 'pending_embeddings'].includes(item.status))
        ? 400
        : false,
  });
}

export function useMaterialActions(projectId: string) {
  const client = useQueryClient();
  const api = materialsFor(projectId);
  const [importing, setImporting] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [undo, setUndo] = useState<(() => Promise<void>) | null>(null);
  const materials = useMaterials(projectId, Boolean(importing));
  const refresh = () => client.invalidateQueries({ queryKey: ['materials', projectId] });
  const action = useMutation({
    mutationFn: (execute: () => Promise<void>) => execute(),
    onSettled: refresh,
  });

  function upload(files: File[]) {
    action.mutate(async () => {
      setErrors([]);
      try {
        for (const file of files) {
          setImporting(file.name);
          try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            await api.add({ kind: 'file', name: file.name, bytes });
          } catch {
            setErrors((previous) => [...previous, file.name]);
          }
        }
      } finally {
        setImporting('');
      }
    });
  }

  return {
    items: materials.data ?? [],
    busy: action.isPending,
    loading: materials.isPending,
    failed: action.isError || materials.isError,
    errors,
    importing,
    upload,
    rename: async (id: string, title: string) => {
      await api.rename(id, title);
      await Promise.all(['materials', 'pages', 'reader', 'chat', 'chats', 'book'].map(
        (key) => client.invalidateQueries({ queryKey: [key] }),
      ));
    },
    reindex: (id: string) => action.mutate(async () => {
      await api.reindex(id);
      await Promise.all([
        ...['chats', 'chat', 'book'].map((key) => client.invalidateQueries({ queryKey: [key] })),
        ...['pages', 'reader'].map((key) => client.invalidateQueries({ queryKey: [key, projectId, id] })),
      ]);
    }),
    remove: (id: string) =>
      action.mutateAsync(async () => {
        const restore = await api.remove(id);
        await Promise.all(['source-links', 'book', 'reader'].map((key) => client.invalidateQueries({ queryKey: [key] })));
        setUndo(() => restore);
      }),
    restore:
      undo &&
      (() =>
        action.mutate(async () => {
          await undo();
          setUndo(null);
        })),
  };
}
