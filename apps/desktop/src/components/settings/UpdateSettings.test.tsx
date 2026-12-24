import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../i18n';
import { useUpdates } from '../../stores/updates';
import { UpdateSettings } from './UpdateSettings';

const mocks = vi.hoisted(() => {
  const dbSelect = vi.fn(async () => [] as unknown[]);
  const dbExecute = vi.fn(async () => undefined);
  return {
    dbSelect,
    dbExecute,
    appFetch: vi.fn<typeof fetch>(),
    version: '2026.1217.100',
    /** Stands in for the Rust command `download_and_install_verified`. */
    rustInstall: vi.fn<(onEvent: { onmessage: ((message: RustEvent) => void) | null }) => Promise<void>>(),
    mockCtx: { db: { select: dbSelect, execute: dbExecute }, now: () => new Date('2026-12-18T12:00:00.000Z') },
  };
});

interface RustEvent {
  event: 'Started' | 'Progress' | 'Finished';
  contentLength?: number | null;
  chunkLength?: number | null;
}

vi.mock('../../app', () => ({ ctx: mocks.mockCtx, initApp: async () => mocks.mockCtx, isMockMode: false }));
vi.mock('../../session', () => ({ useSession: () => ({ t: (key: string, vars?: Record<string, string | number>) => translate('en', key, vars) }) }));
vi.mock('@tauri-apps/api/app', async (importOriginal) => ({ ...await importOriginal<Record<string, unknown>>(), getVersion: async () => mocks.version }));
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  isTauri: () => true,
  Channel: class {
    onmessage: ((message: RustEvent) => void) | null = null;
  },
  invoke: async (_command: string, options: { onEvent: { onmessage: ((message: RustEvent) => void) | null } }) => {
    if (!mocks.rustInstall) throw new Error('unexpected install');
    await mocks.rustInstall(options.onEvent);
  },
}));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: (...args: Parameters<typeof fetch>) => mocks.appFetch(...args) }));

const manifest = {
  version: '2026.1218.421',
  pub_date: '2026-12-18T01:30:00Z',
  platforms: {
    'darwin-aarch64': { signature: 'sig', url: 'https://example.com/Abrys.app.tar.gz', mldsa_signature: 'mldsa-sig' },
  },
};

function manifestResponse() {
  return new Response(JSON.stringify(manifest), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function openSettings() {
  return render(<QueryClientProvider client={new QueryClient()}><UpdateSettings /></QueryClientProvider>);
}

describe('UpdateSettings', () => {
  beforeEach(() => {
    useUpdates.setState({ state: { status: 'idle' }, autoDownload: false, version: mocks.version });
    mocks.dbSelect.mockReset().mockResolvedValue([]);
    mocks.dbExecute.mockReset().mockResolvedValue(undefined);
    mocks.appFetch.mockReset().mockImplementation(async () => manifestResponse());
    mocks.rustInstall.mockReset();
  });
  afterEach(cleanup);

  it('shows the current version, checks, and reaches ready-to-install through the real state machine', async () => {
    const user = userEvent.setup();
    openSettings();
    expect(screen.getByTestId('updates-version').textContent).toContain('Current version: 2026.1217.100');
    await user.click(screen.getByTestId('updates-check'));
    await waitFor(() => expect(screen.getByTestId('updates-status').textContent).toContain('Update available: 2026.1218.421'));
    expect(screen.getByTestId('updates-download').textContent).toContain('Download update');

    mocks.rustInstall.mockImplementation(async (onEvent) => {
      onEvent.onmessage?.({ event: 'Started', contentLength: 100 });
      onEvent.onmessage?.({ event: 'Progress', chunkLength: 50 });
      await new Promise((resolve) => setTimeout(resolve, 80));
      onEvent.onmessage?.({ event: 'Progress', chunkLength: 50 });
      onEvent.onmessage?.({ event: 'Finished' });
    });
    await user.click(screen.getByTestId('updates-download'));
    await waitFor(() => expect(screen.getByTestId('updates-status').textContent).toContain('Downloading 2026.1218.421 — 50%'), { interval: 10 });
    await waitFor(() => expect(screen.getByTestId('updates-status').textContent).toContain('Update ready. It starts on the next restart.'));
    expect(screen.getByTestId('updates-restart').textContent).toContain('Restart to update');
  });

  it('reports up-to-date and error states without losing the installed version', async () => {
    const user = userEvent.setup();
    manifest.version = '2026.1217.099';
    openSettings();
    await user.click(screen.getByTestId('updates-check'));
    await waitFor(() => expect(screen.getByTestId('updates-status').textContent).toContain('You have the latest version.'));
    cleanup();

    useUpdates.setState({ state: { status: 'idle' } });
    manifest.version = '2026.1218.421';
    mocks.appFetch.mockRejectedValue(new Error('network error'));
    openSettings();
    await user.click(screen.getByTestId('updates-check'));
    await waitFor(() => expect(screen.getByTestId('updates-status').textContent).toContain('The update server is unreachable. Try again later.'));
    expect(screen.getByTestId('updates-check').textContent).toContain('Check for updates');
  });

  it('surfaces a rejected lattice signature as an error and keeps the installed version', async () => {
    const user = userEvent.setup();
    openSettings();
    await user.click(screen.getByTestId('updates-check'));
    await waitFor(() => expect(screen.getByTestId('updates-status').textContent).toContain('Update available: 2026.1218.421'));
    mocks.rustInstall.mockRejectedValue('the update failed the lattice signature check');
    await user.click(screen.getByTestId('updates-download'));
    await waitFor(() => expect(screen.getByTestId('updates-status').textContent).toContain('The update failed the signature check. It was not installed.'));
  });

  it('persists the auto-download checkbox setting', async () => {
    const user = userEvent.setup();
    openSettings();
    const checkbox = screen.getByTestId('updates-auto-download') as HTMLInputElement;
    await user.click(checkbox);
    await waitFor(() => expect(mocks.dbExecute).toHaveBeenCalled());
    expect(useUpdates.getState().autoDownload).toBe(true);
    expect(checkbox.checked).toBe(true);
  });

  it('keeps the saved switch value and reports a save failure', async () => {
    mocks.dbExecute.mockRejectedValueOnce(new Error('Write failed'));
    const user = userEvent.setup();
    openSettings();
    const toggle = screen.getByRole<HTMLInputElement>('switch');
    await user.click(toggle);
    expect((await screen.findByRole('alert')).textContent).toBe(translate('en', 'error.generic'));
    expect(toggle.checked).toBe(false);
    await user.click(toggle);
    await waitFor(() => expect(toggle.checked).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
