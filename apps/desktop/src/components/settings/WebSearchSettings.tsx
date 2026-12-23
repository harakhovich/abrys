import { deleteWebSearchKey, readWebSearchKeyPreview, readWebSearchSettings, saveWebSearchKey, setWebSearchEnabled } from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { ctx, isMockMode } from '../../app';
import { memoryKeychain, tauriDeleteSecret, tauriGetSecret, tauriSetSecret } from '../../platform/keychain';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { Switch } from '../ui/Switch';

type FailedAction = 'save' | 'toggle' | 'delete';

export function WebSearchSettings({ adding, onAddingChange, onBusyChange }: {
  adding: boolean;
  onAddingChange: (adding: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useSession();
  const client = useQueryClient();
  const hintId = useId();
  const permissionId = useId();
  const [key, setKey] = useState('');
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const [failedAction, setFailedAction] = useState<FailedAction | null>(null);
  // Back and Escape return to the entry action without saving.
  const focusEntry = useRef(false);
  useEffect(() => {
    if (!focusEntry.current || adding) return;
    focusEntry.current = false;
    document.querySelector<HTMLElement>('[data-testid="search-add-key"]')?.focus();
  }, [adding]);
  useEffect(() => { if (!adding) setKey(''); }, [adding]);
  const settings = useQuery({ queryKey: ['web-search-settings'], queryFn: () => readWebSearchSettings(ctx) });
  const secrets = isMockMode ? memoryKeychain : { getSecret: tauriGetSecret, setSecret: tauriSetSecret, deleteSecret: tauriDeleteSecret };
  const keyPreview = useQuery({
    queryKey: ['web-search-key-preview'], queryFn: () => readWebSearchKeyPreview(secrets.getSecret),
    enabled: settings.data?.configured === true, staleTime: Infinity, retry: false,
  });
  const mutation = useMutation({
    mutationFn: (action: { type: 'save' | 'delete' } | { type: 'toggle'; enabled: boolean }) => action.type === 'save' ? saveWebSearchKey(ctx, key, secrets)
      : action.type === 'toggle' ? setWebSearchEnabled(ctx, action.enabled) : deleteWebSearchKey(ctx, secrets),
    onMutate: () => { onBusyChange(true); setFailedAction(null); },
    onSuccess: (_data, action) => { setKey(''); if (action.type === 'delete') client.setQueryData(['web-search-key-preview'], null); },
    onError: (_error, action) => setFailedAction(action.type),
    onSettled: async (_data, error, action) => {
      try {
        await client.invalidateQueries({ queryKey: ['web-search-settings'] });
        if (!error && action.type === 'save') {
          await client.invalidateQueries({ queryKey: ['web-search-key-preview'] });
          onAddingChange(false);
        }
      }
      finally { setPendingEnabled(null); onBusyChange(false); }
    },
  });
  const showForm = adding && !settings.data?.configured;
  function back() { setKey(''); mutation.reset(); focusEntry.current = true; onAddingChange(false); }
  const rowError = failedAction ? <p role="alert" className="model-form-error" data-testid="search-row-error">{t('error.generic')}</p> : null;
  return <section className="search-settings" data-testid="web-search-settings">
    <div className="settings-section-title">
      {showForm ? <IconButton icon="back" label={t('search.back')} data-testid="search-back" onClick={back} disabled={mutation.isPending} /> : null}
      <h2>{t(showForm ? 'search.addKey' : 'search.settingsTitle')}</h2>
    </div>
    {settings.isPending ? <p className="muted" role="status">{t('project.loading')}</p> : settings.isError ? null : showForm ? (
      <form className="model-form" onSubmit={(event) => { event.preventDefault(); if (key.trim() && !mutation.isPending) mutation.mutate({ type: 'save' }); }}>
        <fieldset disabled={mutation.isPending}>
          <Field label={t('search.apiKey')} error={failedAction === 'save' ? t('error.generic') : null}>
            <input type="password" className="ui-input" value={key} autoFocus autoComplete="off" data-testid="search-key" maxLength={1024}
              onChange={(event) => { setKey(event.target.value); mutation.reset(); }} />
          </Field>
        </fieldset>
        <div className="dialog-actions"><Button type="submit" disabled={!key.trim() || mutation.isPending} data-testid="search-save">{t('settings.save')}</Button></div>
      </form>
    ) : settings.data?.configured ? (
      <><div className="search-settings-group" data-testid="search-permission">
        <div className="settings-row ui-line">
          <label className="ui-line-text" htmlFor={permissionId}>
            <span>{t('search.enabled')}</span>
            <span className="search-setting-hint" id={hintId}>{t('search.enabledHint')}</span>
          </label>
          <Switch id={permissionId} className="ui-line-trailing" aria-label={t('search.enabled')} aria-describedby={hintId}
            checked={pendingEnabled ?? settings.data.enabled} data-testid="search-enabled" disabled={mutation.isPending}
            onChange={(event) => { const enabled = event.currentTarget.checked; setPendingEnabled(enabled); mutation.mutate({ type: 'toggle', enabled }); }} />
        </div>
        {failedAction === 'toggle' ? rowError : null}
      </div><div className="search-settings-group" data-testid="search-connection">
        <div className="settings-row ui-line">
          <div className="ui-line-text">
            <span>Tavily</span>
            <span className="search-setting-hint search-key-preview" data-testid="search-key-preview">{keyPreview.data ?? '••••'}</span>
          </div>
          <div className="ui-line-trailing">
            <IconButton icon="trash" label={t('search.deleteKey')} className="search-delete-key" size="icon" iconSize={18}
              data-testid="search-delete-key" disabled={mutation.isPending} onClick={() => mutation.mutate({ type: 'delete' })} />
          </div>
        </div>
        {failedAction === 'delete' ? rowError : null}
      </div></>
    ) : <><p className="search-intro">{t('search.settingsHint')}</p><Button variant="secondary" className="search-add-key" data-testid="search-add-key" onClick={() => { mutation.reset(); onAddingChange(true); }}>{t('search.addKey')}</Button></>}
    {settings.isError || keyPreview.isError ? <p role="alert">{t('error.generic')}</p> : null}
  </section>;
}
