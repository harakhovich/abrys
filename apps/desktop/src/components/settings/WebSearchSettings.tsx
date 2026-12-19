import { deleteWebSearchKey, readWebSearchKeyPreview, readWebSearchSettings, saveWebSearchKey, setWebSearchEnabled } from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { ctx, isMockMode } from '../../app';
import { memoryKeychain, tauriDeleteSecret, tauriGetSecret, tauriSetSecret } from '../../platform/keychain';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';
import { Button } from '../ui/button';
import { IconButton } from '../ui/IconButton';

export function WebSearchSettings({ adding, onAddingChange, onBusyChange }: {
  adding: boolean;
  onAddingChange: (adding: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useSession();
  const client = useQueryClient();
  const hintId = useId();
  const [key, setKey] = useState('');
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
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
    onMutate: () => onBusyChange(true),
    onSuccess: (_data, action) => { setKey(''); if (action.type === 'delete') client.setQueryData(['web-search-key-preview'], null); },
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
  function back() { setKey(''); mutation.reset(); onAddingChange(false); }
  return <section className="search-settings" data-testid="web-search-settings">
    <div className="settings-section-title">
      {showForm ? <button type="button" className="settings-icon-button" data-testid="search-back" aria-label={t('search.back')} onClick={back} disabled={mutation.isPending}><AppIcon name="back" /></button> : null}
      <h2>{t(showForm ? 'search.addKey' : 'search.settingsTitle')}</h2>
    </div>
    {settings.isPending ? <p className="muted" role="status">{t('project.loading')}</p> : settings.isError ? null : showForm ? (
      <form className="model-form" onSubmit={(event) => { event.preventDefault(); if (key.trim() && !mutation.isPending) mutation.mutate({ type: 'save' }); }}>
        <fieldset disabled={mutation.isPending}>
          <label>{t('search.apiKey')}<input type="password" value={key} autoFocus autoComplete="off" data-testid="search-key" maxLength={1024}
            onChange={(event) => { setKey(event.target.value); mutation.reset(); }} /></label>
        </fieldset>
        <div className="dialog-actions"><Button type="submit" disabled={!key.trim() || mutation.isPending} data-testid="search-save">{t('settings.save')}</Button></div>
      </form>
    ) : settings.data?.configured ? (
      <><div className="search-settings-group" data-testid="search-permission">
        <label className="search-settings-row search-toggle-row">
          <span className="search-setting-copy"><span>{t('search.enabled')}</span><span className="search-setting-hint" id={hintId}>{t('search.enabledHint')}</span></span>
          <input type="checkbox" role="switch" {...{ switch: '' }} className="search-toggle" checked={pendingEnabled ?? settings.data.enabled}
            ref={(node) => { if (node) node.dataset.nativeSwitch = String('switch' in node); }}
            aria-label={t('search.enabled')} aria-describedby={hintId} data-testid="search-enabled" disabled={mutation.isPending} onChange={(event) => { const enabled = event.currentTarget.checked; setPendingEnabled(enabled); mutation.mutate({ type: 'toggle', enabled }); }} />
        </label>
      </div><div className="search-settings-group" data-testid="search-connection">
        <div className="search-settings-row">
          <div className="search-setting-copy"><span>Tavily</span><span className="search-setting-hint search-key-preview" data-testid="search-key-preview">{keyPreview.data ?? '••••'}</span></div>
          <IconButton icon="trash" label={t('search.deleteKey')} className="search-delete-key" size="icon" iconSize={18}
            data-testid="search-delete-key" disabled={mutation.isPending} onClick={() => mutation.mutate({ type: 'delete' })} />
        </div>
      </div></>
    ) : <><p className="search-intro">{t('search.settingsHint')}</p><Button variant="secondary" className="search-add-key" data-testid="search-add-key" onClick={() => { mutation.reset(); onAddingChange(true); }}>{t('search.addKey')}</Button></>}
    {settings.isError || mutation.isError || (settings.data?.configured && keyPreview.isError) ? <p role="alert">{t('error.generic')}</p> : null}
  </section>;
}
