import { isTauri } from '@tauri-apps/api/core';
import type { MenuOptions } from '@tauri-apps/api/menu';
import { threadMenuIcon } from './menuIcon';

export const nativeMessageMenus = isTauri();
export const macMessageGestures = /Mac|iPhone|iPad/.test(navigator.platform);
export interface MenuPoint { x: number; y: number }

export async function createMessageMenu(options: {
  branchLabel: string;
  copyLabel: string;
  selection: boolean;
  showCopy: boolean;
  onBranch?: () => void;
  onCopy: () => void;
  deleteLabel?: string;
  onDelete?: () => void;
  deleteEnabled?: boolean;
}) {
  const [{ Menu, MenuItem, IconMenuItem, PredefinedMenuItem }, { LogicalPosition }] = await Promise.all([
    import('@tauri-apps/api/menu'), import('@tauri-apps/api/dpi'),
  ]);
  const resources: Array<{ close: () => Promise<void> }> = [];
  const close = async () => { await Promise.allSettled(resources.map((resource) => resource.close())); };
  try {
    const items: NonNullable<MenuOptions['items']> = [];
    if (options.showCopy) {
      const copy = options.selection
        ? await PredefinedMenuItem.new({ item: 'Copy', text: options.copyLabel })
        : await MenuItem.new({ text: options.copyLabel, action: options.onCopy });
      resources.push(copy);
      items.push(copy);
    }
    const separate = async () => {
      if (!items.length) return;
      const separator = await PredefinedMenuItem.new({ item: 'Separator' });
      resources.push(separator);
      items.push(separator);
    };
    if (options.onBranch) {
      await separate();
      const icon = await threadMenuIcon().catch(() => undefined);
      if (icon && typeof icon !== 'string') resources.push(icon);
      const branch = icon
        ? await IconMenuItem.new({ text: options.branchLabel, action: options.onBranch, icon })
        : await MenuItem.new({ text: options.branchLabel, action: options.onBranch });
      resources.push(branch);
      items.push(branch);
    }
    if (options.onDelete && options.deleteLabel) {
      await separate();
      const remove = await MenuItem.new({ text: options.deleteLabel, action: options.onDelete, enabled: options.deleteEnabled ?? true });
      resources.push(remove);
      items.push(remove);
    }
    const menu = await Menu.new({ items });
    resources.push(menu);
    // popup() resolves when shown. Keep handles alive until the next menu or
    // unmount, so action channels survive until the user makes a choice.
    return { popup: (point: MenuPoint) => menu.popup(new LogicalPosition(point.x, point.y)), close };
  } catch (error) {
    await close();
    throw error;
  }
}
