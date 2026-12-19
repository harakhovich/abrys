import { createProject, updateProject, type Project } from '@abrys/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ctx } from '../../app';
import { useSession } from '../../session';
import { Modal } from '../ui/Modal';

export function ProjectDialog({ project, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved: (project: Project) => void }) {
  const { t } = useSession();
  const queries = useQueryClient();
  const [title, setTitle] = useState(project?.title ?? '');
  const mutation = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error('project title is required');
      return project
        ? updateProject(ctx.db, project.id, { title: title.trim(), now: ctx.now().toISOString() })
        : createProject(ctx, { title });
    },
    onSuccess: async (saved) => {
      await queries.invalidateQueries({ queryKey: ['projects'] });
      await queries.invalidateQueries({ queryKey: ['project', saved.id] });
      onSaved(saved);
      onClose();
    },
  });
  return <Modal title={t(project ? 'project.rename' : 'project.create')} onClose={onClose} busy={mutation.isPending}>
    <form className="dialog-form" onSubmit={(event) => { event.preventDefault(); mutation.mutate(); }}>
      <label>{t('project.name')}<input autoFocus data-testid="project-name" required value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      {mutation.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
      <div className="dialog-actions"><button type="button" className="btn secondary" disabled={mutation.isPending} onClick={onClose}>{t('project.cancel')}</button>
        <button type="submit" className="btn" data-testid="project-submit" disabled={mutation.isPending || !title.trim()}>{t(project ? 'project.saveChanges' : 'project.create')}</button></div>
    </form>
  </Modal>;
}
