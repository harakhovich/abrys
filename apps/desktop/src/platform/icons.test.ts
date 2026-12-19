import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import catalog from './iconCatalog.json';

const native = vi.hoisted(() => ({ invoke: vi.fn(), enabled: true }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke, isTauri: () => native.enabled }));
beforeEach(() => { vi.resetModules(); native.invoke.mockReset(); native.enabled = true; });
afterEach(() => vi.restoreAllMocks());

it('requests the installed SF catalog once and notifies consumers when it is available', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  native.invoke.mockResolvedValue({ copy: [137, 80, 78, 71] });
  const icons = await import('./icons');
  const changed = vi.fn();
  const unsubscribe = icons.subscribeIcons(changed);
  await Promise.all([icons.loadNativeIcons(), icons.loadNativeIcons()]);
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith('native_interface_icons');
  expect(icons.iconSnapshot().copy).toBe('data:image/png;base64,iVBORw==');
  expect(changed).toHaveBeenCalledOnce();
  unsubscribe();
});

it('uses Windows system font codepoints without fetching or shipping Apple symbols', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  const icons = await import('./icons');
  await icons.loadNativeIcons();
  expect(icons.iconPlatform()).toBe('windows');
  expect(native.invoke).not.toHaveBeenCalled();
  expect(icons.iconSnapshot()).toEqual({});
  expect(icons.windowsGlyph('copy')).toBe('\ue8c8');
  expect(icons.windowsGlyph('send')).toBe('\ue724');
  for (const icon of Object.values(catalog)) expect(icon.windows).toMatch(/^[ef][0-9a-f]{3}$/);
});

it('keeps the fallback usable in the browser and when the native symbol command is unavailable', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  const icons = await import('./icons');
  native.enabled = false;
  await icons.loadNativeIcons();
  expect(native.invoke).not.toHaveBeenCalled();
  native.enabled = true;
  native.invoke.mockRejectedValue(new Error('old native binary'));
  await expect(icons.loadNativeIcons()).resolves.toBeUndefined();
  expect(icons.iconSnapshot()).toEqual({});
});
