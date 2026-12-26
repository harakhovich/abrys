import { useSyncExternalStore, type CSSProperties } from 'react';
import { iconPlatform, iconSnapshot, subscribeIcons, windowsGlyph, type IconName } from '../platform/icons';

const paths: Record<IconName, string> = {
  check: 'm5 12 4 4L19 6',
  close: 'm6 6 12 12M18 6 6 18',
  back: 'M20 12H4m6-6-6 6 6 6',
  model: 'M7 3h10v4h4v10h-4v4H7v-4H3V7h4zM8 8h8v8H8z',
  user: 'M20 21v-2a7 7 0 0 0-14 0v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
  down: 'M12 4v16m-6-6 6 6 6-6',
  up: 'M12 20V4m-6 6 6-6 6 6',
  file: 'M6 3h8l4 4v14H6zM14 3v5h4',
  folder: 'M3 5h7l2 2h9v13H3z',
  plus: 'M12 5v14M5 12h14',
  compose: 'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M15 3l6 6M9 15l1-5L18 2a2.8 2.8 0 0 1 4 4l-8 8z',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  map: 'M9 3 3 5v16l6-2 6 2 6-2V3l-6 2zM9 3v16M15 5v16',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z',
  theme: 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9',
  chevron: 'm8 14 4-4 4 4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  sidebar: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm4 0v16',
  send: 'M12 20V4m-6 6 6-6 6 6',
  stop: 'M6 6h12v12H6z',
  edit: 'm15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z',
  refresh: 'M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 13 3M18 18A8 8 0 0 1 5 15',
  thread: 'M4 4h16v12H9l-5 4z',
  pin: 'm9 3 6 0-1 6 4 4v2H6v-2l4-4zM12 15v7',
  copy: 'M9 9h12v12H9zM15 5V3H3v12h2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  chevronRight: 'm9 5 7 7-7 7',
  folderMove: 'M3 5h7l2 2h9v13H3zM8 13h8m-3-3 3 3-3 3',
} as const;

export function AppIcon({ name, size = 20, style, className = '' }: { name: IconName; size?: number; style?: CSSProperties; className?: string }) {
  const symbols = useSyncExternalStore(subscribeIcons, iconSnapshot);
  const platform = iconPlatform();
  const common = { width: size, height: size, ...style };
  if (platform === 'windows') return <span className={`app-icon app-icon-windows ${className}`} aria-hidden="true" data-icon={name} data-icon-source="segoe"
    style={{ ...common, fontSize: size }}>{windowsGlyph(name)}</span>;
  const symbol = platform === 'macos' ? symbols[name] : undefined;
  if (symbol) return <span className={`app-icon app-icon-macos ${className}`} aria-hidden="true" data-icon={name} data-icon-source="sf-symbol"
    style={{ ...common, maskImage: `url("${symbol}")`, WebkitMaskImage: `url("${symbol}")` }} />;
  return <svg className={`app-icon ${className}`} style={style} data-icon={name} data-icon-source="fallback" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
