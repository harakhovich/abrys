import { listProjects, moveChat } from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ctx } from '../../app';
import { useMovedChatFocus } from '../../movedChatFocus';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Field } from '../ui/Field';
import { Modal } from '../ui/Modal';

export function MoveChatDialog({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const { t } = useSession();
  const movedFocus = useMovedChatFocus();
  const queries = useQueryClient();
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => listProjects(ctx.db) });
  const [selection, setSelection] = useState('__select');
  const mutation = useMutation({
    mutationFn: () => moveChat(ctx, chatId, selection || null),
    onSuccess: async (chat) => {
      await Promise.all([
        queries.invalidateQueries({ queryKey: ['chats'] }),
        queries.invalidateQueries({ queryKey: ['chat', chat.id] }),
        queries.invalidateQueries({ queryKey: ['book', chat.id] }),
        queries.invalidateQueries({ queryKey: ['source-links'] }),
      ]);
      // The opener row may be removed by the update above. Record the move
      // before close so the shell can focus a visible target after unmount.
      movedFocus.request(chat.id, chat.projectId);
      onClose();
    },
  });
  return <Modal title={t('nav.moveChat')} onClose={onClose} busy={mutation.isPending}>
    <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); if (selection !== '__select') mutation.mutate(); }}>
      <Field label={t('nav.projects')}>
        <select autoFocus data-testid="move-chat-selection" value={selection} onChange={(event) => setSelection(event.target.value)}>
          <option value="__select" disabled>{t('project.choose')}</option>
          <option value="">{t('project.noProject')}</option>{(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
        </select>
      </Field>
      {mutation.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
      <div className="dialog-actions"><Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>{t('project.cancel')}</Button>
        <Button type="submit" data-testid="move-chat-submit" disabled={mutation.isPending || selection === '__select'}>{t('project.move')}</Button></div>
    </form>
  </Modal>;
}
