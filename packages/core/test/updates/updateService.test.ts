import { expect, test } from 'bun:test';
import {
  checkForUpdate,
  evaluateUpdate,
  readUpdateSettings,
  setAutoDownload,
  shouldAutoCheck,
  shouldAutoDownload,
  type UpdateBackend,
} from '../../src/updates/updateService';
import type { UpdateManifest } from '../../src/updates/manifest';
import { compareVersions, isOlderThan, parseVersion } from '../../src/updates/version';
import { testCtx, testDb } from '../helpers';

function manifest(overrides: Partial<UpdateManifest> = {}): UpdateManifest {
  return {
    version: '2026.1218.421',
    pub_date: '2026-12-18T01:30:00Z',
    platforms: { 'darwin-aarch64': { signature: 'sig', url: 'https://example.com/app.tar.gz' } },
    ...overrides,
  };
}

test('versions of the release scheme sort in build order, including across a year boundary', () => {
  expect(compareVersions('2026.1218.421', '2026.1218.420')).toBe(1);
  expect(compareVersions('2026.1231.9', '2027.0101.2')).toBe(-1);
  expect(compareVersions('2026.0101.5', '2026.1231.4')).toBe(-1);
  expect(compareVersions('2026.1218.421', '2026.1218.421')).toBe(0);
  expect(isOlderThan('0.1.0', '2026.0101.1')).toBe(true);
});

test('versions must have exactly three numeric parts; four-part strings are rejected', () => {
  expect(parseVersion('2026.1218.421')).toEqual({ major: 2026, minor: 1218, patch: 421 });
  expect(parseVersion('2026.1218.421')).not.toBeNull();
  expect(parseVersion('2026.12.18.421')).toBeNull();
  expect(parseVersion('abc')).toBeNull();
  expect(compareVersions('2026.12.18.421', '0.1.0')).toBeNull();
});

test('evaluateUpdate compares versions and applies the kill-switch policy first', () => {
  expect(evaluateUpdate('2026.1218.421', manifest())).toEqual({ kind: 'upToDate' });
  expect(evaluateUpdate('2026.1217.400', manifest())).toEqual({ kind: 'available', version: '2026.1218.421', buildDate: null });
  expect(evaluateUpdate('0.1.0', manifest({ build_date: '2026-12-18' }))).toEqual({ kind: 'available', version: '2026.1218.421', buildDate: '2026-12-18' });
  expect(evaluateUpdate('2026.0400.1', manifest({ kill_switch: { min_version: '2026.0501.300', mandatory: true, message: 'updates.killSwitch.generic' } }))).toEqual({
    kind: 'forced',
    version: '2026.1218.421',
    buildDate: null,
    mandatory: true,
    messageKey: 'updates.killSwitch.generic',
  });
  expect(evaluateUpdate('2026.1218.421', manifest({ kill_switch: { min_version: '2026.0501.300', mandatory: false, message: 'updates.killSwitch.generic' } }))).toEqual({ kind: 'upToDate' });
  expect(() => evaluateUpdate('0.1.0', manifest({ version: 'not-a-version' }))).toThrowError(/Invalid manifest version/);
});

test('a satisfied kill switch falls back to the plain version comparison', () => {
  const killSwitch = { min_version: '2026.0501.300', mandatory: false, message: 'updates.killSwitch.generic' };
  expect(evaluateUpdate('2026.1218.421', manifest({ version: '2026.1219.422', kill_switch: killSwitch }))).toEqual({ kind: 'available', version: '2026.1219.422', buildDate: null });
});

test('update settings persist auto-download and the last check time', async () => {
  const ctx = testCtx(await testDb());
  expect(await readUpdateSettings(ctx)).toEqual({ autoDownload: false, lastCheckAt: null });
  await setAutoDownload(ctx, true);
  expect(await readUpdateSettings(ctx)).toEqual({ autoDownload: true, lastCheckAt: null });
});

test('shouldAutoCheck waits one day between automatic checks and accepts a broken timestamp', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');
  expect(shouldAutoCheck(now, null)).toBe(true);
  expect(shouldAutoCheck(now, '2026-12-18T11:59:00.000Z')).toBe(false);
  expect(shouldAutoCheck(now, '2026-12-17T11:59:00.000Z')).toBe(true);
  expect(shouldAutoCheck(now, 'not-a-date')).toBe(true);
});

test('checkForUpdate records the check time only when the manifest arrived', async () => {
  const ctx = testCtx(await testDb());
  let calls = 0;
  const backend: UpdateBackend = {
    async fetchManifest() { calls += 1; return manifest(); },
    async downloadAndInstall() { throw new Error('not used in this test'); },
    async restartToInstall() {},
  };
  expect(await checkForUpdate(ctx, backend, '0.1.0')).toEqual({ kind: 'available', version: '2026.1218.421', buildDate: null });
  expect(calls).toBe(1);
  expect((await readUpdateSettings(ctx)).lastCheckAt).toBe('2026-04-01T12:00:00.000Z');
  expect(shouldAutoCheck(new Date('2026-04-01T13:00:00.000Z'), (await readUpdateSettings(ctx)).lastCheckAt)).toBe(false);

  const failing: UpdateBackend = { ...backend, async fetchManifest() { throw new Error('offline'); } };
  await expect(checkForUpdate(ctx, failing, '0.1.0')).rejects.toThrow('offline');
  expect((await readUpdateSettings(ctx)).lastCheckAt).toBe('2026-04-01T12:00:00.000Z');
});

test('auto-download applies for the user setting and always for a mandatory kill switch', () => {
  expect(shouldAutoDownload({ kind: 'upToDate' }, true)).toBe(false);
  expect(shouldAutoDownload({ kind: 'available', version: 'v', buildDate: null }, false)).toBe(false);
  expect(shouldAutoDownload({ kind: 'available', version: 'v', buildDate: null }, true)).toBe(true);
  expect(shouldAutoDownload({ kind: 'forced', version: 'v', buildDate: null, mandatory: false, messageKey: 'k' }, false)).toBe(false);
  expect(shouldAutoDownload({ kind: 'forced', version: 'v', buildDate: null, mandatory: false, messageKey: 'k' }, true)).toBe(true);
  expect(shouldAutoDownload({ kind: 'forced', version: 'v', buildDate: null, mandatory: true, messageKey: 'k' }, false)).toBe(true);
});
