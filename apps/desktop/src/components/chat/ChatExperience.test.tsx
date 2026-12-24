import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../i18n';
import { ChatExperience } from './ChatExperience';

// Fake installed inventory. The test uses no MLX, no download, and no
// credentials. The localModels module returns this fixture instead of
// calling the native inventory command.
const state = vi.hoisted(() => ({
  installed: [] as Array<{ providerId: string; modelId: string; label: string; repository: string; revision: string }>,
  chatRole: undefined as { providerId: string; modelId: string } | undefined,
  selectable: [] as Array<{ providerId: string; modelId: string; label: string }>,
  providers: [] as unknown[],
}));

const installedModel = {
  providerId: 'abrys-local-mlx',
  modelId: 'qwen3-4b-4bit',
  label: 'mlx-community/Qwen3-4B-4bit',
  repository: 'mlx-community/Qwen3-4B-4bit',
  revision: '4dcb3d101c2a062e5c1d4bb173588c54ea6c4d25',
};

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../app', () => ({ ctx: { db: {}, now: () => new Date() }, isMockMode: false }));
vi.mock('../../session', () => ({
  useSession: () => ({
    t: (key: string, vars?: Record<string, string | number>) => translate('en', key, vars),
    locale: 'en',
    profile: null,
    ready: true,
    setProfile: vi.fn(),
    setLocale: vi.fn(),
    theme: 'light',
    setTheme: vi.fn(),
    revision: 0,
    bump: vi.fn(),
  }),
}));
vi.mock('../../localModels', () => ({
  installedModelsKey: ['local-models'],
  listInstalledModels: async () => state.installed,
}));
vi.mock('../../hooks/useSendMessage', () => ({
  useSendMessage: () => ({
    send: vi.fn(),
    sendTo: vi.fn(),
    regenerate: vi.fn(),
    edit: vi.fn(),
    stop: vi.fn(),
    isSending: false,
    isWaitingForResponse: false,
    isBusy: () => false,
    searchPhase: null,
    searchNotice: null,
    searchSources: [],
    streamingText: null,
    streamingMessageId: null,
  }),
}));
vi.mock('../ThreadPanel', () => ({ ThreadPanel: () => null }));
vi.mock('@abrys/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@abrys/core')>()),
  activeMessages: async () => [],
  mainThreadId: async () => 'thread-1',
  listConfiguredProviders: async () => state.providers,
  listMemory: async () => [],
  markChatRead: async () => undefined,
  getChat: async () => ({ id: 'chat-1', projectId: 'project-1', title: '', unreadCount: 0, modelOverride: null }),
  getProject: async () => ({ id: 'project-1', modelOverridesJson: null }),
  listSelectableModels: async () => state.selectable,
  readModelRoles: async () => (state.chatRole ? { chat: state.chatRole } : {}),
  updateChat: async () => undefined,
}));

if (typeof ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function openChat() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChatExperience chatId="chat-1" header={() => null} />
    </QueryClientProvider>,
  );
}

describe('chat picker with an installed local model', () => {
  beforeEach(() => {
    state.installed = [];
    state.chatRole = undefined;
    state.selectable = [];
    state.providers = [];
  });

  afterEach(cleanup);

  it('shows the local model as the saved chat default and hides the missing-model banner', async () => {
    state.installed = [installedModel];
    state.chatRole = { providerId: installedModel.providerId, modelId: installedModel.modelId };

    openChat();

    const picker = (await screen.findByTestId('model-picker')) as HTMLSelectElement;
    const options = within(picker).getAllByRole('option') as HTMLOptionElement[];
    expect(options).toHaveLength(1);
    const expectedLabel = translate('en', 'localModels.picker', { model: 'Qwen3-4B-4bit' });
    expect(options[0]?.textContent).toBe(expectedLabel);
    expect(picker.value).toBe(`${installedModel.providerId}::${installedModel.modelId}`);
    expect(options[0]?.selected).toBe(true);
    expect(picker.title).toBe(expectedLabel);
    expect(screen.getByTestId('model-source').textContent).toBe(translate('en', 'model.sourceDefault'));
    expect(screen.queryByTestId('banner')).toBeNull();
    expect(screen.queryByText(translate('en', 'banner.noModel'))).toBeNull();
    expect(screen.queryByTestId('open-model-settings')).toBeNull();
  });

  it('shows the missing-model banner when no remote or installed local model exists', async () => {
    openChat();

    const banner = await screen.findByTestId('banner');
    expect(banner.textContent).toContain(translate('en', 'banner.noModel'));
    expect(screen.queryByTestId('model-picker')).toBeNull();
  });
});
