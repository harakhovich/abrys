import { isTauri } from '@tauri-apps/api/core';
import type { PredefinedMenuItemOptions } from '@tauri-apps/api/menu';

/**
 * Native macOS application menu (ADR-026 D6). The caller supplies localized labels
 * and the current update action, then rebuilds the menu when either changes.
 * The module holds no store or i18n imports, so it stays a pure platform adapter.
 */
export type AppMenuAction = 'check' | 'download' | 'restart';

export interface AppMenuLabels {
  appName: string;
  about: string;
  services: string;
  hide: string;
  hideOthers: string;
  showAll: string;
  quit: string;
  edit: string;
  undo: string;
  redo: string;
  cut: string;
  copy: string;
  paste: string;
  selectAll: string;
  window: string;
  minimize: string;
  close: string;
}

export interface AppMenuUpdateItem {
  text: string;
  enabled: boolean;
  action: AppMenuAction;
}

export interface AppMenuOptions {
  labels: () => AppMenuLabels;
  appVersion: () => Promise<string>;
  updateItem: () => AppMenuUpdateItem;
  onAction: (action: AppMenuAction) => void;
}

export const nativeAppMenuAvailable = isTauri() && /Mac/.test(navigator.platform);

/** Build and install the app menu. Returns a close function for the previous menu. */
export async function installAppMenu(options: AppMenuOptions): Promise<{ close: () => Promise<void> }> {
  if (!nativeAppMenuAvailable) return { close: async () => undefined };
  const { Menu, MenuItem, PredefinedMenuItem, Submenu } = await import('@tauri-apps/api/menu');
  const labels = options.labels();
  const version = await options.appVersion();
  const update = options.updateItem();
  const resources: Array<{ close: () => Promise<void> }> = [];
  const close = async () => { await Promise.allSettled(resources.map((resource) => resource.close())); };
  const predefined = async (item: PredefinedMenuItemOptions['item'], text?: string) => {
    const menuItem = await PredefinedMenuItem.new({ item, text });
    resources.push(menuItem);
    return menuItem;
  };
  try {
    const updatesItem = await MenuItem.new({
      text: update.text,
      enabled: update.enabled,
      action: () => options.onAction(update.action),
    });
    const appSubmenu = await Submenu.new({
      text: labels.appName,
      items: [
        await PredefinedMenuItem.new({ item: { About: { name: labels.appName, version } }, text: labels.about }),
        await predefined('Separator'),
        updatesItem,
        await predefined('Separator'),
        await predefined('Services', labels.services),
        await predefined('Separator'),
        await predefined('Hide', labels.hide),
        await predefined('HideOthers', labels.hideOthers),
        await predefined('ShowAll', labels.showAll),
        await predefined('Separator'),
        await predefined('Quit', labels.quit),
      ],
    });
    const editSubmenu = await Submenu.new({
      text: labels.edit,
      items: [
        await predefined('Undo', labels.undo),
        await predefined('Redo', labels.redo),
        await predefined('Separator'),
        await predefined('Cut', labels.cut),
        await predefined('Copy', labels.copy),
        await predefined('Paste', labels.paste),
        await predefined('Separator'),
        await predefined('SelectAll', labels.selectAll),
      ],
    });
    const windowSubmenu = await Submenu.new({
      text: labels.window,
      items: [await predefined('Minimize', labels.minimize), await predefined('CloseWindow', labels.close)],
    });
    const menu = await Menu.new({ items: [appSubmenu, editSubmenu, windowSubmenu] });
    resources.push(menu);
    await menu.setAsAppMenu();
    return { close };
  } catch (error) {
    await close();
    throw error;
  }
}
