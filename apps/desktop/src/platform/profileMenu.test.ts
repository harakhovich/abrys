import { beforeEach, expect, it, vi } from 'vitest';
import { createProfileMenu } from './profileMenu';

const native = vi.hoisted(() => ({ item: vi.fn(), menu: vi.fn(), popup: vi.fn(), close: vi.fn() }));
vi.mock('@tauri-apps/api/menu', () => ({
  MenuItem: { new: native.item }, Menu: { new: native.menu },
}));
beforeEach(() => {
  vi.resetAllMocks();
  native.item.mockImplementation(async (options) => ({ ...options, close: native.close }));
  native.menu.mockResolvedValue({ popup: native.popup, close: native.close });
});

it('uses a native settings item and logical window coordinates', async () => {
  const onSettings = vi.fn();
  const menu = await createProfileMenu({ settingsLabel: 'Settings', onSettings });
  const items = native.menu.mock.calls[0]![0].items;
  expect(items.map((item: { text?: string }) => item.text)).toEqual(['Settings']);
  items[0].action();
  expect(onSettings).toHaveBeenCalledOnce();
  await menu.popup({ x: 12, y: 34 });
  expect(native.popup.mock.calls[0]![0]).toMatchObject({ type: 'Logical', x: 12, y: 34 });
  expect(native.close).not.toHaveBeenCalled();
  await menu.close();
  expect(native.close).toHaveBeenCalledTimes(2);
});

it('releases created native items when construction fails', async () => {
  native.menu.mockRejectedValue(new Error('failed'));
  await expect(createProfileMenu({ settingsLabel: 'Settings', onSettings: vi.fn() })).rejects.toThrow('failed');
  expect(native.close).toHaveBeenCalledTimes(1);
});