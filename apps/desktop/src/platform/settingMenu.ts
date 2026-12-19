import { isTauri } from '@tauri-apps/api/core';
import type { MenuOptions } from '@tauri-apps/api/menu';
import type { MenuPoint } from './messageMenu';

export const nativeSettingMenus = isTauri();

export async function createSettingMenu<T extends string>(options: {
  current: T;
  entries: ReadonlyArray<{ value: T; label: string }>;
  onSelect: (value: T) => void;
}) {
  const [{ Menu, CheckMenuItem }, { LogicalPosition }] = await Promise.all([
    import('@tauri-apps/api/menu'), import('@tauri-apps/api/dpi'),
  ]);
  const resources: Array<{ close: () => Promise<void> }> = [];
  const close = async () => { await Promise.allSettled(resources.map((resource) => resource.close())); };
  try {
    const items: NonNullable<MenuOptions['items']> = [];
    for (const entry of options.entries) {
      const item = await CheckMenuItem.new({
        text: entry.label,
        checked: entry.value === options.current,
        action: () => options.onSelect(entry.value),
      });
      resources.push(item);
      items.push(item);
    }
    const menu = await Menu.new({ items });
    resources.push(menu);
    // popup() resolves when shown. Keep handles alive until the next menu or
    // unmount, so the selected item's action remains available.
    return { popup: (point: MenuPoint) => menu.popup(new LogicalPosition(point.x, point.y)), close };
  } catch (error) {
    await close();
    throw error;
  }
}
