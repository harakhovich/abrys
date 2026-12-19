import { expect, test } from 'bun:test';
import { deleteWebSearchKey, readWebSearchKeyPreview, readWebSearchSettings, saveWebSearchKey, setWebSearchEnabled } from '../../src/settings/webSearch';
import { TAVILY_SECRET_ID } from '../../src/web/search';
import { testCtx, testDb } from '../helpers';

test('search settings store only flags and can disable without reading the credential', async () => {
  const ctx = testCtx(await testDb());
  const written: string[] = [];
  expect(await readWebSearchSettings(ctx)).toEqual({ configured: false, enabled: false });
  await expect(setWebSearchEnabled(ctx, true)).rejects.toThrow();
  await saveWebSearchKey(ctx, ' test-only-key ', { async setSecret(id, value) { written.push(`${id}:${value}`); } });
  expect(written).toEqual([`${TAVILY_SECRET_ID}:test-only-key`]);
  expect(await readWebSearchSettings(ctx)).toEqual({ configured: true, enabled: true });
  await expect(saveWebSearchKey(ctx, 'replacement-key', { async setSecret() { throw new Error('must not overwrite the key'); } })).rejects.toThrow('Remove the existing search key');
  const rows = await ctx.db.select<{ value_json: string }>('SELECT value_json FROM settings');
  expect(JSON.stringify(rows)).not.toContain('test-only-key');
  await setWebSearchEnabled(ctx, false);
  expect(await readWebSearchSettings(ctx)).toEqual({ configured: true, enabled: false });
  let deleted = '';
  await deleteWebSearchKey(ctx, { async deleteSecret(id) { deleted = id; } });
  expect(deleted).toBe(TAVILY_SECRET_ID);
  expect(await readWebSearchSettings(ctx)).toEqual({ configured: false, enabled: false });
});

test('a keychain deletion failure leaves search disabled and lets the user retry', async () => {
  const ctx = testCtx(await testDb());
  await saveWebSearchKey(ctx, 'test-only-key', { async setSecret() {} });
  await expect(deleteWebSearchKey(ctx, { async deleteSecret() { throw new Error('denied'); } })).rejects.toThrow();
  expect(await readWebSearchSettings(ctx)).toEqual({ configured: true, enabled: false });
  await deleteWebSearchKey(ctx, { async deleteSecret() {} });
  expect(await readWebSearchSettings(ctx)).toEqual({ configured: false, enabled: false });
});

test('key previews expose only the ends of a long key and never reveal short credentials', async () => {
  expect(await readWebSearchKeyPreview(async (id) => {
    expect(id).toBe(TAVILY_SECRET_ID);
    return 'test-only-tavily-key';
  })).toBe('test••••••••-key');
  expect(await readWebSearchKeyPreview(async () => 'short')).toBe('••••');
  expect(await readWebSearchKeyPreview(async () => null)).toBeNull();
});
