import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import { getProfile, updateProfileName, upsertProfile } from '../db/repos/profileRepo';
import { listProviders } from '../db/repos/providersRepo';
import { getSetting, setSetting } from '../db/repos/settingsRepo';
import type { Direction, LearnerProfile, Locale } from '../domain/types';
import { listPendingSecretDeletions } from '../settings/secretCleanup';
import { TAVILY_SECRET_ID } from '../web/search';

export async function ensureProfile(
  ctx: CoreCtx,
  input: {
    displayName: string;
    uiLocale?: Locale;
    rigor?: number;
    abstraction?: number;
    direction?: Direction;
    socraticLevel?: number;
    goals?: string | null;
  },
): Promise<LearnerProfile> {
  const profile = await upsertProfile(ctx.db, { ...input, now: iso(ctx) });
  if (profile.remoteAccountId !== null) {
    await ctx.db.execute('UPDATE learner_profile SET remote_account_id = NULL WHERE id = $1', [profile.id]);
  }
  return (await getProfile(ctx.db, profile.id))!;
}

export async function readProfile(ctx: CoreCtx): Promise<LearnerProfile | null> {
  return getProfile(ctx.db);
}

export function renameProfile(ctx: CoreCtx, name: string): Promise<LearnerProfile> {
  const displayName = name.trim();
  if (!displayName) return Promise.reject(new Error('Profile name is required'));
  return ctx.db.transaction((db) => updateProfileName(db, displayName, iso(ctx)));
}

export async function onboardingComplete(ctx: CoreCtx): Promise<boolean> {
  return (await getSetting<boolean>(ctx.db, 'onboarding.completed')) === true;
}

export async function completeOnboarding(ctx: CoreCtx): Promise<void> {
  await setSetting(ctx.db, 'onboarding.completed', true);
}

/** Keep the account IDs available for retry until external storage has been cleared. */
export async function deleteAccount(ctx: CoreCtx, storage: {
  deleteSecret(id: string): Promise<void>;
  clearFiles(): Promise<void>;
  resetDatabase(): Promise<void>;
}): Promise<void> {
  const [providers, pending] = await Promise.all([listProviders(ctx.db), listPendingSecretDeletions(ctx)]);
  const configuredSearch = await getSetting<boolean>(ctx.db, 'search.configured');
  const accounts = new Set([...providers.filter((provider) => provider.hasSecret).map((provider) => provider.id), ...pending]);
  if (configuredSearch) accounts.add(TAVILY_SECRET_ID);
  for (const id of accounts) {
    await storage.deleteSecret(id);
  }
  await storage.clearFiles();
  await storage.resetDatabase();
}
