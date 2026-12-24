import { confirmMemory, extractMemory, listMemory } from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ctx } from '../../app';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Field } from '../ui/Field';

export function ProjectMemory({ projectId }: { projectId: string }) {
  const { t } = useSession();
  const queries = useQueryClient();
  const [text, setText] = useState('');
  const memory = useQuery({ queryKey: ['memory', projectId], queryFn: () => listMemory(ctx, projectId) });
  const mutation = useMutation({ mutationFn: () => extractMemory(ctx, { projectId, transcript: text }), onSuccess: () => queries.invalidateQueries({ queryKey: ['memory', projectId] }) });
  const confirmation = useMutation({ mutationFn: (id: string) => confirmMemory(ctx, id), onSuccess: () => queries.invalidateQueries({ queryKey: ['memory', projectId] }) });
  return <section className="project-panel">
    <h2>{t('project.memory')}</h2>
    <Field label={t('project.extract')}>
      <textarea data-testid="memory-source" value={text} onChange={(event) => setText(event.target.value)} />
    </Field>
    <Button variant="secondary" data-testid="extract-memory" disabled={!text.trim() || mutation.isPending} onClick={() => mutation.mutate()}>{t('project.extract')}</Button>
    {mutation.isError || confirmation.isError ? <p className="note" role="alert">{t('error.generic')}</p> : null}
    <ul className="project-memory-list">{(memory.data ?? []).map((item) => <li key={item.id} data-testid={item.status === 'suggested' ? 'memory-suggested' : 'memory-active'}>
      <p>{item.content}</p>{item.status === 'suggested' ? <Button variant="secondary" data-testid="confirm-memory" disabled={confirmation.isPending} onClick={() => confirmation.mutate(item.id)}>{t('project.confirmMemory')}</Button> : null}
    </li>)}</ul>
  </section>;
}
