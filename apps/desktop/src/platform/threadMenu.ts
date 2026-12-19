import { isTauri } from '@tauri-apps/api/core';
import type { MenuPoint } from './messageMenu';

export const nativeThreadMenus = isTauri();

export async function createThreadMenu(options: { deleteLabel: string; onDelete: () => void }) {
  const [{ Menu, MenuItem }, { LogicalPosition }] = await Promise.all([
    import('@tauri-apps/api/menu'), import('@tauri-apps/api/dpi'),
  ]);
  const item = await MenuItem.new({ text: options.deleteLabel, action: options.onDelete });
  const menu = await Menu.new({ items: [item] });
  return {
    popup: (point: MenuPoint) => menu.popup(new LogicalPosition(point.x, point.y)),
    close: async () => {
      await Promise.allSettled([item.close(), menu.close()]);
    },
  };
}
