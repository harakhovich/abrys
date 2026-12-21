import {
  deleteConfiguredModel,
  ensureProfile,
  listPendingSecretDeletions,
  retrySecretDeletions,
  testModelConnection,
  listConfiguredModels,
  readModelRoles,
  readProfile,
  saveCompatibleProvider,
  compatibleModelConfig,
  providerNameFromUrl,
  setDefaultChatModel,
  listSelectableModels,
  ulid,
  type ModelRef,
  type ConfiguredModel,
  type Locale,
} from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCanGoBack, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { checkEmbeddingModel, configureEmbeddingModel, ctx, isMockMode } from '../app';
import { memoryKeychain, tauriDeleteSecret, tauriSetSecret } from '../platform/keychain';
import { useSession, type ThemeName } from '../session';
import { localeNames, locales } from '../i18n';
import { AppIcon } from './AppIcon';
import { Modal } from './ui/Modal';
import { ModelActions } from './settings/ModelActions';
import { LocalModelSettings } from './settings/LocalModelSettings';
import { ProfileSettings } from './settings/ProfileSettings';
import { SettingPicker } from './settings/SettingPicker';
import { connectionTestDeps } from '../platform/connectionTest';
import { WebSearchSettings } from './settings/WebSearchSettings';
import { UpdateSettings } from './settings/UpdateSettings';
import { ConnectionStatus, type ConnectionProbe } from './settings/ConnectionStatus';

export type SettingsTab = 'profile' | 'models' | 'search' | 'appearance' | 'updates';

export function SettingsPage() {
  const { t } = useSession();
  const search = useSearch({ from: '/settings' });
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const dialog = useRef<HTMLDialogElement>(null);
  const queryClient = useQueryClient();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => readModelRoles(ctx) });
  const models = useQuery({ queryKey: ['configured-models'], queryFn: () => listConfiguredModels(ctx.db) });
  const selectable = useQuery({ queryKey: ['models'], queryFn: () => listSelectableModels(ctx.db) });
  const pendingCleanup = useQuery({ queryKey: ['secret-cleanup'], queryFn: () => listPendingSecretDeletions(ctx) });
  const [addingModel, setAddingModel] = useState<'chat' | 'embedding' | null>(null);
  const [addingSearchKey, setAddingSearchKey] = useState(false);
  const [draftProviderId, setDraftProviderId] = useState(ulid);
  const [deletingModel, setDeletingModel] = useState<ConfiguredModel | null>(null);
  const [saving, setSaving] = useState(false);
  const [endpoint, setEndpoint] = useState('');
  const [vision, setVision] = useState(false);
  const [deployment, setDeployment] = useState('');
  const [probes, setProbes] = useState<Record<string, ConnectionProbe>>({});
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [optimisticDefault, setOptimisticDefault] = useState<ModelRef | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState<SettingsTab>(search.tab ?? 'profile');
  const tabs = ['profile', 'models', 'search', 'appearance', 'updates'] as const;
  const tabIcons = { profile: 'user', models: 'model', search: 'search', appearance: 'theme', updates: 'refresh' } as const;
  const tabKeys = { profile: 'settings.tabProfile', models: 'settings.tabModels', search: 'search.settingsTitle', appearance: 'settings.tabAppearance', updates: 'settings.tabUpdates' } as const;
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (!notice || (addingModel && notice.tone === 'error')) return;
    const timer = setTimeout(() => setNotice(null), notice.tone === 'error' ? 10000 : 5000);
    return () => clearTimeout(timer);
  }, [addingModel, notice]);
  function close() {
    if (saving || checking || removal.isPending || defaultChoice.isPending) return;
    if (canGoBack) router.history.back(); else void navigate({ to: '/' });
  }
  function startAdding(kind: 'chat' | 'embedding' = 'chat') { setVision(false); setDraftProviderId(ulid()); setEndpoint(''); setDeployment(''); setApiKey(''); setNotice(null); setAddingModel(kind); }
  function cancelAdding() { setAddingModel(null); setApiKey(''); setNotice(null); }
  async function refreshModels() {
    await Promise.all(['providers', 'roles', 'models', 'configured-models', 'chat', 'project', 'projects', 'chats', 'secret-cleanup'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  }
  const embeddingRef = roles.data?.embedding;
  const embeddingModel = embeddingRef && models.data?.find((model) =>
    model.providerId === embeddingRef.providerId && model.modelId === embeddingRef.modelId);
  const chatModels = models.data?.filter((model) => model.purpose !== 'embedding');

  function embeddingDraft() {
    return {
      endpoint,
      deployment,
      apiKey,
      kind: detectedProvider(endpoint) === 'Azure' ? 'azure_openai' as const : 'openai_compatible' as const,
    };
  }

  const cleanup = useMutation({
    mutationFn: () => retrySecretDeletions(ctx, isMockMode ? memoryKeychain.deleteSecret : tauriDeleteSecret),
    onSettled: refreshModels,
  });
  const removal = useMutation({
    mutationFn: (model: ConfiguredModel) => deleteConfiguredModel(ctx, model, isMockMode ? memoryKeychain.deleteSecret : tauriDeleteSecret),
    onSuccess: async (_, model) => {
      setDeletingModel(null); await refreshModels();
      if (model.purpose === 'embedding') await queryClient.invalidateQueries({ queryKey: ['materials'] });
    },
  });

  const defaultChoice = useMutation({
    mutationFn: (ref: ModelRef) => setDefaultChatModel(ctx, ref),
    onError: () => setNotice({ tone: 'error', text: t('settings.defaultFailed') }),
    onSettled: async () => {
      try { await refreshModels(); }
      finally { setOptimisticDefault(null); }
    },
  });
  function chooseDefault(ref: ModelRef) { setOptimisticDefault(ref); defaultChoice.mutate(ref); }
  function clearNotice() { setNotice(null); }
  function refKey(ref: ModelRef) { return JSON.stringify([ref.providerId, ref.modelId]); }

  function connectionFeedback(result: { ok: boolean; error?: { code: string } | undefined }) {
    const code = result.error?.code;
    const message = code === 'bad_request' ? 'settings.validation'
      : code === 'auth' ? 'error.auth'
      : code === 'not_found' ? 'error.notFound'
      : 'settings.testFail';
    return { tone: result.ok ? 'success' as const : 'error' as const, text: t(result.ok ? 'settings.testOk' : message) };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    if (addingModel === 'embedding') {
      setSaving(true);
      try {
        const result = await configureEmbeddingModel(embeddingDraft());
        if (!result.ok || !('ref' in result)) {
          setNotice(connectionFeedback({ ...result, ok: false }));
          return;
        }
        const detail = t('settings.testOk');
        setProbes((current) => ({ ...current, [refKey(result.ref)]: { state: 'success', detail } }));
        await refreshModels();
        cancelAdding();
        setNotice({ tone: 'success', text: detail });
        void queryClient.invalidateQueries({ queryKey: ['materials'] });
        const refreshMaterials = () => queryClient.invalidateQueries({ queryKey: ['materials'] });
        void result.indexing.then(refreshMaterials, refreshMaterials);
      } catch {
        setNotice({ tone: 'error', text: t('error.generic') });
      } finally {
        setSaving(false);
      }
      return;
    }
    let config: ReturnType<typeof compatibleModelConfig>;
    try { config = compatibleModelConfig(endpoint, deployment); }
    catch { setNotice({ tone: 'error', text: t('settings.validation') }); return; }
    setSaving(true);
    try {
      const id = draftProviderId;
      const result = await testModelConnection(ctx, { source: 'draft', providerId: id, endpoint, modelId: deployment, apiKey }, await connectionTestDeps());
      const feedback = connectionFeedback(result);
      if (!result.ok) {
        setNotice(feedback);
        return;
      }
      const hasSecret = apiKey.trim().length > 0;
      if (hasSecret) {
        if (isMockMode) await memoryKeychain.setSecret(id, apiKey.trim());
        else await tauriSetSecret(id, apiKey.trim());
      }
      await saveCompatibleProvider(ctx, { ...config, id, hasSecret, vision });
      const ref = { providerId: id, modelId: config.models[0]!.modelId };
      setProbes((current) => ({ ...current, [refKey(ref)]: { state: 'success', detail: feedback.text } }));
      setApiKey('');
      await refreshModels();
      setAddingModel(null);
      setNotice(feedback);
    } catch {
      setNotice({ tone: 'error', text: t('error.generic') });
    } finally {
      setSaving(false);
    }
  }

  async function checkConnection(ref: ConfiguredModel) {
    setChecking(true);
    setNotice(null);
    const update = (probe: ConnectionProbe) => setProbes((current) => ({ ...current, [refKey(ref)]: probe }));
    update({ state: 'checking' });
    try {
      const result = ref.purpose === 'embedding'
        ? await checkEmbeddingModel(ref)
        : await testModelConnection(ctx, { source: 'saved', ref }, await connectionTestDeps());
      const feedback = connectionFeedback(result);
      update({ state: feedback.tone, detail: feedback.text });
      setNotice(feedback);
    } catch {
      update({ state: 'error', detail: t('settings.testFail') });
      setNotice({ tone: 'error', text: t('settings.testFail') });
    } finally {
      setChecking(false);
    }
  }

  function renderModelRow(model: ConfiguredModel) {
    const isChat = model.purpose !== 'embedding';
    const isDefault = isChat && chatRole?.providerId === model.providerId && chatRole.modelId === model.modelId;
    const eligible = Boolean(selectable.data?.some((candidate) => candidate.providerId === model.providerId && candidate.modelId === model.modelId));
    const probe = probes[refKey(model)];
    return <li className="model-row" key={refKey(model)} data-testid="provider-row" data-kind={model.providerKind}>
      <span className="model-symbol" aria-hidden="true"><AppIcon name="model" size={22} /></span><div className="model-info"><h3 data-testid="model-name">{model.label || model.modelId}</h3><div className="model-subtitle"><span data-testid="model-host">{modelHost(model)}</span>{probe ? <ConnectionStatus probe={probe} /> : null}</div></div>
      <div className="model-row-actions">{isDefault ? <span className="model-default">{t('settings.defaultModel')}</span> : null}
        {isChat ? <input type="radio" className="model-default-radio" name="default-chat-model" data-testid="model-default-radio" checked={isDefault}
          aria-label={`${t('settings.useAsDefault')}: ${model.label || model.modelId}`} title={t('settings.useAsDefault')}
          disabled={!eligible || checking || saving || defaultChoice.isPending} onChange={() => chooseDefault(model)} /> : null}
        <ModelActions name={model.label || model.modelId} isDefault={isDefault} disabled={checking || saving || defaultChoice.isPending}
          onDefault={isChat && eligible ? () => chooseDefault(model) : undefined}
          onTest={() => void checkConnection(model)} onDelete={() => { removal.reset(); setDeletingModel(model); }} /></div>
    </li>;
  }

  const chatRole = optimisticDefault ?? roles.data?.chat;

  return (
    <dialog ref={dialog} className="settings-dialog" data-testid="settings" aria-labelledby="settings-title"
      onCancel={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); if (saving || checking) return; if (addingModel) cancelAdding(); else if (addingSearchKey) setAddingSearchKey(false); else close(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
      }}>
      <header className="settings-header"><h1 id="settings-title">{t('settings.title')}</h1><button type="button" className="settings-icon-button" data-testid="close-settings" aria-label={t('a11y.close')} onClick={close} disabled={saving || checking || removal.isPending || defaultChoice.isPending}><AppIcon name="close" /></button></header>
      <div className="settings-layout">
        <nav className="settings-tabs" role="tablist" aria-label={t('settings.title')} onKeyDown={(event) => {
          const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
          if (!keys.includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (tabs.indexOf(tab) + (['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1) + tabs.length) % tabs.length;
          setTab(tabs[next]!); cancelAdding(); setAddingSearchKey(false);
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
        }}>
          {tabs.map((name) => <button key={name} type="button" role="tab" id={`settings-tab-${name}`} aria-controls="settings-panel" className="settings-tab" data-testid={`tab-${name}`} aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} disabled={saving || checking}
            onClick={() => { setTab(name); cancelAdding(); setAddingSearchKey(false); }}><AppIcon name={tabIcons[name]} size={19} /><span>{t(tabKeys[name])}</span></button>)}
        </nav>
        <div className="settings-panel" id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`} tabIndex={0}>
        {tab === 'appearance' ? (
        <section className="settings-section">
          <h2>{t('settings.appearance')}</h2>
          <div className="settings-list">
            <div className="settings-row">
              <span className="settings-row-label">{t('settings.language')}</span>
              <LanguageSetting />
            </div>
            <div className="settings-row">
              <span className="settings-row-label">{t('settings.theme')}</span>
              <ThemeSetting />
            </div>
          </div>
        </section>
        ) : null}
        {tab === 'updates' ? <UpdateSettings /> : null}
        {tab === 'models' ? (
        <section className="models-settings">
          {Boolean(pendingCleanup.data?.length) ? <div className="note" role="status" data-testid="secret-cleanup-pending"><p>{t('settings.secretCleanupPending')}</p><button type="button" className="btn secondary" data-testid="retry-secret-cleanup" disabled={cleanup.isPending} onClick={() => cleanup.mutate()}>{t('settings.retrySecretCleanup')}</button></div> : null}
          {!addingModel ? <><div className="models-heading"><h2>{t('settings.models')}</h2>
            {Boolean(chatModels?.length) ? <button type="button" className="model-add-icon" data-testid="add-model" aria-label={t('settings.addModel')} title={t('settings.addModel')} onClick={() => startAdding()} disabled={checking || saving}><AppIcon name="plus" size={22} /></button> : null}
          </div>
          {models.isPending ? <p className="project-empty" role="status">{t('project.loading')}</p> : models.isError ? <p role="alert">{t('error.generic')}</p> : !chatModels?.length ? (
            <div className="models-empty" data-testid="models-empty"><p>{t('settings.noModels')}</p><button type="button" className="btn" data-testid="add-model" onClick={() => startAdding()} disabled={checking || saving}>{t('settings.addModel')}</button></div>
          ) : <ul className="models-list" data-testid="models-list">{chatModels?.map(renderModelRow)}</ul>}</> : null}
          <p className="sr-only" data-testid="saved-role">{chatRole?.modelId ?? '—'}</p>
          {!addingModel ? <LocalModelSettings /> : null}
          {!addingModel ? <section className="embedding-settings" data-testid="embedding-settings" aria-labelledby="embedding-heading">
            <div className="models-heading"><h2 id="embedding-heading">{t('settings.embeddingTitle')}</h2></div>
            {roles.isPending || models.isPending ? <p className="project-empty" role="status">{t('project.loading')}</p>
              : roles.isError || models.isError || (embeddingRef && !embeddingModel) ? <p role="alert">{t('error.generic')}</p>
              : embeddingModel ? <ul className="models-list">{renderModelRow(embeddingModel)}</ul>
              : <div className="models-empty">
                  <p>{t('settings.embeddingNotConfigured')}</p>
                  <button type="button" className="btn" data-testid="add-embedding-model" onClick={() => startAdding('embedding')} disabled={saving || checking}>
                    {t('settings.addModel')}
                  </button>
                  <p className="muted">{t('settings.embeddingSearchLimited')}</p>
                </div>}
          </section> : null}
          {addingModel ? <div className="settings-add-model"><div className="models-heading"><div className="settings-section-title"><button type="button" className="settings-icon-button" aria-label={t('settings.backToModels')} onClick={cancelAdding} disabled={saving || checking}><AppIcon name="back" /></button><h2>{t('settings.addModel')}</h2></div></div>
          <form onSubmit={(event) => void save(event)} className="model-form">
          <fieldset disabled={saving || checking}>
            <label>
              <span className="model-url-label">{t('settings.endpoint')}{endpoint.trim() ? <span className="muted">{detectedProvider(endpoint)}</span> : null}</span>
              <input value={endpoint} placeholder="https://api.example.com/v1" autoFocus inputMode="url" onChange={(event) => { setEndpoint(event.target.value); clearNotice(); }} data-testid="provider-endpoint" required />
            </label>
            <label>
              {t('settings.modelId')}
              <input value={deployment} onChange={(event) => { setDeployment(event.target.value); clearNotice(); }} data-testid="provider-deployment" required />
            </label>
            <label>
              {t('settings.key')}
              <input type="password" value={apiKey} onChange={(event) => { setApiKey(event.target.value); clearNotice(); }} data-testid="provider-key" autoComplete="off" />
            </label>
            {addingModel === 'chat' ? <label className="model-vision-toggle">
              <span>{t('reader.vision')}</span>
              <input type="checkbox" role="switch" {...{ switch: '' }} className="search-toggle" data-testid="provider-vision"
                checked={vision}
                ref={(node) => { if (node) node.dataset.nativeSwitch = String('switch' in node); }}
                onChange={(event) => setVision(event.target.checked)} />
            </label> : null}
            </fieldset>
            {notice?.tone === 'error' ? <p className="model-form-error" role="alert" data-testid="settings-message">{notice.text}</p> : null}
            {saving ? <span className="sr-only" role="status">{t('settings.checkingConnection')}</span> : null}
            <div className="dialog-actions">
              <button className="btn" type="submit" disabled={saving || checking} data-testid="provider-save">
                {saving ? t('settings.checkingConnection') : t('settings.save')}
              </button>
            </div>
          </form>
          </div> : null}
        </section>
        ) : null}
        {tab === 'search' ? <WebSearchSettings adding={addingSearchKey} onAddingChange={setAddingSearchKey} onBusyChange={setSaving} /> : null}
        {tab === 'profile' ? <ProfileSettings onBusyChange={setSaving} /> : null}
        </div>
      </div>
      {notice && !(addingModel && notice.tone === 'error') ? <div className={`settings-notice ${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'} data-testid="settings-notice"><AppIcon name={notice.tone === 'success' ? 'check' : 'close'} size={18} /><span data-testid="settings-message">{notice.text}</span><button type="button" className="settings-icon-button" aria-label={t('a11y.close')} onClick={() => setNotice(null)}><AppIcon name="close" size={16} /></button></div> : null}
      {deletingModel ? <Modal title={t('settings.deleteModel')} busy={removal.isPending} onClose={() => setDeletingModel(null)}>
        <p className="delete-model-name">{deletingModel.label || deletingModel.modelId}</p><p className="muted">{t('settings.deleteModelConfirm')}</p>
        {removal.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
        <div className="dialog-actions"><button type="button" className="btn secondary" disabled={removal.isPending} onClick={() => setDeletingModel(null)}>{t('project.cancel')}</button><button type="button" className="btn danger" data-testid="confirm-delete-model" disabled={removal.isPending} onClick={() => removal.mutate(deletingModel)}>{t('settings.deleteModel')}</button></div>
      </Modal> : null}
    </dialog>
  );
}

function LanguageSetting() {
  const { t, locale, setLocale, setProfile } = useSession();
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ['profile'], queryFn: () => readProfile(ctx) });
  const [error, setError] = useState(false);
  const change = useMutation({
    mutationFn: async (next: Locale) => {
      if (!profile.data) throw new Error('profile missing');
      return ensureProfile(ctx, { displayName: profile.data.displayName, uiLocale: next });
    },
    onSuccess: (saved) => {
      setError(false);
      setProfile(saved);
      setLocale(saved.uiLocale);
      queryClient.setQueryData(['profile'], saved);
    },
    onError: () => setError(true),
  });
  return <div className="settings-control">
    {profile.data ? <SettingPicker
      label={t('settings.language')}
      value={locale}
      options={locales.map((value) => ({ value, label: localeNames[value] }))}
      onChange={(next) => change.mutate(next)}
      testId="settings-locale"
      disabled={change.isPending}
    /> : null}
    {error ? <span role="alert" className="note">{t('error.generic')}</span> : null}
  </div>;
}

function ThemeSetting() {
  const { t, theme, setTheme } = useSession();
  const options: ReadonlyArray<{ value: ThemeName; label: string }> = [
    { value: 'light', label: t('theme.light') },
    { value: 'dark', label: t('theme.dark') },
    { value: 'system', label: t('theme.system') },
  ];
  return <div className="settings-control">
    <SettingPicker label={t('settings.theme')} value={theme} options={options} onChange={setTheme} testId="theme-picker" />
  </div>;
}

function detectedProvider(endpoint: string): string {
  try { return providerNameFromUrl(endpoint); } catch { return ''; }
}

function modelHost(model: ConfiguredModel): string {
  return detectedProvider(model.baseUrl);
}
