import { beforeEach, expect, it, vi } from 'vitest';
import { withRetry } from '../../../../packages/core/src/llm/retry';
import { tauriGetSecret } from './keychain';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
beforeEach(() => { invoke.mockReset(); });

it('does not repeat the OS password dialog after access is denied', async () => {
  invoke.mockRejectedValue('access denied');
  await expect(withRetry(() => tauriGetSecret('test'), { sleep: async () => {} })).rejects.toMatchObject({ code: 'auth', retryable: false });
  expect(invoke).toHaveBeenCalledExactlyOnceWith('secret_get', { account: 'provider:test' });
});
