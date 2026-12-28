import {
  deleteConfiguredModel,
  deleteLocalModel,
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
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { checkEmbeddingModel, configureEmbeddingModel, ctx, isMockMode } from '../app';
import { memoryKeychain, tauriDeleteSecret, tauriSetSecret } from '../platform/keychain';
import { useSession, type ThemeName } from '../session';
import { localeNames, locales } from '../i18n';
import { AppIcon } from './AppIcon';
import { Button } from './ui/button';
import { Field } from './ui/Field';
import { IconButton } from './ui/IconButton';
import { Modal } from './ui/Modal';
import { Switch } from './ui/Switch';
import { ModelRow } from './settings/ModelRow';
import { LocalModelCatalog } from './settings/LocalModelCatalog';
import {
  canRunLocalModels, installedModelsKey, listInstalledModels, localAvailabilityKey, localProviderId, removeLocalModel,
  type InstalledModel,
} from '../localModels';
import { ProfileSettings } from './settings/ProfileSettings';
import { SettingPicker } from './settings/SettingPicker';
import { connectionTestDeps } from '../platform/connectionTest';
import { WebSearchSettings } from './settings/WebSearchSettings';
import { UpdateSettings } from './settings/UpdateSettings';
import { MemoryView } from './memory/MemoryView';
import { type ConnectionProbe } from './settings/ConnectionStatus';

export type SettingsTab = 'profile' | 'memory' | 'models' | 'search' | 'appearance' | 'updates';

/** Inner tabs of the Models settings panel. Remote is always present; Local only with capability. */
export type ModelsSubtab = 'remote' | 'local' | 'embeddings';

type ModelField = 'endpoint' | 'deployment' | 'key';

export function SettingsPage() {
  const { t } = useSession();
  const search = useSearch({ from: '/settings' });
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => readModelRoles(ctx) });
  const models = useQuery({ queryKey: ['configured-models'], queryFn: () => listConfiguredModels(ctx.db) });
  const selectable = useQuery({ queryKey: ['models'], queryFn: () => listSelectableModels(ctx.db) });
  const pendingCleanup = useQuery({ queryKey: ['secret-cleanup'], queryFn: () => listPendingSecretDeletions(ctx) });
  const localAvailable = useQuery({ queryKey: localAvailabilityKey, queryFn: canRunLocalModels, staleTime: Infinity });
  const installed = useQuery({ queryKey: installedModelsKey, queryFn: ({ signal }) => listInstalledModels(signal), enabled: localAvailable.data === true });
  const [addingModel, setAddingModel] = useState<'chat' | 'embedding' | 'local' | null>(null);
  const [addingSearchKey, setAddingSearchKey] = useState(false);
  const [draftProviderId, setDraftProviderId] = useState(ulid);
  const [deletingModel, setDeletingModel] = useState<ConfiguredModel | null>(null);
  const [deletingLocalModel, setDeletingLocalModel] = useState<InstalledModel | null>(null);
  const [modelsSubtab, setModelsSubtab] = useState<ModelsSubtab>('remote');
  const [saving, setSaving] = useState(false);
  const [endpoint, setEndpoint] = useState('');
  const [vision, setVision] = useState(false);
  const [deployment, setDeployment] = useState('');
  const [probes, setProbes] = useState<Record<string, ConnectionProbe>>({});
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [optimisticDefault, setOptimisticDefault] = useState<ModelRef | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [fieldError, setFieldError] = useState<{ field: ModelField; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState<SettingsTab>(search.tab ?? 'profile');
  const modelForm = useRef<HTMLFormElement>(null);
  const visionId = useId();
  const modelEntry = useRef<HTMLButtonElement>(null);
  const selectedModelTab = useRef<HTMLButtonElement>(null);
  const restoreModelFocus = useRef(false);
  const submittingModel = useRef(false);
  const tabs = ['profile', 'models', 'search', 'appearance', 'memory', 'updates'] as const;
  const tabIcons = { profile: 'user', memory: 'pin', models: 'model', search: 'search', appearance: 'theme', updates: 'refresh' } as const;
  const tabKeys = { profile: 'settings.tabProfile', memory: 'settings.tabMemory', models: 'settings.tabModels', search: 'search.settingsTitle', appearance: 'settings.tabAppearance', updates: 'settings.tabUpdates' } as const;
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
    if (saving || checking || removal.isPending || localRemoval.isPending || defaultChoice.isPending) return;
    dialog.current?.close();
    if (canGoBack) router.history.back(); else void navigate({ to: '/' });
  }
  function startAdding(kind: 'chat' | 'embedding' = 'chat') { setVision(false); setDraftProviderId(ulid()); setEndpoint(''); setDeployment(''); setApiKey(''); setFieldError(null); setNotice(null); setAddingModel(kind); }
  function startAddingLocal() {
    if (panel.current) panel.current.scrollTop = 0;
    setNotice(null);
    setAddingModel('local');
  }
  function cancelAdding() { setAddingModel(null); setApiKey(''); setFieldError(null); setNotice(null); }
  function returnToModels() { restoreModelFocus.current = true; cancelAdding(); }
  async function refreshModels() {
    await Promise.all(['providers', 'roles', 'models', 'configured-models', 'chat', 'project', 'projects', 'chats', 'secret-cleanup'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  }
  const embeddingRef = roles.data?.embedding;
  const embeddingModel = embeddingRef && models.data?.find((model) =>
    model.providerId === embeddingRef.providerId && model.modelId === embeddingRef.modelId);
  const chatModels = models.data?.filter((model) => model.purpose !== 'embedding');
  const modelsSubtabs: ModelsSubtab[] = localAvailable.data === true ? ['remote', 'local', 'embeddings'] : ['remote', 'embeddings'];
  const activeModelsSubtab: ModelsSubtab = modelsSubtabs.includes(modelsSubtab) ? modelsSubtab : 'remote';
  const modelsSubtabLabels: Record<ModelsSubtab, string> = {
    remote: t('settings.modelsRemote'), local: t('settings.modelsLocal'), embeddings: t('settings.modelsEmbeddings'),
  };
  // The compact + sits in the tab toolbar and acts on the selected Remote or
  // Local tab. An empty list keeps its centered text button instead.
  const modelsAdd = activeModelsSubtab === 'remote' && Boolean(chatModels?.length)
    ? { testId: 'add-model', run: () => startAdding() }
    : activeModelsSubtab === 'local' && Boolean(installed.data?.length)
      ? { testId: 'add-local-model', run: startAddingLocal }
      : null;

  // After the add form closes, move focus to the entry action that opened it.
  // The effect runs once the replacement list has rendered.
  useEffect(() => {
    if (!restoreModelFocus.current || addingModel || saving) return;
    restoreModelFocus.current = false;
    (modelEntry.current ?? selectedModelTab.current)?.focus();
  }, [addingModel, saving]);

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
    // The deleted model is remote, so it is never in the local inventory.
    // Pass the installed local models so the chat default can fall back to one.
    mutationFn: (model: ConfiguredModel) => deleteConfiguredModel(ctx, model, isMockMode ? memoryKeychain.deleteSecret : tauriDeleteSecret, {
      localProviderId,
      modelIds: (installed.data ?? []).map((candidate) => candidate.modelId),
    }),
    onSuccess: async (_, model) => {
      setDeletingModel(null); await refreshModels();
      if (model.purpose === 'embedding') await queryClient.invalidateQueries({ queryKey: ['materials'] });
    },
  });
  const localRemoval = useMutation({
    mutationFn: (model: InstalledModel) => deleteLocalModel(ctx, model.modelId, {
      localProviderId,
      modelIds: (installed.data ?? []).filter((candidate) => candidate.modelId !== model.modelId).map((candidate) => candidate.modelId),
      removeFiles: removeLocalModel,
    }),
    onSuccess: async () => {
      setDeletingLocalModel(null);
      await refreshModels();
      // The section list and the chat picker share this key.
      await queryClient.invalidateQueries({ queryKey: installedModelsKey });
    },
  });

  const defaultChoice = useMutation({
    mutationFn: (ref: ModelRef) => ref.providerId === localProviderId
      ? setDefaultChatModel(ctx, ref, { localProviderId, localModelIds: installed.data?.map((model) => model.modelId) ?? [] })
      : setDefaultChatModel(ctx, ref),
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

  // An authentication failure identifies the key field, so it is shown there
  // with focus. Other failures are ambiguous and stay near the submit action.
  // The focus effect below runs after the fieldset is enabled again, because a
  // disabled input cannot take focus.
  function reportSaveFailure(result: { ok: boolean; error?: { code: string } | undefined }) {
    const feedback = connectionFeedback({ ...result, ok: false });
    if (result.error?.code === 'auth') {
      setFieldError({ field: 'key', text: feedback.text });
      return;
    }
    setNotice(feedback);
  }
  useEffect(() => {
    if (!saving && fieldError) {
      const input = modelForm.current?.elements.namedItem(fieldError.field);
      if (input instanceof HTMLInputElement) input.focus();
    }
  }, [fieldError, saving]);

  function clearFieldError(field: ModelField) {
    if (fieldError?.field === field) setFieldError(null);
    clearNotice();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (submittingModel.current || checking) return;
    setNotice(null);
    setFieldError(null);
    if (!deployment.trim()) {
      setFieldError({ field: 'deployment', text: t('settings.validation') });
      return;
    }
    submittingModel.current = true;
    try {
      if (addingModel === 'embedding') {
        setSaving(true);
        const result = await configureEmbeddingModel(embeddingDraft());
        if (!result.ok || !('ref' in result)) {
          reportSaveFailure(result);
          return;
        }
        const detail = t('settings.testOk');
        setProbes((current) => ({ ...current, [refKey(result.ref)]: { state: 'success', detail } }));
        await refreshModels();
        returnToModels();
        setNotice({ tone: 'success', text: detail });
        void queryClient.invalidateQueries({ queryKey: ['materials'] });
        const refreshMaterials = () => queryClient.invalidateQueries({ queryKey: ['materials'] });
        void result.indexing.then(refreshMaterials, refreshMaterials);
        return;
      }
      let config: ReturnType<typeof compatibleModelConfig>;
      try { config = compatibleModelConfig(endpoint, deployment); }
      catch { setFieldError({ field: 'endpoint', text: t('settings.validation') }); return; }
      setSaving(true);
      const id = draftProviderId;
      const result = await testModelConnection(ctx, { source: 'draft', providerId: id, endpoint, modelId: deployment, apiKey }, await connectionTestDeps());
      const feedback = connectionFeedback(result);
      if (!result.ok) {
        reportSaveFailure(result);
        return;
      }
      const hasSecret = apiKey.trim().length > 0;
      if (hasSecret) {
        if (isMockMode) await memoryKeychain.setSecret(id, apiKey.trim());
        else await tauriSetSecret(id, apiKey.trim());
      }
      await saveCompatibleProvider(ctx, { ...config, id, hasSecret, vision, ...(result.chatApi ? { checkedApi: result.chatApi } : {}) });
      const ref = { providerId: id, modelId: config.models[0]!.modelId };
      setProbes((current) => ({ ...current, [refKey(ref)]: { state: 'success', detail: feedback.text } }));
      await refreshModels();
      returnToModels();
      setNotice(feedback);
    } catch {
      setNotice({ tone: 'error', text: t('error.generic') });
    } finally {
      submittingModel.current = false;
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
    return <ModelRow key={refKey(model)} name={model.label || model.modelId} host={modelHost(model)} kind={model.providerKind}
      showDefault={isChat} isDefault={isDefault} eligible={eligible} probe={probe}
      onDefault={isChat && eligible ? () => chooseDefault(model) : undefined}
      onTest={() => void checkConnection(model)}
      onDelete={() => { removal.reset(); setDeletingModel(model); }}
      disabled={checking || saving || defaultChoice.isPending} />;
  }

  function renderLocalRow(model: InstalledModel) {
    const isDefault = chatRole?.providerId === model.providerId && chatRole.modelId === model.modelId;
    return <ModelRow key={model.modelId} name={model.label} host={t('localModels.onThisMac')}
      showDefault isDefault={isDefault} eligible={installed.isSuccess}
      onDefault={() => chooseDefault({ providerId: model.providerId, modelId: model.modelId })}
      onDelete={() => { localRemoval.reset(); setDeletingLocalModel(model); }}
      disabled={checking || saving || defaultChoice.isPending} />;
  }

  const chatRole = optimisticDefault ?? roles.data?.chat;

  return (
    <dialog ref={dialog} className="settings-dialog" data-testid="settings" aria-labelledby="settings-title"
      onCancel={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); if (saving || checking) return; if (addingModel) returnToModels(); else if (addingSearchKey) setAddingSearchKey(false); else close(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
      }}>
      <header className="settings-header"><h1 id="settings-title">{t('settings.title')}</h1><IconButton icon="close" size="icon" label={t('a11y.close')} data-testid="close-settings" onClick={close} disabled={saving || checking || removal.isPending || localRemoval.isPending || defaultChoice.isPending} /></header>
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
        <div ref={panel} className="settings-panel" id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`} tabIndex={0}>
        {tab === 'appearance' ? (
        <section className="settings-section">
          <h2>{t('settings.appearance')}</h2>
          <div className="settings-list">
            <div className="settings-row ui-line">
              <span className="ui-line-text">{t('settings.language')}</span>
              <div className="ui-line-trailing"><LanguageSetting /></div>
            </div>
            <div className="settings-row ui-line">
              <span className="ui-line-text">{t('settings.theme')}</span>
              <div className="ui-line-trailing"><ThemeSetting /></div>
            </div>
          </div>
        </section>
        ) : null}
        {tab === 'updates' ? <UpdateSettings /> : null}
        {tab === 'models' ? (
        <section className="models-settings">
          {Boolean(pendingCleanup.data?.length) ? <div className="note" role="status" data-testid="secret-cleanup-pending"><p>{t('settings.secretCleanupPending')}</p><Button variant="secondary" data-testid="retry-secret-cleanup" disabled={cleanup.isPending} onClick={() => cleanup.mutate()}>{t('settings.retrySecretCleanup')}</Button></div> : null}
          {!addingModel ? <>
            <div className="models-toolbar">
              <div className="project-tabs" role="tablist" aria-label={t('settings.models')} data-testid="models-subtabs"
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const index = modelsSubtabs.indexOf(activeModelsSubtab);
                  const next = event.key === 'Home' ? 0 : event.key === 'End' ? modelsSubtabs.length - 1
                    : (index + (event.key === 'ArrowRight' ? 1 : -1) + modelsSubtabs.length) % modelsSubtabs.length;
                  setModelsSubtab(modelsSubtabs[next]!);
                  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                }}>
                {modelsSubtabs.map((name) => <button key={name} ref={activeModelsSubtab === name ? selectedModelTab : null} type="button" role="tab" id={`models-subtab-${name}`}
                  data-testid={`models-subtab-${name}`} aria-controls="models-subpanel" aria-selected={activeModelsSubtab === name}
                  tabIndex={activeModelsSubtab === name ? 0 : -1} onClick={() => setModelsSubtab(name)}>{modelsSubtabLabels[name]}</button>)}
              </div>
              {modelsAdd ? <IconButton ref={modelEntry} icon="plus" size="icon" label={t('settings.addModel')} data-testid={modelsAdd.testId} onClick={modelsAdd.run} disabled={checking || saving} /> : null}
            </div>
            <div id="models-subpanel" role="tabpanel" aria-labelledby={`models-subtab-${activeModelsSubtab}`}>
              {activeModelsSubtab === 'remote' ? <>
                {models.isPending ? <p className="project-empty" role="status">{t('project.loading')}</p> : models.isError ? <p role="alert">{t('error.generic')}</p> : !chatModels?.length ? (
                  <div className="models-empty" data-testid="models-empty"><p>{t('settings.noModels')}</p><Button ref={modelEntry} data-testid="add-model" onClick={() => startAdding()} disabled={checking || saving}>{t('settings.addModel')}</Button></div>
                ) : <ul className="models-list" data-testid="models-list">{chatModels?.map(renderModelRow)}</ul>}
              </> : null}
              {activeModelsSubtab === 'local' ? <section data-testid="local-model-settings">
                {installed.isPending ? <p className="project-empty" role="status">{t('project.loading')}</p>
                  : installed.isError ? <p role="alert">{t('localModels.listError')}</p>
                  : !installed.data?.length ? (
                    <div className="models-empty"><p>{t('settings.noModels')}</p><Button ref={modelEntry} data-testid="add-local-model" onClick={startAddingLocal} disabled={checking || saving}>{t('settings.addModel')}</Button></div>
                  ) : <ul className="models-list" data-testid="local-models-list">{installed.data.map(renderLocalRow)}</ul>}
              </section> : null}
              {activeModelsSubtab === 'embeddings' ? <section data-testid="embedding-settings">
                {roles.isPending || models.isPending ? <p className="project-empty" role="status">{t('project.loading')}</p>
                  : roles.isError || models.isError || (embeddingRef && !embeddingModel) ? <p role="alert">{t('error.generic')}</p>
                  : embeddingModel ? <ul className="models-list">{renderModelRow(embeddingModel)}</ul>
                  : <div className="models-empty">
                      <p>{t('settings.embeddingNotConfigured')}</p>
                      <Button ref={modelEntry} data-testid="add-embedding-model" onClick={() => startAdding('embedding')} disabled={saving || checking}>
                        {t('settings.addModel')}
                      </Button>
                      <p className="muted">{t('settings.embeddingSearchLimited')}</p>
                    </div>}
              </section> : null}
            </div>
          </> : null}
          <p className="sr-only" data-testid="saved-role">{chatRole?.modelId ?? '—'}</p>
          {addingModel ? <div className="settings-add-model"><div className="models-heading"><div className="settings-section-title"><IconButton icon="back" size="icon" label={t('settings.backToModels')} onClick={returnToModels} disabled={saving || checking} /><h2>{t('settings.addModel')}</h2></div></div>
           {addingModel === 'local' ? <LocalModelCatalog /> : <form ref={modelForm} onSubmit={(event) => void save(event)} className="model-form">
          <fieldset disabled={saving || checking}>
            <Field label={t('settings.endpoint')} help={endpoint.trim() ? detectedProvider(endpoint) : undefined} error={fieldError?.field === 'endpoint' ? fieldError.text : null}>
              <input name="endpoint" className="ui-input" value={endpoint} placeholder="https://api.example.com/v1" autoFocus inputMode="url" onChange={(event) => { setEndpoint(event.target.value); clearFieldError('endpoint'); }} data-testid="provider-endpoint" required />
             </Field>
            <Field label={t('settings.modelId')} error={fieldError?.field === 'deployment' ? fieldError.text : null}>
              <input name="deployment" className="ui-input" value={deployment} onChange={(event) => { setDeployment(event.target.value); clearFieldError('deployment'); }} data-testid="provider-deployment" required />
             </Field>
            <Field label={t('settings.key')} error={fieldError?.field === 'key' ? fieldError.text : null}>
              <input name="key" className="ui-input" type="password" value={apiKey} onChange={(event) => { setApiKey(event.target.value); clearFieldError('key'); }} data-testid="provider-key" autoComplete="off" />
            </Field>
            {addingModel === 'chat' ? <div className="ui-line">
              <label className="ui-line-text" htmlFor={visionId}>{t('reader.vision')}</label>
              <Switch id={visionId} className="ui-line-trailing" checked={vision} data-testid="provider-vision"
                onChange={(event) => setVision(event.target.checked)} />
            </div> : null}
            </fieldset>
            {notice?.tone === 'error' ? <p className="model-form-error" role="alert" data-testid="settings-message">{notice.text}</p> : null}
            {saving ? <span className="sr-only" role="status">{t('settings.checkingConnection')}</span> : null}
            <div className="dialog-actions">
              <Button type="submit" disabled={saving || checking} data-testid="provider-save">
                {saving ? t('settings.checkingConnection') : t('settings.save')}
              </Button>
            </div>
           </form>}
          </div> : null}
        </section>
        ) : null}
        {tab === 'search' ? <WebSearchSettings adding={addingSearchKey} onAddingChange={setAddingSearchKey} onBusyChange={setSaving} /> : null}
        {tab === 'memory' ? <MemoryView scope={{ scope: 'application' }} /> : null}
        {tab === 'profile' ? <ProfileSettings onBusyChange={setSaving} /> : null}
        </div>
      </div>
      {notice && !(addingModel && notice.tone === 'error') ? <div className={`settings-notice ${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'} data-testid="settings-notice"><AppIcon name={notice.tone === 'success' ? 'check' : 'close'} size={18} /><span data-testid="settings-message">{notice.text}</span><IconButton icon="close" iconSize={16} label={t('a11y.close')} onClick={() => setNotice(null)} /></div> : null}
      {deletingModel ? <Modal title={t('settings.deleteModel')} busy={removal.isPending} onClose={() => setDeletingModel(null)}>
        <p className="delete-model-name">{deletingModel.label || deletingModel.modelId}</p><p className="muted">{t('settings.deleteModelConfirm')}</p>
        {removal.isError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
        <div className="dialog-actions"><Button variant="secondary" disabled={removal.isPending} onClick={() => setDeletingModel(null)}>{t('project.cancel')}</Button><Button variant="danger" data-testid="confirm-delete-model" disabled={removal.isPending} onClick={() => removal.mutate(deletingModel)}>{t('settings.deleteModel')}</Button></div>
      </Modal> : null}
      {deletingLocalModel ? <Modal title={t('settings.deleteModel')} busy={localRemoval.isPending} onClose={() => setDeletingLocalModel(null)}>
        <p className="delete-model-name">{deletingLocalModel.label}</p><p className="muted">{t('localModels.deleteModelConfirm')}</p>
        {localRemoval.isError ? <p role="alert" className="note">{t('localModels.removeError')}</p> : null}
        <div className="dialog-actions"><Button variant="secondary" disabled={localRemoval.isPending} onClick={() => setDeletingLocalModel(null)}>{t('project.cancel')}</Button><Button variant="danger" data-testid="confirm-delete-local-model" disabled={localRemoval.isPending} onClick={() => localRemoval.mutate(deletingLocalModel)}>{t('settings.deleteModel')}</Button></div>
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
