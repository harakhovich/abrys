import { invoke, isTauri } from '@tauri-apps/api/core';
import catalog from './iconCatalog.json';

export type IconName = keyof typeof catalog;
export type IconPlatform = 'macos' | 'windows' | 'other';
export function iconPlatform(platform = navigator.platform): IconPlatform {
  if (/Mac/.test(platform)) return 'macos';
  if (/Win/.test(platform)) return 'windows';
  return 'other';
}

let symbols: Partial<Record<IconName, string>> = {};
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
export function loadNativeIcons(): Promise<void> {
  if (!isTauri() || iconPlatform() !== 'macos') return Promise.resolve();
  loading ??= invoke<Partial<Record<IconName, number[]>>>('native_interface_icons').then((images) => {
    const next: Partial<Record<IconName, string>> = {};
    for (const name of Object.keys(catalog) as IconName[]) {
      const bytes = images[name];
      if (bytes?.length) next[name] = `data:image/png;base64,${btoa(bytes.map((byte) => String.fromCharCode(byte)).join(''))}`;
    }
    symbols = next;
    for (const listener of listeners) listener();
  }).catch(() => { /* An older native binary or unavailable symbol keeps the vector fallback. */ });
  return loading;
}
export function subscribeIcons(listener: () => void) {
  listeners.add(listener);
  void loadNativeIcons();
  return () => { listeners.delete(listener); };
}
export const iconSnapshot = () => symbols;
export function windowsGlyph(name: IconName): string {
  return String.fromCodePoint(Number.parseInt(catalog[name].windows, 16));
}
