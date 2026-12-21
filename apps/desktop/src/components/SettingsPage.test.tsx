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
const localInventory = vi.fn(async () => [] as Array<ModelRef & { label: string }>);
const localInstall = vi.fn<(model: LocalCandidate, signal: AbortSignal, progress: (value: InstallProgress) => void) => Promise<InstallProgress>>();
let pendingCleanup: string[] = [];
const retryCleanup = vi.fn(async () => { pendingCleanup = []; });
const localProfile = { id: 'default', displayName: 'Ada', uiLocale: 'en', rigor: 0.5, abstraction: 0.5, direction: 'top_down', socraticLevel: 2, goals: null, createdAt: '', updatedAt: '', remoteAccountId: null } as const;

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: (...args: Parameters<typeof fetch>) => httpFetch(...args) }));
vi.mock('../platform/keychain', () => ({ tauriGetSecret: (id: string) => getSecret(id), tauriSetSecret: (...args: unknown[]) => setSecret(...args), tauriDeleteSecret: (...args: unknown[]) => deleteSecret(...args) }));
vi.mock('../app', () => ({ ctx: { db: { select: (...args: Parameters<typeof dbSelect>) => dbSelect(...args) } }, configureEmbeddingModel: (...args: unknown[]) => configureEmbedding(...args), checkEmbeddingModel: (...args: unknown[]) => checkEmbedding(...args), saveProfileName: (name: string) => saveProfileName(name), resetLocalProfile: vi.fn(), isMockMode: false }));
vi.mock('../localModels', () => ({
  localAvailabilityKey: ['local-inference'],
  installedModelsKey: ['local-models'],
  canRunLocalModels: () => localAvailable(),
  listInstalledModels: () => localInventory(),
  searchLocalModels: (query: string, recommended: boolean) => localSearch(query, recommended),
  installLocalModel: (...args: Parameters<typeof localInstall>) => localInstall(...args),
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
  readProfile: async () => localProfile,
  ensureProfile: (...args: unknown[]) => saveLocale(...args),
}));

describe('Settings connection check in Tauri mode', () => {
  beforeEach(() => {
    httpFetch.mockReset();
    getSecret.mockClear();
    dbSelect.mockReset();
    dbSelect.mockResolvedValue([]);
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
    pendingCleanup = [];
    retryCleanup.mockClear();
    httpFetch.mockImplementation(async () => new Response(
      'data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    ));
  });
  afterEach(cleanup);

  async function openSettings(tab: 'profile' | 'models' | 'search' | 'appearance' = 'models') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><SettingsPage /></QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByTestId(`tab-${tab}`));
    return user;
  }

  it('shows recommendations, cancels a download, and refreshes offline inventory after retry', async () => {
    const model = { repository: 'mlx-community/example', label: 'Example Qwen', revision: 'pinned', downloadBytes: 100 };
    localAvailable.mockResolvedValue(true);
    localSearch.mockResolvedValue([model]);
    localInstall.mockImplementationOnce(async (_, signal, progress) => {
      progress({ state: 'downloading', downloadedBytes: 25, totalBytes: 100 });
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject({ code: 'aborted' }), { once: true });
      });
    }).mockImplementationOnce(async () => {
      localInventory.mockResolvedValue([{ providerId: 'abrys-local-mlx', modelId: 'example', label: model.label }]);
      return { state: 'complete', downloadedBytes: 100, totalBytes: 100 };
    });

    const user = await openSettings();
    const panel = within(await screen.findByTestId('local-model-settings'));
    await user.click(await panel.findByRole('button', { name: /Install: Example Qwen/ }));
    expect(localSearch).toHaveBeenCalledWith('', true);
    expect((await panel.findByRole('progressbar')).getAttribute('value')).toBe('25');
    await user.click(panel.getByRole('button', { name: 'Cancel' }));
    await panel.findByText('Installation cancelled.');

    await user.click(panel.getByRole('button', { name: /Install: Example Qwen/ }));
    await panel.findByText('Model installed and ready to select in chat.');
    expect(panel.queryByText('No local models installed.')).toBeNull();
  });

  it('sends the form model and key through native HTTP before showing success', async () => {
    const user = await openSettings();
    await user.click(await screen.findByTestId('add-model'));
    await user.clear(screen.getByTestId('provider-endpoint'));
    await user.type(screen.getByTestId('provider-endpoint'), 'https://demo.openai.azure.com');
    await user.type(screen.getByTestId('provider-deployment'), 'gpt-chat');
    await user.type(screen.getByTestId('provider-key'), 'form-test-key');
    const vision = screen.getByTestId('provider-vision');
    expect(vision.getAttribute('role')).toBe('switch');
    await user.click(vision);
    expect((vision as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByTestId('provider-save'));
    await waitFor(() => expect(screen.getByTestId('settings-message').textContent).toBe('Connection looks good'));
    expect(saveProvider).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ vision: true }));
    expect(httpFetch).toHaveBeenCalledOnce();
    const [url, init] = httpFetch.mock.calls[0]!;
    expect(url).toBe('https://demo.openai.azure.com/openai/v1/chat/completions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer form-test-key');
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'gpt-chat', stream: true });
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
    await user.click(actions[1]!);
    await user.click(screen.getByTestId('test-saved-model'));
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
    await waitFor(() => expect(screen.getByTestId('settings-message').textContent).toBe(translate('en', 'error.auth')));
    expect(getSecret).not.toHaveBeenCalled();
    expect(httpFetch).toHaveBeenCalledOnce();
    expect(new Headers(httpFetch.mock.calls[0]?.[1]?.headers).has('authorization')).toBe(false);
    expect(setSecret).not.toHaveBeenCalled();
    expect(saveProvider).not.toHaveBeenCalled();
    expect(screen.getByTestId('provider-deployment')).toBeTruthy();
  });

  it('sends a real connection check for an OpenAI-compatible endpoint', async () => {
    const user = await openSettings();
    await user.click(await screen.findByTestId('add-model'));
    await user.clear(screen.getByTestId('provider-endpoint'));
    await user.type(screen.getByTestId('provider-endpoint'), 'http://127.0.0.1:11434/v1');
    await user.type(screen.getByTestId('provider-deployment'), 'llama');
    await user.click(screen.getByTestId('provider-save'));
    await waitFor(() => expect(screen.getByTestId('settings-message').textContent).toBe('Connection looks good'));
    expect(httpFetch.mock.calls[0]?.[0]).toBe('http://127.0.0.1:11434/v1/chat/completions');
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
    const user = await openSettings();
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
    await user.click(within(saved).getByTestId('model-actions'));
    expect(screen.getByTestId('delete-model')).toBeTruthy();
    await user.click(screen.getByTestId('test-saved-model'));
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
