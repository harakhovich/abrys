import {
  checkForUpdate,
  readUpdateSettings,
  setAutoDownload,
  shouldAutoCheck,
  shouldAutoDownload,
  UpdateError,
  type UpdateBackend,
  type UpdateDecision,
  type UpdateErrorCode,
} from '@abrys/core';
import { create } from 'zustand';
import { ctx, initApp, isMockMode } from '../app';

/** States of the update flow; each one maps to one primary action in the UI (ADR-026 D6). */
export type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'upToDate' }
  | { status: 'available'; version: string; buildDate: string | null; forced: boolean; messageKey: string | null }
  | { status: 'downloading'; version: string; progress: number | null; forced: boolean; messageKey: string | null }
  | { status: 'readyToInstall'; version: string; forced: boolean; messageKey: string | null }
  | { status: 'error'; code: UpdateErrorCode };

interface UpdatesStore {
  state: UpdateState;
  autoDownload: boolean;
  /** The running app version, resolved once per launch; the UI renders it without its own source. */
  version: string;
  /** The once-per-launch entry point: the daily check and, when enabled, the automatic download. */
  initialize(): Promise<void>;
  checkNow(): Promise<void>;
  download(): Promise<void>;
  restartToUpdate(): Promise<void>;
  setAutoDownloadSetting(enabled: boolean): Promise<void>;
}

let initialized = false;
let backendPromise: Promise<UpdateBackend> | null = null;

function resolveBackend(): Promise<UpdateBackend> {
  backendPromise ??= (async () => {
    if (isMockMode) return (await import('../platform/mockUpdates')).mockUpdateBackend;
    return (await import('../platform/updates')).tauriUpdateBackend;
  })();
  return backendPromise;
}

async function currentVersion(): Promise<string> {
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    return await getVersion();
  } catch {
    return '0.1.0';
  }
}

function errorCode(error: unknown): UpdateErrorCode {
  if (error instanceof UpdateError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  if (/network|connect|timeout|abort/i.test(message)) return 'network';
  if (/signature/i.test(message)) return 'signature';
  return 'generic';
}

export const useUpdates = create<UpdatesStore>()((set, get) => ({
  state: { status: 'idle' },
  autoDownload: false,
  version: '0.1.0',

  initialize: async () => {
    if (initialized) return;
    if (window.location.pathname.startsWith('/artifacts/')) return;
    initialized = true;
    await initApp();
    const [settings, version] = await Promise.all([readUpdateSettings(ctx), currentVersion()]);
    set({ autoDownload: settings.autoDownload, version });
    if (!shouldAutoCheck(ctx.now(), settings.lastCheckAt)) return;
    await get().checkNow();
  },

  checkNow: async () => {
    if (get().state.status === 'checking' || get().state.status === 'downloading') return;
    const previous = get().state;
    set({ state: { status: 'checking' } });
    try {
      const [backend, version] = await Promise.all([resolveBackend(), currentVersion()]);
      set({ version });
      const decision = await checkForUpdate(ctx, backend, version);
      // The bundle is already replaced; only a kill switch may override the pending restart.
      if (previous.status === 'readyToInstall' && decision.kind !== 'forced') {
        set({ state: previous });
        return;
      }
      await applyDecision(set, get, decision);
    } catch (error) {
      set({ state: { status: 'error', code: errorCode(error) } });
    }
  },

  download: async () => {
    const state = get().state;
    if (state.status !== 'available' && state.status !== 'downloading') return;
    const { version, forced, messageKey } = state;
    set({ state: { status: 'downloading', version, progress: null, forced, messageKey } });
    try {
      const backend = await resolveBackend();
      await backend.downloadAndInstall((progress) => {
        const percent = progress.downloaded != null && progress.total ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100)) : null;
        set((store) => (store.state.status === 'downloading' ? { state: { ...store.state, progress: percent } } : store));
      });
      set((store) => (store.state.status === 'downloading' ? { state: { status: 'readyToInstall', version, forced, messageKey } } : store));
    } catch (error) {
      set({ state: { status: 'error', code: errorCode(error) } });
    }
  },

  restartToUpdate: async () => {
    const backend = await resolveBackend();
    await backend.restartToInstall();
  },

  setAutoDownloadSetting: async (enabled) => {
    await initApp();
    await setAutoDownload(ctx, enabled);
    set({ autoDownload: enabled });
    const state = get().state;
    if (enabled && state.status === 'available') void get().download();
  },
}));

async function applyDecision(
  set: (partial: Partial<UpdatesStore> | ((store: UpdatesStore) => Partial<UpdatesStore>)) => void,
  get: () => UpdatesStore,
  decision: UpdateDecision,
): Promise<void> {
  if (decision.kind === 'upToDate') {
    set({ state: { status: 'upToDate' } });
    return;
  }
  const forced = decision.kind === 'forced';
  const messageKey = forced ? decision.messageKey : null;
  set({ state: { status: 'available', version: decision.version, buildDate: decision.buildDate, forced, messageKey } });
  if (shouldAutoDownload(decision, get().autoDownload)) void get().download();
}
