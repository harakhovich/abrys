import { deleteProject } from '@abrys/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ctx } from '../../app';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Modal } from '../ui/Modal';

export function ProjectDeleteDialog({ projectId, onClose, onDeleted }: {
  projectId: string;
  onClose: () => void;
  onDeleted: (projectId: string) => void;
}) {
  const { t } = useSession();
  const queries = useQueryClient();
  const removal = useMutation({
    mutationFn: () => deleteProject(ctx, projectId),
    onSuccess: async () => {
      await Promise.all([
        queries.invalidateQueries({ queryKey: ['projects'] }),
        queries.invalidateQueries({ queryKey: ['chats'] }),
      ]);
      onDeleted(projectId);
      onClose();
    },
  });
  return (
    <Modal title={t('project.delete')} onClose={onClose} busy={removal.isPending}>
      <p>{t('project.deleteWarning')}</p>
      {removal.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
      <div className="dialog-actions">
        <Button variant="secondary" disabled={removal.isPending} onClick={onClose}>
          {t('project.cancel')}
        </Button>
        <Button
          variant="danger"
          data-testid="confirm-delete-project"
          disabled={removal.isPending}
          onClick={() => removal.mutate()}
        >
          {t('project.delete')}
        </Button>
      </div>
    </Modal>
  );
}
