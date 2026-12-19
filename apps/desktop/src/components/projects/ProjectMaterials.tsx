import { materialFileExtensions } from '@abrys/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { projectChats, reader } from '../../app';
import { materialStatuses, useMaterialActions } from '../../hooks/useMaterials';
import type { ChatListItem } from '../../lib/groupChats';
import { projectEntries } from '../../lib/projectEntries';
import { useSession } from '../../session';
import { useDocumentUnread } from '../../stores/documentUnread';
import { AppIcon } from '../AppIcon';
import { ReadBook } from '../reader/BookActions';
import { RenameTitle } from '../TitleMenu';
import { Button } from '../ui/button';
import { ActionMenu } from '../ActionMenu';

const fileTypes = materialFileExtensions.map((ext) => `.${ext}`).join(',');

export function ProjectMaterials({ projectId }: { projectId: string }) {
  const { t } = useSession();
  const materials = useMaterialActions(projectId);
  const { busy } = materials;
  const chats = useQuery({ queryKey: ['chats', 'project', projectId], queryFn: () => projectChats(projectId) });
  const { documents } = projectEntries(chats.data ?? [], materials.items);
  const [dragging, setDragging] = useState(false);

  return (
    <section
      className="project-panel"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!busy && event.dataTransfer.files.length) materials.upload([...event.dataTransfer.files]);
      }}
    >
      <label className={dragging ? 'material-dropzone dragging' : 'material-dropzone'}>
        <AppIcon name="folder" size={24} />
        <span>{t('project.dropFiles')}</span>
        <span className="muted">{t('project.fileTypes')}</span>
        <input
          className="sr-only"
          data-testid="material-file"
          type="file"
          multiple
          accept={fileTypes}
          disabled={busy}
          onChange={({ currentTarget }) => {
            if (currentTarget.files?.length) materials.upload([...currentTarget.files]);
            currentTarget.value = '';
          }}
        />
      </label>
      <p className="muted">{t('reader.privacy')}</p>
      {materials.importing && (
        <p className="note" role="status">
          {t('project.importing')} {materials.importing}
        </p>
      )}
      {materials.errors.map((name, index) => (
        <p key={index} className="note" role="alert">
          {t('project.uploadError')} {name}
        </p>
      ))}
      {materials.failed && (
        <p className="note" role="alert">
          {t('error.generic')}
        </p>
      )}
      {!materials.loading && !materials.failed && !materials.items.length && !busy && (
        <p className="project-empty">{t('project.emptyMaterials')}</p>
      )}
      <ul className="material-list">
        {documents.map(({ material, chats: related }) => (
          <ProjectMaterialRow key={material.id} projectId={projectId} material={material} chats={related} actions={materials} />
        ))}
      </ul>
      {materials.restore && (
        <Button variant="secondary" data-testid="undo-delete" disabled={busy} onClick={materials.restore}>
          {t('project.undo')}
        </Button>
      )}
    </section>
  );
}

type Actions = ReturnType<typeof useMaterialActions>;
type Material = Actions['items'][number];

function ProjectMaterialRow({ projectId, material, chats, actions }: {
  projectId: string;
  material: Material;
  chats: ChatListItem[];
  actions: Actions;
}) {
  const { t } = useSession();
  const [renaming, setRenaming] = useState(false);
  const [failed, setFailed] = useState(false);
  const { id, title, author, status, kind } = material;
  const unread = useDocumentUnread((state) => chats.reduce((sum, chat) =>
    sum + (chat.unreadCount ?? 0) + (state.responses[chat.id] ?? 0), 0));
  async function remove() {
    setFailed(false);
    try {
      if ((chats.length || (await reader(projectId, id).discussions()).length) && !window.confirm(t('reader.confirm'))) return;
      await actions.remove(id);
    } catch {
      setFailed(true);
    }
  }
  return <li data-testid="material-row">
    <div className="material-details">
      <div className="chat-row"><ReadBook projectId={projectId} materialId={id} title={title} unread={unread} /></div>
      <div className="project-document-meta">
        {author && <span className="material-author" title={author}>{author}</span>}
        <span className={`material-status ${status}`} data-testid="material-status">{t(materialStatuses[status] ?? 'material.queued')}</span>
      </div>
    </div>
    <ActionMenu title={title} disabled={actions.busy} actions={[
      { id: 'rename', label: t('nav.rename'), run: () => setRenaming(true) },
      { id: 'reindex', label: t('project.reindex'), disabled: status === 'parsing' || (status === 'needs_ocr' && kind !== 'pdf'),
        run: () => actions.reindex(id) },
      { id: 'delete', label: t('project.deleteMaterial'), run: () => void remove() },
    ]} />
    {failed && <p role="alert">{t('error.generic')}</p>}
    {renaming && <RenameTitle title={title} label={t('reader.fileTitle')} onClose={() => setRenaming(false)}
      onRename={(name) => actions.rename(id, name)} />}
  </li>;
}
