import { beforeEach, expect, it, vi } from 'vitest';
import { createChatMenu } from './chatMenu';

const native = vi.hoisted(() => ({ item: vi.fn(), separator: vi.fn(), menu: vi.fn(), popup: vi.fn(), close: vi.fn() }));
vi.mock('@tauri-apps/api/menu', () => ({
  MenuItem: { new: native.item }, PredefinedMenuItem: { new: native.separator }, Menu: { new: native.menu },
}));
beforeEach(() => {
  vi.resetAllMocks();
  native.item.mockImplementation(async (options) => ({ ...options, close: native.close }));
  native.separator.mockImplementation(async (options) => ({ ...options, close: native.close }));
  native.menu.mockResolvedValue({ popup: native.popup, close: native.close });
});
const options = () => ({ renameLabel: 'Rename', moveLabel: 'Move', deleteLabel: 'Delete', onRename: vi.fn(), onMove: vi.fn(), onDelete: vi.fn() });

it('uses native items, a separator before deletion and logical window coordinates', async () => {
  const actions = options();
  const menu = await createChatMenu(actions);
  const items = native.menu.mock.calls[0]![0].items;
  expect(items.map((item: { text?: string; item?: string }) => item.text ?? item.item)).toEqual(['Rename', 'Move', 'Separator', 'Delete']);
  items[3].action();
  expect(actions.onDelete).toHaveBeenCalledOnce();
  expect(actions.onRename).not.toHaveBeenCalled();
  await menu.popup({ x: 12, y: 34 });
  expect(native.popup.mock.calls[0]![0]).toMatchObject({ type: 'Logical', x: 12, y: 34 });
  expect(native.close).not.toHaveBeenCalled();
  await menu.close();
  expect(native.close).toHaveBeenCalledTimes(5);
});

it('releases created native items when construction fails', async () => {
  native.menu.mockRejectedValue(new Error('failed'));
  await expect(createChatMenu(options())).rejects.toThrow('failed');
  expect(native.close).toHaveBeenCalledTimes(4);
});

it('keeps the title menu deletion item disabled and exposes rename', async () => {
  const onRename = vi.fn();
  const menu = await createChatMenu({ renameLabel: 'Rename', deleteLabel: 'Delete', deleteDisabled: true, onRename });
  const items = native.menu.mock.calls[0]![0].items;
  expect(items[2]).toMatchObject({ text: 'Delete', enabled: false });
  expect(items[2].action).toBeUndefined();
  items[0].action();
  expect(onRename).toHaveBeenCalledOnce();
  await menu.close();
});
