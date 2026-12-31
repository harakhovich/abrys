import { isTauri } from '@tauri-apps/api/core';
import type { MenuOptions } from '@tauri-apps/api/menu';
import type { MenuPoint } from './messageMenu';

export const nativeChatMenus = isTauri();

export async function createChatMenu(options: {
  leadingActions?: readonly { label: string; run: () => void }[];
  renameLabel: string;
  moveLabel?: string;
  deleteDisabled?: boolean;
  deleteLabel: string;
  onRename: () => void;
  onMove?: () => void;
  onDelete?: () => void;
}) {
  const [{ Menu, MenuItem, PredefinedMenuItem }, { LogicalPosition }] = await Promise.all([
    import('@tauri-apps/api/menu'), import('@tauri-apps/api/dpi'),
  ]);
  const resources: Array<{ close: () => Promise<void> }> = [];
  const close = async () => { await Promise.allSettled(resources.map((resource) => resource.close())); };
  try {
    const items: NonNullable<MenuOptions['items']> = [];
    const add = async (text: string, action?: () => void) => {
      const item = await MenuItem.new({ text, enabled: Boolean(action), ...(action ? { action } : {}) });
      resources.push(item);
      items.push(item);
    };
    const separate = async () => {
      const separator = await PredefinedMenuItem.new({ item: 'Separator' });
      resources.push(separator);
      items.push(separator);
    };
    for (const action of options.leadingActions ?? []) await add(action.label, action.run);
    if (options.leadingActions?.length) await separate();
    await add(options.renameLabel, options.onRename);
    if (options.onMove && options.moveLabel) await add(options.moveLabel, options.onMove);
    if (options.onDelete || options.deleteDisabled) {
      if (!options.leadingActions?.length) await separate();
      await add(options.deleteLabel, options.deleteDisabled ? undefined : options.onDelete);
    }
    const menu = await Menu.new({ items });
    resources.push(menu);
    // Keep action channels alive until the caller replaces the menu or unmounts.
    return { popup: (point: MenuPoint) => menu.popup(new LogicalPosition(point.x, point.y)), close };
  } catch (error) {
    await close();
    throw error;
  }
}
