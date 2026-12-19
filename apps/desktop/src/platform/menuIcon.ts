import type { Image } from '@tauri-apps/api/image';
import type { NativeIcon } from '@tauri-apps/api/menu';
import { iconPlatform, windowsGlyph } from './icons';

/** Native template images on macOS, system-font glyphs on Windows. */
export async function threadMenuIcon(): Promise<Image | NativeIcon | undefined> {
  const platform = iconPlatform();
  if (platform === 'macos') {
    const { NativeIcon } = await import('@tauri-apps/api/menu');
    return NativeIcon.FollowLinkFreestanding;
  }
  if (platform !== 'windows') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  const font = '24px "Segoe Fluent Icons", "Segoe MDL2 Assets"';
  const glyph = windowsGlyph('thread');
  await document.fonts.load(font, glyph);
  context.font = font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = window.matchMedia('(prefers-color-scheme: dark)').matches ? '#ffffff' : '#000000';
  context.fillText(glyph, 16, 16);
  const { Image } = await import('@tauri-apps/api/image');
  return Image.new(new Uint8Array(context.getImageData(0, 0, 32, 32).data), 32, 32);
}
