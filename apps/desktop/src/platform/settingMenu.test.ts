import { beforeEach, expect, it, vi } from 'vitest';
import { createSettingMenu } from './settingMenu';

const native = vi.hoisted(() => ({ check: vi.fn(), menu: vi.fn(), popup: vi.fn(), close: vi.fn() }));
vi.mock('@tauri-apps/api/menu', () => ({
  CheckMenuItem: { new: native.check }, Menu: { new: native.menu },
}));
beforeEach(() => {
  vi.resetAllMocks();
  native.check.mockImplementation(async (options) => ({ ...options, close: native.close }));
  native.menu.mockResolvedValue({ popup: native.popup, close: native.close });
});

const entries = [
  { value: 'light' as const, label: 'Light' },
  { value: 'dark' as const, label: 'Dark' },
  { value: 'system' as const, label: 'System' },
];

it('marks the current value, forwards the chosen entry and uses logical coordinates', async () => {
  const onSelect = vi.fn();
  const menu = await createSettingMenu({ current: 'dark', entries, onSelect });
  const items = native.menu.mock.calls[0]![0].items;
  expect(items.map((item: { text: string; checked: boolean }) => [item.text, item.checked])).toEqual([
    ['Light', false], ['Dark', true], ['System', false],
  ]);
  items[2].action();
  expect(onSelect).toHaveBeenCalledWith('system');
  await menu.popup({ x: 42, y: 73 });
  expect(native.popup.mock.calls[0]![0]).toMatchObject({ type: 'Logical', x: 42, y: 73 });
  expect(native.close).not.toHaveBeenCalled();
  await menu.close();
  expect(native.close).toHaveBeenCalledTimes(4);
});

it('releases created native items when construction fails', async () => {
  native.menu.mockRejectedValue(new Error('menu unavailable'));
  await expect(createSettingMenu({ current: 'light', entries, onSelect: vi.fn() })).rejects.toThrow('menu unavailable');
  expect(native.close).toHaveBeenCalledTimes(3);
});
