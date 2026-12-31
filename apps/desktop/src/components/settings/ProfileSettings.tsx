import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { resetLocalProfile, saveKnowledgeFeature, saveProfileName } from '../../app';
import { knowledgeFeaturesQueryKey, useKnowledgeFeatures } from '../../hooks/useKnowledgeFeatures';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { Modal } from '../ui/Modal';
import { Switch } from '../ui/Switch';

export function ProfileSettings({ onBusyChange }: { onBusyChange: (busy: boolean) => void }) {
  const { t, profile, setProfile } = useSession();
  const client = useQueryClient();
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState(false);

  const knowledge = useKnowledgeFeatures();
  const toggleKnowledge = useMutation({
    mutationFn: saveKnowledgeFeature,
    onSuccess: (features) => client.setQueryData(knowledgeFeaturesQueryKey, features),
  });

  const rename = useMutation({
    mutationFn: saveProfileName,
    onMutate: () => onBusyChange(true),
    onSuccess: (saved) => {
      setProfile(saved);
      client.setQueryData(['profile'], saved);
      setEditingName(false);
    },
    onSettled: () => onBusyChange(false),
  });

  const deletion = useMutation({
    mutationFn: resetLocalProfile,
    onMutate: () => onBusyChange(true),
    onSuccess: () => window.location.replace('/onboarding'),
    onSettled: () => onBusyChange(false),
  });

  function startEditingName() {
    rename.reset();
    setName(profile?.displayName ?? '');
    setEditingName(true);
  }

  function saveName(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (next && !rename.isPending) rename.mutate(next);
  }

  return <section className="settings-section" data-testid="profile-settings">
    <h2>{t('settings.profile')}</h2>
    <div className="settings-row ui-line">
      <div className="ui-line-text">
        <span className="settings-row-title">{t('settings.name')}</span>
        <span className="settings-row-hint">{t('settings.nameHint')}</span>
      </div>
      <div className="ui-line-trailing settings-profile-value">
        <span className="settings-row-value" data-testid="profile-name">{profile?.displayName}</span>
        <IconButton icon="edit" size="icon" label={t('settings.editName')} data-testid="edit-name" disabled={!profile || rename.isPending} onClick={startEditingName} />
      </div>
    </div>
    {(['map', 'notes'] as const).map((feature) => {
      const id = `profile-knowledge-${feature}`;
      const hintId = `${id}-hint`;
      return <div key={feature} className="settings-row ui-line">
        <label className="ui-line-text" htmlFor={id}>
          <span className="settings-row-title">{t(`settings.knowledge.${feature}`)}</span>
          <span className="settings-row-hint" id={hintId}>{t(`settings.knowledge.${feature}Hint`)}</span>
        </label>
        <Switch id={id} className="ui-line-trailing" aria-describedby={hintId}
          aria-label={t(`settings.knowledge.${feature}`)} data-testid={id}
          checked={toggleKnowledge.isPending && toggleKnowledge.variables.feature === feature
            ? toggleKnowledge.variables.enabled : knowledge.data?.[feature] ?? false} disabled={!knowledge.data || toggleKnowledge.isPending}
          onChange={(event) => toggleKnowledge.mutate({ feature, enabled: event.currentTarget.checked })} />
      </div>;
    })}
    {knowledge.isError || toggleKnowledge.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
    <div className="settings-row ui-line">
      <div className="ui-line-text">
        <span className="settings-row-title">{t('settings.deleteAccount')}</span>
        <span className="settings-row-hint">{t('settings.deleteAccountHint')}</span>
      </div>
      <div className="ui-line-trailing">
        <Button variant="danger" size="action" data-testid="delete-account" disabled={deletion.isPending}
          onClick={() => { deletion.reset(); setDeleting(true); }}>
          {t('nav.delete')}
        </Button>
      </div>
    </div>

    {editingName ? <Modal title={t('settings.editName')} busy={rename.isPending} onClose={() => setEditingName(false)}>
      <form className="dialog-form" onSubmit={saveName}>
        <Field label={t('settings.name')}>
          <input className="ui-input" autoFocus required autoComplete="name" data-testid="profile-name-input" value={name} disabled={rename.isPending}
            onChange={(event) => setName(event.target.value)} />
        </Field>
        {rename.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
        <div className="dialog-actions">
          <Button variant="secondary" disabled={rename.isPending} onClick={() => setEditingName(false)}>{t('project.cancel')}</Button>
          <Button type="submit" data-testid="save-profile-name" disabled={!name.trim() || rename.isPending}>{t('settings.save')}</Button>
        </div>
      </form>
    </Modal> : null}

    {deleting ? <Modal title={t('settings.deleteAccount')} busy={deletion.isPending} onClose={() => setDeleting(false)}>
      <p className="note">{t('settings.deleteAccountConfirm')}</p>
      {deletion.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
      <div className="dialog-actions">
        <Button variant="secondary" autoFocus disabled={deletion.isPending} onClick={() => setDeleting(false)}>{t('project.cancel')}</Button>
        <Button variant="danger" data-testid="confirm-delete-account" disabled={deletion.isPending}
          onClick={() => deletion.mutate()}>
          {t('settings.deleteAccount')}
        </Button>
      </div>
    </Modal> : null}
  </section>;
}
