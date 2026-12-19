const memory = new Map<string, string>();

const account = (providerId: string) => `provider:${providerId}`;

export const memoryKeychain = {
  async getSecret(providerId: string): Promise<string | null> {
    return memory.get(account(providerId)) ?? null;
  },
  async setSecret(providerId: string, secret: string): Promise<void> {
    memory.set(account(providerId), secret);
  },
  async deleteSecret(providerId: string): Promise<void> {
    memory.delete(account(providerId));
  },
};

export async function tauriGetSecret(providerId: string): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<string | null>('secret_get', { account: account(providerId) });
  } catch {
    // Access denial is not a transient network failure. Retrying it would open
    // the same OS authorization dialog repeatedly for a single model request.
    throw { code: 'auth', message: 'Unable to access the API key in the system keychain.', retryable: false };
  }
}

export async function tauriSetSecret(providerId: string, secret: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('secret_set', { account: account(providerId), secret });
}

export async function tauriDeleteSecret(providerId: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('secret_delete', { account: account(providerId) });
}

export const maskSecret = (secret: string) => (secret.length <= 8 ? '••••' : `${secret.slice(0, 2)}…${secret.slice(-4)}`);
