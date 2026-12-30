import type { getProject } from '@abrys/core';
import { useNavigate } from '@tanstack/react-router';
import { useState, type Ref } from 'react';
import { useSession } from '../../session';
import { useNativeRenameMenu } from '../../hooks/useNativeRenameMenu';
import { nativeChatMenus } from '../../platform/chatMenu';
import { Button } from '../ui/button';
import { IconButton } from '../ui/IconButton';
import { Modal } from '../ui/Modal';
import { ProjectContextDialog } from './ProjectContextDialog';
import { ProjectDeleteDialog } from './ProjectDeleteDialog';
import { ProjectDialog } from './ProjectDialog';
import { MemoryView } from '../memory/MemoryView';

type Props = {
  current: NonNullable<Awaited<ReturnType<typeof getProject>>>;
  heading?: Ref<HTMLHeadingElement>;
};

export function ProjectHeader({ current, heading }: Props) {
  const { t } = useSession();
  const navigate = useNavigate();
  const projectId = current.id;
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const { openMenu, menuError } = useNativeRenameMenu(projectId);
  return (
    <>
      <header className="project-heading">
        <div className="project-identity">
          <h1 ref={heading} tabIndex={-1} title={current.title}>{current.title}</h1>
        </div>
        <div className="project-options">
          <Button variant="secondary" size="action" data-testid="project-context-action" onClick={() => setContextOpen(true)}>
            {t('project.contextAction')}
          </Button>
          <Button
            variant="secondary"
            size="action"
            data-testid="project-memory-action"
            aria-haspopup="dialog"
            onClick={() => setMemoryOpen(true)}
          >
            {t('project.memoryAction')}
          </Button>
          {nativeChatMenus ? (
            <IconButton
              icon="more"
              size="icon"
              label={t('project.actions')}
              aria-haspopup="menu"
              data-testid="project-actions"
              onClick={(event) => void openMenu(event.currentTarget, {
                renameLabel: t('project.rename'),
                deleteLabel: t('project.delete'),
                onRename: () => setEditing(true),
                onDelete: () => setDeleting(true),
              })}
            />
          ) : (
            <select
              className="project-overflow-select"
              aria-label={t('project.actions')}
              data-testid="project-actions"
              value=""
              onChange={(event) => {
                if (event.target.value === 'rename') setEditing(true);
                if (event.target.value === 'delete') setDeleting(true);
              }}
            >
              <option value="" disabled>⋯</option>
              <option value="rename">{t('project.rename')}</option>
              <option value="delete">{t('project.delete')}</option>
            </select>
          )}
        </div>
      </header>
      {menuError ? <p className="note" role="alert">{t('error.generic')}</p> : null}
      {contextOpen ? <ProjectContextDialog key={projectId} projectId={projectId} onClose={() => setContextOpen(false)} /> : null}
      {memoryOpen ? (
        <Modal title={current.title} onClose={() => setMemoryOpen(false)}>
          <div data-testid="project-memory-panel">
            <MemoryView key={projectId} projectId={projectId} />
          </div>
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => setMemoryOpen(false)}>{t('a11y.close')}</Button>
          </div>
        </Modal>
      ) : null}
      {editing ? <ProjectDialog project={current} onClose={() => setEditing(false)} onSaved={() => undefined} /> : null}
      {deleting ? (
        <ProjectDeleteDialog projectId={projectId} onClose={() => setDeleting(false)}
          onDeleted={() => void navigate({ to: '/' })} />
      ) : null}
    </>
  );
}
