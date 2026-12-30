import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookSelection } from '@abrys/core';
import { knowledgeMaterialFor } from '../../app';
import { useSession } from '../../session';
import { Button } from '../ui/button';

type Props = Readonly<{ projectId: string; materialId: string; selection: BookSelection | undefined }>;

export function KnowledgeMaterialControls({ projectId, materialId, selection }: Props) {
  const { t } = useSession();
  const client = useQueryClient();
  const api = knowledgeMaterialFor(projectId, materialId);
  const key = ['knowledge', projectId, 'material', materialId];
  const query = useQuery({ queryKey: key, queryFn: api.scope });
  const scope = query.data?.status === 'available' ? query.data.scope : null;
  const mutation = useMutation({
    mutationFn: async (action: { kind: 'limit'; page: number } | { kind: 'allow' } | { kind: 'clear' }) => {
      const result = action.kind === 'limit' ? await api.setLimit(action.page)
        : action.kind === 'allow' && selection?.type === 'text' ? await api.saveSelection(selection.ranges)
          : action.kind === 'clear' ? await api.clear() : null;
      if (result?.status !== 'saved') throw new Error('Cannot save Knowledge material scope.');
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['knowledge', projectId] }),
  });
  return (
    <details>
      <summary>{t('knowledgeMaterial.access')}</summary>
      {!query.isPending && <form key={scope?.maxPage ?? 'none'} onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate({ kind: 'limit', page: Number(new FormData(event.currentTarget).get('page')) });
      }}>
        <label>{t('knowledgeMaterial.page')} <input type="number" name="page" min="0" step="1" defaultValue={scope?.maxPage ?? 0} required /></label>
        <Button type="submit" variant="secondary" disabled={mutation.isPending}>{t('knowledgeMaterial.save')}</Button>
      </form>}
      <p>{t('knowledgeMaterial.count', { count: scope?.selections.length ?? 0 })}</p>
      {scope && selection?.type === 'text' && <Button variant="secondary" disabled={mutation.isPending} onClick={() => mutation.mutate({ kind: 'allow' })}>{t('knowledgeMaterial.allow')}</Button>}
      {!!scope?.selections.length && <Button variant="secondary" disabled={mutation.isPending} onClick={() => mutation.mutate({ kind: 'clear' })}>{t('knowledgeMaterial.clear')}</Button>}
      {(query.isError || query.data?.status === 'error' || mutation.isError) && <p role="alert">{t('error.generic')}</p>}
    </details>
  );
}
