import { expect, test } from 'bun:test';
import { completeOnboarding, deleteAccount, ensureProfile, onboardingComplete, readProfile, renameProfile } from '../../src/profile/profile';
import { setSetting } from '../../src/db/repos/settingsRepo';
import { testCtx, testDb } from '../helpers';

test('renaming a local profile preserves its other settings', async () => {
  const ctx = testCtx(await testDb());
  expect(await onboardingComplete(ctx)).toBe(false);
  const profile = await ensureProfile(ctx, { displayName: 'Ada', uiLocale: 'en', rigor: 0.8 });
  expect(profile.remoteAccountId).toBeNull();
  expect(profile.displayName).toBe('Ada');
  await completeOnboarding(ctx);
  expect(await onboardingComplete(ctx)).toBe(true);
  await expect(renameProfile(ctx, '   ')).rejects.toThrow();
  await renameProfile(ctx, '  Grace  ');
  expect(await readProfile(ctx)).toMatchObject({ displayName: 'Grace', uiLocale: 'en', rigor: 0.8 });
  expect(await onboardingComplete(ctx)).toBe(true);
});

test('account deletion is retryable when external cleanup fails', async () => {
  const ctx = testCtx(await testDb());
  await ensureProfile(ctx, { displayName: 'Ada' });
  await setSetting(ctx.db, 'search.configured', true);
  const events: string[] = [];
  let denied = true;
  const storage = {
    async deleteSecret(id: string) {
      if (denied) throw new Error('Keychain denied');
      events.push(id);
    },
    async clearFiles() { events.push('files'); },
    async resetDatabase() { events.push('database'); },
  };
  await expect(deleteAccount(ctx, storage)).rejects.toThrow('Keychain denied');
  expect(events).toEqual([]);
  expect(await readProfile(ctx)).not.toBeNull();
  denied = false;
  await deleteAccount(ctx, storage);
  expect(events).toEqual(['tavily-search', 'files', 'database']);
});
