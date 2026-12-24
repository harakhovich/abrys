import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../i18n';
import { WebSearchSettings } from './WebSearchSettings';

const readSettings = vi.fn(async () => ({ configured: true, enabled: true }));
const saveKey = vi.fn(async (_ctx: unknown, _key: string, _secrets: unknown) => {});
const setEnabled = vi.fn(async (_ctx: unknown, _enabled: boolean) => {});
const deleteKey = vi.fn(async (_ctx: unknown, _secrets: unknown) => {});
const getSecret = vi.fn(async (_id: string) => 'test-only-tavily-key');

vi.mock('@abrys/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@abrys/core')>(),
  readWebSearchSettings: () => readSettings(),
  saveWebSearchKey: (...args: Parameters<typeof saveKey>) => saveKey(...args),
  setWebSearchEnabled: (...args: Parameters<typeof setEnabled>) => setEnabled(...args),
  deleteWebSearchKey: (...args: Parameters<typeof deleteKey>) => deleteKey(...args),
}));
vi.mock('../../app', () => ({ ctx: { db: {} }, isMockMode: false }));
vi.mock('../../platform/keychain', () => ({
  memoryKeychain: { getSecret: (id: string) => getSecret(id) },
  tauriGetSecret: (id: string) => getSecret(id),
  tauriSetSecret: vi.fn(),
  tauriDeleteSecret: vi.fn(),
}));
vi.mock('../../session', () => ({ useSession: () => ({ t: (key: string) => translate('en', key) }) }));

describe('Web search settings', () => {
  beforeEach(() => {
    readSettings.mockReset().mockResolvedValue({ configured: true, enabled: true });
    saveKey.mockReset().mockResolvedValue(undefined);
    setEnabled.mockReset().mockResolvedValue(undefined);
    deleteKey.mockReset().mockResolvedValue(undefined);
    getSecret.mockReset().mockResolvedValue('test-only-tavily-key');
  });
  afterEach(cleanup);

  function Harness({ onAddingChange, onBusyChange }: { onAddingChange: (value: boolean) => void; onBusyChange: (value: boolean) => void }) {
    const [adding, setAdding] = useState(false);
    return <WebSearchSettings adding={adding} onAddingChange={(value) => { setAdding(value); onAddingChange(value); }} onBusyChange={onBusyChange} />;
  }

  function open() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onAddingChange = vi.fn();
    const onBusyChange = vi.fn();
    render(<QueryClientProvider client={client}><Harness onAddingChange={onAddingChange} onBusyChange={onBusyChange} /></QueryClientProvider>);
    return { onAddingChange, onBusyChange };
  }

  it('restores the last saved value and shows the error on the row when a toggle fails', async () => {
    setEnabled.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    open();
    const toggle = await screen.findByTestId('search-enabled');
    await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false));
    await user.click(toggle);
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith(expect.anything(), false));
    // The control shows the last saved value again, and the error stays on the
    // permission row instead of moving to another part of the page.
    await waitFor(() => expect((toggle as HTMLInputElement).checked).toBe(true));
    await waitFor(() => expect(screen.getByTestId('search-row-error')).toBeTruthy());
    expect(screen.getByTestId('search-row-error').textContent).toBe(translate('en', 'error.generic'));
    expect(screen.getByTestId('search-permission').contains(screen.getByTestId('search-row-error'))).toBe(true);
    await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false));
  });

  it('shows the save error on the key field and keeps the form open', async () => {
    readSettings.mockResolvedValue({ configured: false, enabled: false });
    saveKey.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    const { onAddingChange } = open();
    await user.click(await screen.findByTestId('search-add-key'));
    expect(onAddingChange).toHaveBeenLastCalledWith(true);
    await user.type(screen.getByTestId('search-key'), 'test-only-tavily-key');
    await user.click(screen.getByTestId('search-save'));
    await waitFor(() => expect(saveKey).toHaveBeenCalled());
    const key = screen.getByTestId('search-key');
    await waitFor(() => expect(key.getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getByText(translate('en', 'error.generic')).id).toBe(`${key.id}-error`);
    expect(key.getAttribute('aria-describedby')).toContain(`${key.id}-error`);
    expect(onAddingChange).toHaveBeenLastCalledWith(true);
  });

  it('keeps the connection row and shows the error when the delete fails', async () => {
    deleteKey.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByTestId('search-delete-key'));
    await waitFor(() => expect(deleteKey).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('search-row-error')).toBeTruthy());
    expect(screen.getByTestId('search-connection').contains(screen.getByTestId('search-row-error'))).toBe(true);
    await waitFor(() => expect((screen.getByTestId('search-delete-key') as HTMLButtonElement).disabled).toBe(false));
  });
});