import type { CoreCtx } from '../ctx';
import { getSetting, setSetting } from '../db/repos/settingsRepo';

export const SECRET_CLEANUP_KEY = 'providers.pending_secret_deletions';

export async function listPendingSecretDeletions(ctx: CoreCtx): Promise<string[]> {
  return (await getSetting<string[]>(ctx.db, SECRET_CLEANUP_KEY)) ?? [];
}

/** Jobs contain account IDs only. Keychain deletion is idempotent and runs after COMMIT. */
export async function retrySecretDeletions(
  ctx: CoreCtx,
  deleteSecret: (providerId: string) => Promise<void>,
  accounts?: string[],
): Promise<void> {
  for (const id of accounts ?? await listPendingSecretDeletions(ctx)) {
    try {
      // Restoring a connection with the same ID must not delete its current key.
      const [active] = await ctx.db.select<{ id: string }>('SELECT id FROM providers WHERE id=$1', [id]);
      if (!active) await deleteSecret(id);
      await ctx.db.transaction(async (db) => {
        const pending = (await getSetting<string[]>(db, SECRET_CLEANUP_KEY)) ?? [];
        await setSetting(db, SECRET_CLEANUP_KEY, pending.filter((account) => account !== id));
      });
    } catch {
      // Keep the committed job for an explicit retry, including when deleting
      // the key succeeded but acknowledging the job failed. No rollback of the
      // model is possible or needed here; repeating key deletion is safe.
    }
  }
}
