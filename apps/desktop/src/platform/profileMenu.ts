import { isTauri } from '@tauri-apps/api/core';
import type { MenuOptions } from '@tauri-apps/api/menu';
import type { MenuPoint } from './messageMenu';

export const nativeProfileMenus = isTauri();

export async function createProfileMenu(options: {
  settingsLabel: string;
  onSettings: () => void;
}) {
  const [{ Menu, MenuItem }, { LogicalPosition }] = await Promise.all([
    import('@tauri-apps/api/menu'), import('@tauri-apps/api/dpi'),
  ]);
  const resources: Array<{ close: () => Promise<void> }> = [];
  const close = async () => { await Promise.allSettled(resources.map((resource) => resource.close())); };
  try {
    const items: NonNullable<MenuOptions['items']> = [];
    const item = await MenuItem.new({ text: options.settingsLabel, action: options.onSettings });
    resources.push(item);
    items.push(item);
    const menu = await Menu.new({ items });
    resources.push(menu);
    // popup() resolves when shown. Keep handles alive until the caller replaces the menu or unmounts.
    return { popup: (point: MenuPoint) => menu.popup(new LogicalPosition(point.x, point.y)), close };
  } catch (error) {
    await close();
    throw error;
  }
}