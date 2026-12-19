import { beforeEach, expect, it, vi } from 'vitest';
import { createMessageMenu } from './messageMenu';
import { threadMenuIcon } from './menuIcon';
import { Image } from '@tauri-apps/api/image';

const native = vi.hoisted(() => ({
  item: vi.fn(), icon: vi.fn(), predefined: vi.fn(), menu: vi.fn(), popup: vi.fn(), close: vi.fn(),
}));
vi.mock('@tauri-apps/api/menu', () => ({
  MenuItem: { new: native.item }, IconMenuItem: { new: native.icon }, PredefinedMenuItem: { new: native.predefined }, Menu: { new: native.menu },
}));
vi.mock('./menuIcon', () => ({ threadMenuIcon: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(threadMenuIcon).mockResolvedValue(undefined);
  native.item.mockImplementation(async (options) => ({ ...options, close: native.close }));
  native.icon.mockImplementation(async (options) => ({ ...options, close: native.close }));
  native.predefined.mockImplementation(async (options) => ({ ...options, close: native.close }));
  native.menu.mockResolvedValue({ popup: native.popup, close: native.close });
});

it('uses the platform icon in the native branch menu and releases Windows image handles', async () => {
  const image = new Image(42);
  vi.spyOn(image, 'close').mockResolvedValue();
  vi.mocked(threadMenuIcon).mockResolvedValue(image);
  const menu = await createMessageMenu({ ...options(), showCopy: false });
  expect(native.icon).toHaveBeenCalledWith(expect.objectContaining({ text: 'Discuss separately', icon: image }));
  await menu.close();
  expect(image.close).toHaveBeenCalledOnce();
});

const options = () => ({ branchLabel: 'Discuss separately', copyLabel: 'Copy', selection: false, showCopy: true, onBranch: vi.fn(), onCopy: vi.fn() });

it('uses native items and logical window coordinates, keeping resources alive after popup resolves', async () => {
  const actions = options();
  const menu = await createMessageMenu(actions);
  await menu.popup({ x: 42, y: 73 });
  expect(native.popup.mock.calls[0]![0]).toMatchObject({ type: 'Logical', x: 42, y: 73 });
  expect(native.close).not.toHaveBeenCalled();
  const items = native.menu.mock.calls[0]![0].items;
  items[2].action();
  expect(actions.onBranch).toHaveBeenCalledOnce();
  items[0].action();
  expect(actions.onCopy).toHaveBeenCalledOnce();
  await menu.close();
  expect(native.close).toHaveBeenCalledTimes(4);
});

it('lets the OS copy selected text with its predefined Copy command', async () => {
  const menu = await createMessageMenu({ ...options(), selection: true });
  expect(native.predefined).toHaveBeenCalledWith({ item: 'Copy', text: 'Copy' });
  expect(native.item).toHaveBeenCalledTimes(1);
  await menu.close();
});

it('keeps the ellipsis menu limited to discussing separately', async () => {
  const menu = await createMessageMenu({ ...options(), showCopy: false });
  const items = native.menu.mock.calls[0]![0].items;
  expect(items).toHaveLength(1);
  expect(items[0].text).toBe('Discuss separately');
  expect(native.predefined).not.toHaveBeenCalled();
  await menu.close();
});

it('puts deletion after branching in the native ellipsis menu', async () => {
  const onDelete = vi.fn();
  const actions = { ...options(), showCopy: false, deleteLabel: 'Delete message', onDelete };
  const menu = await createMessageMenu(actions);
  const items = native.menu.mock.calls[0]![0].items;
  expect(items.map((item: { text?: string; item?: string }) => item.text ?? item.item)).toEqual(['Discuss separately', 'Separator', 'Delete message']);
  items[2].action();
  expect(onDelete).toHaveBeenCalledOnce();
  expect(actions.onBranch).not.toHaveBeenCalled();
  await menu.close();
  expect(native.close).toHaveBeenCalledTimes(4);
});

it('supports a deletion-only side-chat menu and disables deletion while generating', async () => {
  const menu = await createMessageMenu({ ...options(), showCopy: false, onBranch: undefined, deleteLabel: 'Delete message', onDelete: vi.fn(), deleteEnabled: false });
  const items = native.menu.mock.calls[0]![0].items;
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ text: 'Delete message', enabled: false });
  expect(threadMenuIcon).not.toHaveBeenCalled();
  await menu.close();
});

it('releases partially created native resources if creating the menu fails', async () => {
  native.menu.mockRejectedValue(new Error('menu unavailable'));
  await expect(createMessageMenu(options())).rejects.toThrow('menu unavailable');
  expect(native.close).toHaveBeenCalledTimes(3);
});
