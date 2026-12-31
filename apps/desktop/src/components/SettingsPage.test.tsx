import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../i18n';
import { SettingsPage } from './SettingsPage';
import type { ConfiguredModel, ModelRef } from '@abrys/core';
import type { InstallProgress, LocalCandidate } from '../localModels';

const httpFetch = vi.fn<typeof fetch>();
const getSecret = vi.fn(async (_id: string) => 'saved-test-key');
const dbSelect = vi.fn(async (_sql: string, _params?: unknown[]) => [] as unknown[]);
const dbExecute = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rowsAffected: 0 }));
const providersReload = vi.fn(async () => {});
const configuredModels = vi.fn<() => Promise<ConfiguredModel[]>>();
const changeDefault = vi.fn();
let savedChatRole: ModelRef | undefined;
let savedEmbeddingRole: ModelRef | undefined;
const checkEmbedding = vi.fn();
const setSecret = vi.fn();
const saveProvider = vi.fn();
const configureEmbedding = vi.fn();
const deleteSecret = vi.fn();
const saveLocale = vi.fn();
const saveProfileName = vi.fn();
const setSessionProfile = vi.fn();
const setLocale = vi.fn();
const setTheme = vi.fn();
const localAvailable = vi.fn(async () => false);
const localSearch = vi.fn(async (_query: string, _recommended: boolean) => [] as LocalCandidate[]);
const localInventory = vi.fn(async () => [] as Array<ModelRef & { label: string; repository: string; revision: string }>);
const localInstall = vi.fn<(model: LocalCandidate, signal: AbortSignal, progress: (value: InstallProgress) => void) => Promise<InstallProgress>>();
const localRemove = vi.fn(async (_modelId: string) => ({ removed: true }));
const deleteConfiguredModelSpy = vi.fn(async (..._args: unknown[]) => {});
let pendingCleanup: string[] = [];
const retryCleanup = vi.fn(async () => { pendingCleanup = []; });
const localProfile = { id: 'default', displayName: 'Ada', uiLocale: 'en', rigor: 0.5, abstraction: 0.5, direction: 'top_down', socraticLevel: 2, goals: null, createdAt: '', updatedAt: '', remoteAccountId: null } as const;

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: (...args: Parameters<typeof fetch>) => httpFetch(...args) }));
vi.mock('../platform/keychain', () => ({ tauriGetSecret: (id: string) => getSecret(id), tauriSetSecret: (...args: unknown[]) => setSecret(...args), tauriDeleteSecret: (...args: unknown[]) => deleteSecret(...args) }));
vi.mock('../app', () => {
  const db = {
    select: (...args: Parameters<typeof dbSelect>) => dbSelect(...args),
    execute: (...args: Parameters<typeof dbExecute>) => dbExecute(...args),
    transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return { ctx: { db, providers: { reload: () => providersReload() } }, configureEmbeddingModel: (...args: unknown[]) => configureEmbedding(...args), checkEmbeddingModel: (...args: unknown[]) => checkEmbedding(...args), saveProfileName: (name: string) => saveProfileName(name), resetLocalProfile: vi.fn(), readKnowledgeFeatures: async () => ({ map: false, notes: false }), saveKnowledgeFeature: vi.fn(), isMockMode: false };
});
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => undefined),
  Channel: class { constructor(readonly onmessage: (event: unknown) => void) {} },
  isTauri: () => false,
}));
vi.mock('../localModels', async (importOriginal) => ({
  // Keep the real pure helpers (isInstalledCandidate) and override the
  // query-backed operations with the test doubles above.
  ...(await importOriginal<typeof import('../localModels')>()),
  localAvailabilityKey: ['local-inference'],
  installedModelsKey: ['local-models'],
  localProviderId: 'abrys-local-mlx',
  canRunLocalModels: () => localAvailable(),
  listInstalledModels: () => localInventory(),
  searchLocalModels: (query: string, recommended: boolean) => localSearch(query, recommended),
  installLocalModel: (...args: Parameters<typeof localInstall>) => localInstall(...args),
  removeLocalModel: (...args: Parameters<typeof localRemove>) => localRemove(...args),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useCanGoBack: () => false, useRouter: () => ({ history: { back: vi.fn() } }), useSearch: () => ({}) }));
vi.mock('../session', () => ({ useSession: () => ({
  t: (key: string, vars?: Record<string, string | number>) => translate('en', key, vars),
  theme: 'light',
  locale: 'en',
  profile: localProfile,
  setLocale: (...args: unknown[]) => setLocale(...args),
  setProfile: (...args: unknown[]) => setSessionProfile(...args),
  setTheme: (...args: unknown[]) => setTheme(...args),
}) }));
vi.mock('@abrys/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@abrys/core')>(),
  listConfiguredProviders: async () => [{ id: 'saved-azure', kind: 'azure_openai', baseUrl: 'https://demo.openai.azure.com', displayName: 'Saved Azure' }],
  readModelRoles: async () => ({ chat: savedChatRole, embedding: savedEmbeddingRole }),
  listConfiguredModels: () => configuredModels(),
  listSelectableModels: async () => (await configuredModels()).filter((model) => model.purpose !== 'embedding').map(({ providerId, modelId, label }) => ({ providerId, modelId, label })),
  setDefaultChatModel: (...args: unknown[]) => changeDefault(...args),
  listPendingSecretDeletions: async () => pendingCleanup,
  retrySecretDeletions: () => retryCleanup(),
  saveCompatibleProvider: (...args: unknown[]) => saveProvider(...args),
  deleteConfiguredModel: (...args: unknown[]) => deleteConfiguredModelSpy(...args),
  readProfile: async () => localProfile,
  ensureProfile: (...args: unknown[]) => saveLocale(...args),
}));

describe('Settings connection check in Tauri mode', () => {
  beforeEach(() => {
    httpFetch.mockReset();
    getSecret.mockClear();
    dbSelect.mockReset();
    dbSelect.mockResolvedValue([]);
    dbExecute.mockReset();
    dbExecute.mockResolvedValue({ rowsAffected: 0 });
    providersReload.mockReset();
    providersReload.mockResolvedValue(undefined);
    configuredModels.mockResolvedValue([]);
    changeDefault.mockReset();
    savedChatRole = undefined;
    savedEmbeddingRole = undefined;
    checkEmbedding.mockReset();
    setSecret.mockReset();
    saveProvider.mockReset();
    configureEmbedding.mockReset();
    configureEmbedding.mockResolvedValue({ ok: true, latencyMs: 1, model: 'text-embedding', dimension: 4, ref: { providerId: 'embedding', modelId: 'text-embedding' }, indexing: Promise.resolve() });
    saveLocale.mockReset();
    saveProfileName.mockReset();
    setSessionProfile.mockReset();
    setLocale.mockReset();
    setTheme.mockReset();
    localAvailable.mockReset().mockResolvedValue(false);
    localSearch.mockReset().mockResolvedValue([]);
    localInventory.mockReset().mockResolvedValue([]);
    localInstall.mockReset();
    localRemove.mockReset().mockResolvedValue({ removed: true });
    deleteConfiguredModelSpy.mockReset();
    deleteConfiguredModelSpy.mockResolvedValue(undefined);
    pendingCleanup = [];
    retryCleanup.mockClear();
    httpFetch.mockImplementation(async (url) => new Response(
      String(url).endsWith('/responses')
        ? 'data: {"type":"response.output_text.delta","delta":"pong"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n'
        : 'data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    ));
  });
  afterEach(cleanup);
  afterEach(() => vi.restoreAllMocks());

  async function openSettings(tab: 'profile' | 'models' | 'search' | 'appearance' = 'models', subtab?: 'local' | 'embeddings') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><SettingsPage /></QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByTestId(`tab-${tab}`));
    if (subtab) await user.click(await screen.findByTestId(`models-subtab-${subtab}`));
    return user;
  }

  it('shows recommendations on the add page, cancels a download, and refreshes offline inventory after retry', async () => {
    const model = { repository: 'mlx-community/example', label: 'Example Qwen', revision: 'pinned', downloadBytes: 100 };
    localAvailable.mockResolvedValue(true);
    localSearch.mockResolvedValue([model]);
    localInstall.mockImplementationOnce(async (_, signal, progress) => {
      progress({ state: 'downloading', downloadedBytes: 25, totalBytes: 100 });
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject({ code: 'aborted' }), { once: true });
      });
    }).mockImplementationOnce(async () => {
      localInventory.mockResolvedValue([{ providerId: 'abrys-local-mlx', modelId: 'example', label: model.label, repository: model.repository, revision: model.revision }]);
      return { state: 'complete', downloadedBytes: 100, totalBytes: 100 };
    });

    const user = await openSettings('models', 'local');
    const section = await screen.findByTestId('local-model-settings');
    expect(within(section).getByText(translate('en', 'settings.noModels'))).toBeTruthy();
    await user.click(within(section).getByTestId('add-local-model'));
    const page = within(await screen.findByTestId('local-model-catalog'));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByTestId('local-model-settings')).toBeNull();
    expect(screen.queryByTestId('add-model')).toBeNull();
    expect(localSearch).toHaveBeenCalledWith('', true);
    await user.click(await page.findByRole('button', { name: /Install: Example Qwen/ }));
    expect(await page.findByText('Downloading 25%')).toBeTruthy();
    await user.click(page.getByRole('button', { name: 'Cancel' }));
    await page.findByText('Installation cancelled.');

    await user.click(page.getByRole('button', { name: /Install: Example Qwen/ }));
    await page.findByText('Model installed and ready to select in chat.');
    expect(page.queryByRole('button', { name: /Install: Example Qwen/ })).toBeNull();
    await page.findByText(translate('en', 'localModels.noResults'));
    await user.click(screen.getByRole('button', { name: translate('en', 'settings.backToModels') }));
    expect(screen.queryByTestId('local-model-catalog')).toBeNull();
    await within(await screen.findByTestId('local-model-settings')).findByText(model.label);
  });

  it('shows installed local models with the On this Mac label and the default control', async () => {
    const installedModel = { providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' };
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([installedModel]);
    const user = await openSettings('models', 'local');
    const section = await screen.findByTestId('local-model-settings');
    const row = await within(section).findByTestId('provider-row');
    expect(within(row).getByTestId('model-name').textContent).toBe('Example Qwen');
    expect(within(row).getByTestId('model-host').textContent).toBe(translate('en', 'localModels.onThisMac'));
    // Choosing the local default persists it with the installed inventory.
    const radio = within(row).getByTestId('model-default-radio') as HTMLInputElement;
    await user.click(radio);
    expect(changeDefault).toHaveBeenCalledWith(expect.anything(), { providerId: 'abrys-local-mlx', modelId: 'example' }, { localProviderId: 'abrys-local-mlx', localModelIds: ['example'] });
  });

  it('excludes installed candidates by repository and revision, not by label', async () => {
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([{ providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' }]);
    // Both candidates share the display label; only the revision differs.
    localSearch.mockResolvedValue([
      { repository: 'mlx-community/example', revision: 'pinned', label: 'Example Qwen', downloadBytes: 100 },
      { repository: 'mlx-community/example', revision: 'other', label: 'Example Qwen', downloadBytes: 5_000_000_000 },
    ]);
    const user = await openSettings('models', 'local');
    await user.click(await screen.findByTestId('add-local-model'));
    const page = within(await screen.findByTestId('local-model-catalog'));
    const rows = await page.findAllByRole('heading', { level: 3 });
    expect(rows).toHaveLength(1);
    expect(page.getByText('5 GB')).toBeTruthy();
  });

  it('loads unfiltered hardware results and filters the loaded catalog by name without another request', async () => {
    localAvailable.mockResolvedValue(true);
    localSearch.mockResolvedValue([
      { repository: 'mlx-community/qwen', revision: 'pinned-qwen', label: 'Qwen 3', downloadBytes: 100 },
      { repository: 'mlx-community/qwen-small', revision: 'pinned-small', label: 'Qwen 3 Small', downloadBytes: 50 },
    ]);
    const user = await openSettings('models', 'local');
    await user.click(within(await screen.findByTestId('local-model-settings')).getByTestId('add-local-model'));
    const page = within(await screen.findByTestId('local-model-catalog'));
    expect(localSearch).toHaveBeenCalledWith('', true);
    const toggle = page.getByRole('switch', { name: translate('en', 'localModels.recommended') }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await user.click(toggle);
    expect(toggle.checked).toBe(false);
    await waitFor(() => expect(localSearch).toHaveBeenCalledWith('', false));
    await page.findByRole('heading', { name: 'Qwen 3' });
    const filter = page.getByRole('searchbox', { name: translate('en', 'localModels.filter') });
    await user.type(filter, ' small ');
    expect(page.queryByRole('heading', { name: 'Qwen 3' })).toBeNull();
    expect(page.getByRole('heading', { name: 'Qwen 3 Small' })).toBeTruthy();
    await user.clear(filter);
    expect(page.getByRole('heading', { name: 'Qwen 3' })).toBeTruthy();
    expect(localSearch.mock.calls).toEqual([['', true], ['', false]]);
  });

  it('cancels an active download when going back to the model lists', async () => {
    localAvailable.mockResolvedValue(true);
    localSearch.mockResolvedValue([{ repository: 'mlx-community/example', label: 'Example Qwen', revision: 'pinned', downloadBytes: 100 }]);
    const onAbort = vi.fn();
    localInstall.mockImplementationOnce(async (_, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        onAbort();
        reject({ code: 'aborted' });
      }, { once: true });
    }));

    const user = await openSettings('models', 'local');
    await user.click(within(await screen.findByTestId('local-model-settings')).getByTestId('add-local-model'));
    const page = within(await screen.findByTestId('local-model-catalog'));
    await user.click(await page.findByRole('button', { name: /Install: Example Qwen/ }));
    await page.findByTestId('local-install-status');
    await user.click(screen.getByRole('button', { name: translate('en', 'settings.backToModels') }));
    expect(onAbort).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('local-model-catalog')).toBeNull();
    expect(screen.getByTestId('local-model-settings')).toBeTruthy();
  });

  it('cancels the local delete confirmation without a native call', async () => {
    const installedModel = { providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' };
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([installedModel]);
    const user = await openSettings('models', 'local');
    const section = await screen.findByTestId('local-model-settings');
    await user.selectOptions(within(section).getByTestId('model-actions'), 'delete');
    expect(screen.getByText(translate('en', 'localModels.deleteModelConfirm'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('confirm-delete-local-model')).toBeNull());
    expect(localRemove).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('local-model-settings')).getByTestId('provider-row')).toBeTruthy();
  });

  it('keeps the row and default when the native removal is busy, and allows retry', async () => {
    const installedModel = { providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' };
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([installedModel]);
    savedChatRole = { providerId: 'abrys-local-mlx', modelId: 'example' };
    localRemove.mockRejectedValue({ code: 'busy' });
    const user = await openSettings('models', 'local');
    const section = await screen.findByTestId('local-model-settings');
    await user.selectOptions(within(section).getByTestId('model-actions'), 'delete');
    await user.click(screen.getByTestId('confirm-delete-local-model'));
    await screen.findByText(translate('en', 'localModels.removeError'));
    // The dialog stays open; the row and the default are intact.
    expect(screen.getByTestId('confirm-delete-local-model')).toBeTruthy();
    expect(within(screen.getByTestId('local-model-settings')).getByTestId('provider-row')).toBeTruthy();
    expect(screen.getByTestId('saved-role').textContent).toBe('example');
    // Retry after the busy state succeeds.
    localRemove.mockResolvedValue({ removed: true });
    localInventory.mockResolvedValue([]);
    await user.click(screen.getByTestId('confirm-delete-local-model'));
    await waitFor(() => expect(screen.queryByTestId('confirm-delete-local-model')).toBeNull());
  });

  it('removes the local model through the native command and refreshes the inventory', async () => {
    const installedModel = { providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' };
    localAvailable.mockResolvedValue(true);
    let inventory = [installedModel];
    localInventory.mockImplementation(async () => inventory);
    localRemove.mockImplementation(async (modelId) => {
      inventory = inventory.filter((model) => model.modelId !== modelId);
      return { removed: true };
    });
    const user = await openSettings('models', 'local');
    const section = await screen.findByTestId('local-model-settings');
    await user.selectOptions(within(section).getByTestId('model-actions'), 'delete');
    await user.click(screen.getByTestId('confirm-delete-local-model'));
    expect(localRemove).toHaveBeenCalledExactlyOnceWith('example');
    await waitFor(() => expect(screen.queryByTestId('local-models-list')).toBeNull());
    expect(providersReload).toHaveBeenCalled();
  });

  it('reflects the reconciled remote default after the local default is deleted', async () => {
    const installedModel = { providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' };
    const remote = { providerId: 'account-a', modelId: 'remote-chat', label: 'Remote chat', purpose: 'chat' as const, providerName: 'Nebius', providerKind: 'openai_compatible', baseUrl: 'https://api.tokenfactory.nebius.com/v1' };
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([installedModel]);
    configuredModels.mockResolvedValue([remote]);
    savedChatRole = { providerId: 'abrys-local-mlx', modelId: 'example' };
    localRemove.mockImplementation(async (_modelId) => {
      // The core reconciles the default to the remaining remote model.
      savedChatRole = { providerId: 'account-a', modelId: 'remote-chat' };
      localInventory.mockResolvedValue([]);
      return { removed: true };
    });
    const user = await openSettings('models', 'local');
    const section = await screen.findByTestId('local-model-settings');
    await user.selectOptions(within(section).getByTestId('model-actions'), 'delete');
    await user.click(screen.getByTestId('confirm-delete-local-model'));
    await waitFor(() => expect(screen.queryByTestId('confirm-delete-local-model')).toBeNull());
    // The reconciled default lives on the Remote tab.
    await user.click(screen.getByTestId('models-subtab-remote'));
    await waitFor(() => {
      const radios = screen.getAllByTestId('model-default-radio') as HTMLInputElement[];
      const remoteRadio = radios.find((radio) => radio.getAttribute('aria-label')?.includes('Remote chat'));
      expect(remoteRadio?.checked).toBe(true);
    });
  });

  it('passes the installed local inventory when deleting the remote chat default', async () => {
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([
      { providerId: 'abrys-local-mlx', modelId: 'local-first', label: 'Local first', repository: 'mlx-community/first', revision: 'r1' },
      { providerId: 'abrys-local-mlx', modelId: 'local-second', label: 'Local second', repository: 'mlx-community/second', revision: 'r2' },
    ]);
    const remote = { providerId: 'account-a', modelId: 'remote-chat', label: 'Remote chat', purpose: 'chat' as const, providerName: 'Nebius', providerKind: 'openai_compatible', baseUrl: 'https://api.tokenfactory.nebius.com/v1' };
    configuredModels.mockResolvedValue([remote]);
    savedChatRole = { providerId: 'account-a', modelId: 'remote-chat' };
    const user = await openSettings();
    await user.selectOptions(within(screen.getByTestId('provider-row')).getByTestId('model-actions'), 'delete');
    await user.click(screen.getByTestId('confirm-delete-model'));
    await waitFor(() => expect(deleteConfiguredModelSpy).toHaveBeenCalled());
    // The chat default can fall back to an installed local model, so the
    // installed inventory is passed to the reconciling delete call.
    expect(deleteConfiguredModelSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ providerId: 'account-a', modelId: 'remote-chat' }),
      expect.any(Function),
      { localProviderId: 'abrys-local-mlx', modelIds: ['local-first', 'local-second'] },
    );
  });

  it('orders the model tabs by capability and selects Remote initially', async () => {
    localAvailable.mockResolvedValue(true);
    await openSettings();
    const tabs = within(screen.getByTestId('models-subtabs')).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      translate('en', 'settings.modelsRemote'), translate('en', 'settings.modelsLocal'), translate('en', 'settings.modelsEmbeddings'),
    ]);
    expect(screen.getByTestId('models-subtab-remote').getAttribute('aria-selected')).toBe('true');
  });

  it('omits the Local model tab without local capability', async () => {
    await openSettings();
    const tabs = within(screen.getByTestId('models-subtabs')).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      translate('en', 'settings.modelsRemote'), translate('en', 'settings.modelsEmbeddings'),
    ]);
  });

  it('shows only the selected model list', async () => {
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([{ providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' }]);
    configuredModels.mockResolvedValue([{ providerId: 'account-a', modelId: 'remote-chat', label: 'Remote chat', purpose: 'chat' as const, providerName: 'Nebius', providerKind: 'openai_compatible', baseUrl: 'https://api.tokenfactory.nebius.com/v1' }]);
    const user = await openSettings();
    expect(screen.getByTestId('models-list')).toBeTruthy();
    expect(screen.queryByTestId('local-model-settings')).toBeNull();
    expect(screen.queryByTestId('embedding-settings')).toBeNull();
    await user.click(screen.getByTestId('models-subtab-local'));
    expect(screen.getByTestId('local-model-settings')).toBeTruthy();
    expect(screen.queryByTestId('models-list')).toBeNull();
    expect(screen.queryByTestId('embedding-settings')).toBeNull();
    await user.click(screen.getByTestId('models-subtab-embeddings'));
    expect(screen.getByTestId('embedding-settings')).toBeTruthy();
    expect(screen.queryByTestId('models-list')).toBeNull();
    expect(screen.queryByTestId('local-model-settings')).toBeNull();
  });

  it('moves between the model tabs with arrow keys, Home, and End', async () => {
    localAvailable.mockResolvedValue(true);
    const user = await openSettings();
    screen.getByTestId('models-subtab-remote').focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('models-subtab-local').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByTestId('models-subtab-local'));
    await user.keyboard('{End}');
    expect(screen.getByTestId('models-subtab-embeddings').getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{Home}');
    expect(screen.getByTestId('models-subtab-remote').getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowLeft}');
    // ArrowLeft from the first tab wraps to the last.
    expect(screen.getByTestId('models-subtab-embeddings').getAttribute('aria-selected')).toBe('true');
  });

  it('keeps the settings and model tab keyboard navigation separate', async () => {
    localAvailable.mockResolvedValue(true);
    const user = await openSettings();
    await screen.findByTestId('models-subtab-local');
    // ArrowRight on a focused model tab moves the model tabs, not the settings tab.
    screen.getByTestId('models-subtab-remote').focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('models-subtab-local').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('tab-models').getAttribute('aria-selected')).toBe('true');
    // The same key on a focused settings tab moves the settings tab on its own.
    screen.getByTestId('tab-models').focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('tab-search').getAttribute('aria-selected')).toBe('true');
  });

  it('reflects one shared chat default across the model tabs', async () => {
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([{ providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' }]);
    configuredModels.mockResolvedValue([{ providerId: 'account-a', modelId: 'remote-chat', label: 'Remote chat', purpose: 'chat' as const, providerName: 'Nebius', providerKind: 'openai_compatible', baseUrl: 'https://api.tokenfactory.nebius.com/v1' }]);
    savedChatRole = { providerId: 'abrys-local-mlx', modelId: 'example' };
    const user = await openSettings();
    // The Remote tab is shown first; the shared default is a local model.
    const remoteRadio = screen.getByTestId('model-default-radio') as HTMLInputElement;
    expect(remoteRadio.getAttribute('aria-label')).toContain('Remote chat');
    expect(remoteRadio.checked).toBe(false);
    // The Local tab reflects the same shared default as checked.
    await user.click(screen.getByTestId('models-subtab-local'));
    const localRadio = screen.getByTestId('model-default-radio') as HTMLInputElement;
    expect(localRadio.getAttribute('aria-label')).toContain('Example Qwen');
    expect(localRadio.checked).toBe(true);
  });

  it('restores the originating model tab after the add page', async () => {
    localAvailable.mockResolvedValue(true);
    const user = await openSettings();
    await user.click(screen.getByTestId('models-subtab-local'));
    await user.click(screen.getByTestId('add-local-model'));
    // The add page replaces the tabs.
    expect(screen.queryByTestId('models-subtabs')).toBeNull();
    await user.click(screen.getByRole('button', { name: translate('en', 'settings.backToModels') }));
    // The Local tab is restored with its list.
    expect(screen.getByTestId('models-subtab-local').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('local-model-settings')).toBeTruthy();
  });

  it('keeps the add control in the tab toolbar, outside the tablist, routed to the selected tab', async () => {
    localAvailable.mockResolvedValue(true);
    localInventory.mockResolvedValue([{ providerId: 'abrys-local-mlx', modelId: 'example', label: 'Example Qwen', repository: 'mlx-community/example', revision: 'pinned' }]);
    configuredModels.mockResolvedValue([{ providerId: 'account-a', modelId: 'remote-chat', label: 'Remote chat', purpose: 'chat' as const, providerName: 'Nebius', providerKind: 'openai_compatible', baseUrl: 'https://api.tokenfactory.nebius.com/v1' }]);
    const user = await openSettings();
    const tablist = screen.getByTestId('models-subtabs');
    // The populated Remote tab shows a plus in the toolbar, a sibling of the tablist.
    const remotePlus = screen.getByTestId('add-model');
    expect(tablist.contains(remotePlus)).toBe(false);
    expect(remotePlus.getAttribute('aria-label')).toBe(translate('en', 'settings.addModel'));
    await user.click(remotePlus);
    expect(screen.getByTestId('provider-endpoint')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: translate('en', 'settings.backToModels') }));
    // The populated Local tab shows its own plus in the toolbar.
    await user.click(screen.getByTestId('models-subtab-local'));
    const localPlus = screen.getByTestId('add-local-model');
    expect(screen.getByTestId('models-subtabs').contains(localPlus)).toBe(false);
    await user.click(localPlus);
    expect(screen.getByTestId('local-model-catalog')).toBeTruthy();
  });

  it('omits the toolbar plus for an empty list and keeps the text button in the empty state', async () => {
    await openSettings();
    const empty = screen.getByTestId('models-empty');
    const textButton = within(empty).getByRole('button', { name: translate('en', 'settings.addModel') });
    expect(textButton.textContent).toBe(translate('en', 'settings.addModel'));
  });

  it('restores focus to the add entry after Back and after Escape', async () => {
    const user = await openSettings();
    // Back from the form returns focus to the entry action that opened it.
    await user.click(await screen.findByTestId('add-model'));
    await user.click(screen.getByRole('button', { name: translate('en', 'settings.backToModels') }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('add-model')));
    // Escape from the form returns focus to the same entry action. jsdom does
    // not raise the dialog cancel event on Escape, so the test raises it.
    await user.click(screen.getByTestId('add-model'));
    screen.getByTestId('settings').dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('add-model')));
    expect(screen.getByTestId('models-empty')).toBeTruthy();
  });

  it('focuses the entry action after a successful save', async () => {
    const user = await openSettings();
    // The list stays empty in this fixture, so the text button remains the entry.
    await user.click(await screen.findByTestId('add-model'));
    await user.type(screen.getByTestId('provider-endpoint'), 'https://api.tokenfactory.eu-north1.nebius.com/v1');
    await user.type(screen.getByTestId('provider-deployment'), 'saved-model');
    await user.click(screen.getByTestId('provider-save'));
    await waitFor(() => expect(screen.getByTestId('settings-message').textContent).toBe('Connection looks good'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('add-model')));
  });

  it('checks and saves a pasted Azure Responses URL', async () => {
    const user = await openSettings();
    await user.click(await screen.findByTestId('add-model'));
    await user.clear(screen.getByTestId('provider-endpoint'));
    await user.type(screen.getByTestId('provider-endpoint'), 'https://demo.services.ai.azure.com/openai/v1/responses');
    await user.type(screen.getByTestId('provider-deployment'), 'gpt-chat');
    await user.type(screen.getByTestId('provider-key'), 'form-test-key');
    const vision = screen.getByTestId('provider-vision');
    expect(vision.getAttribute('role')).toBe('switch');
    await user.click(vision);
    expect((vision as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByTestId('provider-save'));
    await waitFor(() => expect(screen.getByTestId('settings-message').textContent).toBe('Connection looks good'));
    expect(saveProvider).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      baseUrl: 'https://demo.services.ai.azure.com/openai/v1/responses',
      checkedApi: 'responses',
      vision: true,
    }));
    expect(httpFetch).toHaveBeenCalledOnce();
    const [url, init] = httpFetch.mock.calls[0]!;
    expect(url).toBe('https://demo.services.ai.azure.com/openai/v1/responses');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer form-test-key');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'gpt-chat',
      input: [{ role: 'user', content: 'ping' }],
      stream: true,
    });
    expect(httpFetch.mock.invocationCallOrder[0]).toBeLessThan(setSecret.mock.invocationCallOrder[0]!);
    expect(httpFetch.mock.invocationCallOrder[0]).toBeLessThan(saveProvider.mock.invocationCallOrder[0]!);
    expect(getSecret).not.toHaveBeenCalled();
  });

  it('checks the selected saved model by ID when endpoints and names are identical', async () => {
    httpFetch.mockImplementation(async () => Response.json({ error: { message: 'Unauthorized' } }, { status: 401 }));
    configuredModels.mockResolvedValue(['account-a', 'account-b'].map((providerId) => ({ providerId, modelId: 'same-model', label: 'Same model', purpose: 'chat' as const, providerName: 'Same name', providerKind: 'azure_openai', baseUrl: 'https://demo.openai.azure.com' })));
    dbSelect.mockImplementation(async (sql, params) => sql.includes('FROM providers p JOIN provider_models') && params?.[0] === 'account-b'
      ? [{ kind: 'azure_openai', baseUrl: 'https://demo.openai.azure.com', configJson: '{}', capabilitiesJson: '{}' }]
      : []);
    const user = await openSettings();
    const actions = await screen.findAllByTestId('model-actions');
    await user.selectOptions(actions[1]!, 'test');
    await waitFor(() => expect(screen.getByTestId('settings-message').textContent).toBe(translate('en', 'error.auth')));
    expect(httpFetch).toHaveBeenCalledOnce();
    expect(getSecret).toHaveBeenCalledExactlyOnceWith('account-b');
    expect(JSON.parse(String(httpFetch.mock.calls[0]?.[1]?.body))).toMatchObject({ model: 'same-model' });
  });

  it('never borrows a saved key when testing a new draft at the same URL', async () => {
    httpFetch.mockImplementation(async () => Response.json({ error: { message: 'Unauthorized' } }, { status: 401 }));
    const user = await openSettings();
    await user.click(await screen.findByTestId('add-model'));
    await user.clear(screen.getByTestId('provider-endpoint'));
    await user.type(screen.getByTestId('provider-endpoint'), 'https://demo.openai.azure.com');
    await user.type(screen.getByTestId('provider-deployment'), 'gpt-chat');
    await user.click(screen.getByTestId('provider-save'));
    // The auth failure identifies the key field, so it is shown there with the
    // input marked invalid and focus returned to it. The draft stays masked.
    const key = await screen.findByTestId('provider-key');
    await waitFor(() => expect(key.getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getByText(translate('en', 'error.auth')).id).toBe(`${key.id}-error`);
    expect(key.getAttribute('aria-describedby')).toContain(`${key.id}-error`);
    expect(document.activeElement).toBe(key);
    expect((key as HTMLInputElement).value).toBe('');
    expect(getSecret).not.toHaveBeenCalled();
    expect(httpFetch).toHaveBeenCalledTimes(2);
    for (const [, init] of httpFetch.mock.calls) {
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
    }
    expect(setSecret).not.toHaveBeenCalled();
    expect(saveProvider).not.toHaveBeenCalled();
    expect(screen.getByTestId('provider-deployment')).toBeTruthy();
  });

  it('checks Responses before Chat Completions for a local base URL', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    httpFetch.mockImplementationOnce(async () => Response.json({
      error: { message: 'Unexpected provider message with a test-only API key.' },
    }, { status: 404 }));
    const user = await openSettings();
    await user.click(await screen.findByTestId('add-model'));
    await user.clear(screen.getByTestId('provider-endpoint'));
    await user.type(screen.getByTestId('provider-endpoint'), 'http://127.0.0.1:11434/v1');
    await user.type(screen.getByTestId('provider-deployment'), 'llama');
    await user.click(screen.getByTestId('provider-save'));
    await waitFor(() => expect(screen.getByTestId('settings-message').textContent).toBe('Connection looks good'));
    expect(httpFetch.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:11434/v1/responses',
      'http://127.0.0.1:11434/v1/chat/completions',
    ]);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[Abrys connection] responses (not_found). HTTP 404. The server could not find the endpoint or deployment.',
    );
  });

  it('keeps the form and does not create a model when saving the key is denied', async () => {
    setSecret.mockRejectedValue(new Error('access denied'));
    const user = await openSettings();
    await user.click(await screen.findByTestId('add-model'));
    await user.type(screen.getByTestId('provider-endpoint'), 'https://demo.openai.azure.com/openai/v1');
    await user.type(screen.getByTestId('provider-deployment'), 'gpt-chat');
    await user.type(screen.getByTestId('provider-key'), 'test-key');
    await user.click(screen.getByTestId('provider-save'));
    await waitFor(() => expect(screen.getByTestId('settings-message').textContent).toBe(translate('en', 'error.generic')));
    expect(setSecret).toHaveBeenCalledOnce();
    expect(saveProvider).not.toHaveBeenCalled();
    expect(screen.getByTestId('provider-key')).toBeTruthy();
  });

  it('shows persisted cleanup work and lets the user retry without recreating a model', async () => {
    pendingCleanup = ['removed-provider'];
    const user = await openSettings();
    await screen.findByTestId('secret-cleanup-pending');
    await user.click(screen.getByTestId('retry-secret-cleanup'));
    await waitFor(() => expect(screen.queryByTestId('secret-cleanup-pending')).toBeNull());
    expect(retryCleanup).toHaveBeenCalledOnce();
    expect(saveProvider).not.toHaveBeenCalled();
  });

  it('updates the default control immediately and restores it with a notice if saving fails', async () => {
    const entries = ['account-a', 'account-b'].map((providerId) => ({ providerId, modelId: 'same-model', label: 'Same model', purpose: 'chat' as const, providerName: 'Same name', providerKind: 'openai_compatible', baseUrl: 'https://api.tokenfactory.nebius.com/v1' }));
    configuredModels.mockResolvedValue(entries);
    savedChatRole = { providerId: 'account-a', modelId: 'same-model' };
    let reject!: (error: Error) => void;
    changeDefault.mockReturnValue(new Promise<void>((_resolve, fail) => { reject = fail; }));
    const user = await openSettings();
    const radios = await screen.findAllByTestId('model-default-radio') as HTMLInputElement[];
    await waitFor(() => expect(radios[0]!.checked).toBe(true));
    await user.click(radios[1]!);
    expect(radios[1]!.checked).toBe(true);
    expect(radios[0]!.checked).toBe(false);
    expect(changeDefault).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ providerId: 'account-b', modelId: 'same-model' }));
    reject(new Error('write failed'));
    await waitFor(() => expect(radios[0]!.checked).toBe(true));
    expect(radios[1]!.checked).toBe(false);
    expect(screen.getByTestId('settings-notice').textContent).toContain(translate('en', 'settings.defaultFailed'));
  });

  it('uses the shared form and actions for a single embedding model', async () => {
    const embedding = { providerId: 'embedding', modelId: 'text-embedding', label: 'Text embedding', purpose: 'embedding' as const, providerName: 'Nebius', providerKind: 'openai_compatible', baseUrl: 'https://api.tokenfactory.eu-north1.nebius.com/v1' };
    configureEmbedding.mockImplementation(async () => {
      savedEmbeddingRole = embedding;
      configuredModels.mockResolvedValue([embedding]);
      return { ok: true, dimension: 4, ref: embedding, indexing: Promise.resolve() };
    });
    checkEmbedding.mockResolvedValue({ ok: true });
    const user = await openSettings('models', 'embeddings');
    const section = await screen.findByTestId('embedding-settings');
    const add = await within(section).findByTestId('add-embedding-model');
    expect(within(section).getByText(translate('en', 'settings.embeddingSearchLimited'))).toBeTruthy();
    expect(screen.queryByTestId('provider-endpoint')).toBeNull();
    await user.click(add);
    await user.type(screen.getByTestId('provider-endpoint'), embedding.baseUrl);
    await user.type(screen.getByTestId('provider-deployment'), embedding.modelId);
    await user.type(screen.getByTestId('provider-key'), 'bench-local-key');
    expect(screen.queryByTestId('test-connection')).toBeNull();
    await user.click(screen.getByTestId('provider-save'));
    await waitFor(() => expect(configureEmbedding).toHaveBeenCalledWith({ endpoint: embedding.baseUrl, deployment: embedding.modelId, apiKey: 'bench-local-key', kind: 'openai_compatible' }));
    expect(checkEmbedding).not.toHaveBeenCalled();
    const saved = await screen.findByTestId('embedding-settings');
    await within(saved).findByText(embedding.label);
    expect(screen.queryByTestId('add-embedding-model')).toBeNull();
    expect(within(saved).queryByTestId('model-default-radio')).toBeNull();
    // The browser select runs the same permitted actions as the native menu.
    const actions = within(saved).getByTestId('model-actions');
    expect(within(actions).getByRole('option', { name: translate('en', 'settings.deleteModel') })).toBeTruthy();
    await user.selectOptions(actions, 'test');
    await waitFor(() => expect(checkEmbedding).toHaveBeenLastCalledWith(embedding));
  });

  it('switches and persists the interface language from the appearance tab', async () => {
    const profile = {
      id: 'default', displayName: 'Ada', uiLocale: 'en' as const, rigor: 0.5, abstraction: 0.5,
      direction: 'top_down' as const, socraticLevel: 2, goals: null, createdAt: '', updatedAt: '',
      remoteAccountId: null,
    };
    saveLocale.mockResolvedValue({ ...profile, uiLocale: 'ru' });
    const user = await openSettings();
    await user.click(await screen.findByTestId('tab-appearance'));
    await user.selectOptions(await screen.findByTestId('settings-locale'), 'ru');
    await waitFor(() => expect(saveLocale).toHaveBeenCalledWith(expect.anything(), { displayName: 'Ada', uiLocale: 'ru' }));
    expect(setLocale).toHaveBeenCalledWith('ru');
    expect(setSessionProfile).toHaveBeenCalledWith(expect.objectContaining({ uiLocale: 'ru' }));
  });

  it('switches between light, dark and system themes from the appearance tab', async () => {
    const user = await openSettings();
    await user.click(await screen.findByTestId('tab-appearance'));
    const picker = await screen.findByTestId('theme-picker');
    expect(within(picker).getAllByRole('option')).toHaveLength(3);
    await user.selectOptions(picker, 'dark');
    expect(setTheme).toHaveBeenCalledWith('dark');
    await user.selectOptions(picker, 'system');
    expect(setTheme).toHaveBeenLastCalledWith('system');
  });

  it('renames the local profile and updates the session', async () => {
    saveProfileName.mockResolvedValue({ ...localProfile, displayName: 'Grace' });
    const user = await openSettings('profile');
    await screen.findByTestId('profile-name');
    await user.click(screen.getByTestId('edit-name'));
    await user.clear(screen.getByTestId('profile-name-input'));
    await user.type(screen.getByTestId('profile-name-input'), '  Grace  ');
    await user.click(screen.getByTestId('save-profile-name'));
    await waitFor(() => expect(saveProfileName).toHaveBeenCalledWith('Grace'));
    expect(setSessionProfile).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Grace' }));
  });
});
