import type { CoreCtx } from '../ctx';
import { getSetting, setSetting } from '../db/repos/settingsRepo';
import { TAVILY_SECRET_ID } from '../web/search';

type Secrets = { setSecret(id: string, key: string): Promise<void>; deleteSecret(id: string): Promise<void> };
/** Return only a masked preview; never put the credential in query data or SQL. */
export async function readWebSearchKeyPreview(getSecret: (id: string) => Promise<string | null>): Promise<string | null> {
  const value = await getSecret(TAVILY_SECRET_ID);
  return value ? value.length <= 8 ? '••••' : `${value.slice(0, 4)}••••••••${value.slice(-4)}` : null;
}
export async function readWebSearchSettings(ctx: CoreCtx): Promise<{ configured: boolean; enabled: boolean }> {
  return { configured: await getSetting<boolean>(ctx.db, 'search.configured') === true, enabled: await getSetting<boolean>(ctx.db, 'search.enabled') === true };
}
export async function saveWebSearchKey(ctx: CoreCtx, key: string, secrets: Pick<Secrets, 'setSecret'>): Promise<void> {
  if (await getSetting<boolean>(ctx.db, 'search.configured')) throw new Error('Remove the existing search key before adding another.');
  const value = key.trim();
  if (!value || value.length > 1024) throw new Error('Invalid search API key.');
  await secrets.setSecret(TAVILY_SECRET_ID, value);
  await setSetting(ctx.db, 'search.configured', true);
  await setSetting(ctx.db, 'search.enabled', true);
}
export async function setWebSearchEnabled(ctx: CoreCtx, enabled: boolean): Promise<void> {
  if (enabled && !await getSetting<boolean>(ctx.db, 'search.configured')) throw new Error('Search is not configured.');
  await setSetting(ctx.db, 'search.enabled', enabled);
}
export async function deleteWebSearchKey(ctx: CoreCtx, secrets: Pick<Secrets, 'deleteSecret'>): Promise<void> {
  // Disable in SQL first: a later deletion failure leaves search disabled and retryable.
  await setSetting(ctx.db, 'search.enabled', false);
  await secrets.deleteSecret(TAVILY_SECRET_ID);
  await setSetting(ctx.db, 'search.configured', false);
}
