import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNativeRenameMenu } from '../hooks/useNativeRenameMenu';
import { nativeChatMenus } from '../platform/chatMenu';
import { useSession } from '../session';
import { AppIcon } from './AppIcon';
import { Button } from './ui/button';
import { Modal } from './ui/Modal';

export function TitleMenu({ title, titleLabel, testId, onRename }: {
  title: string;
  titleLabel: string;
  testId: string;
  onRename: (title: string) => Promise<unknown>;
}) {
  const { t } = useSession();
  const [editing, setEditing] = useState(false);
  const { openMenu, menuError } = useNativeRenameMenu(title);

  const caption = <>
    <span className="title-menu-text" data-testid={testId}>{title}</span>
    <AppIcon name="chevron" size={14} className="title-menu-chevron" />
  </>;

  return <>
    {nativeChatMenus ? (
      <Button variant="ghost" className="title-menu" title={title} aria-haspopup="menu"
        data-testid="title-menu" onClick={(event) => void openMenu(event.currentTarget, {
          renameLabel: t('nav.rename'), deleteLabel: t('nav.delete'), deleteDisabled: true,
          onRename: () => setEditing(true),
        })}>
        {caption}
      </Button>
    ) : (
      <div className="title-menu" title={title}>
        {caption}
        <select data-testid="title-menu" aria-label={title} value=""
          onChange={(event) => { if (event.target.value === 'rename') setEditing(true); }}>
          <option value="" disabled>{title}</option>
          <option value="rename">{t('nav.rename')}</option>
          <option value="delete" disabled>{t('nav.delete')}</option>
        </select>
      </div>
    )}
    {menuError && <span role="alert" className="note">{t('error.generic')}</span>}
    {editing && <RenameTitle title={title} label={titleLabel} onRename={onRename} onClose={() => setEditing(false)} />}
  </>;
}

export function RenameTitle({ title, label, onRename, onClose }: {
  title: string;
  label: string;
  onRename: (title: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useSession();
  const [draft, setDraft] = useState(title);
  const mutation = useMutation({ mutationFn: onRename, onSuccess: onClose });
  const next = draft.trim();

  return <Modal title={t('nav.rename')} onClose={onClose} busy={mutation.isPending}>
    <form className="dialog-form" onSubmit={(event) => {
      event.preventDefault();
      if (next && !mutation.isPending) mutation.mutate(next);
    }}>
      <label>{label}<input autoFocus required value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
      {mutation.isError && <p role="alert" className="note">{t('error.generic')}</p>}
      <div className="dialog-actions">
        <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>{t('project.cancel')}</Button>
        <Button type="submit" disabled={!next || mutation.isPending}>{t('project.saveChanges')}</Button>
      </div>
    </form>
  </Modal>;
}
