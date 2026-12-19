import { afterEach, expect, it, vi } from 'vitest';
import { Image } from '@tauri-apps/api/image';
import { NativeIcon } from '@tauri-apps/api/menu';
import { threadMenuIcon } from './menuIcon';

const fonts = Object.getOwnPropertyDescriptor(document, 'fonts');
afterEach(() => {
  vi.restoreAllMocks();
  if (fonts) Object.defineProperty(document, 'fonts', fonts);
  else Reflect.deleteProperty(document, 'fonts');
});

it('uses a template image supplied by macOS for native menus', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  expect(await threadMenuIcon()).toBe(NativeIcon.FollowLinkFreestanding);
});

it('renders the Windows system glyph into a native menu image in the OS color scheme', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  const pixels = new Uint8ClampedArray(32 * 32 * 4);
  const context = { font: '', textAlign: '', textBaseline: '', fillStyle: '', fillText: vi.fn(), getImageData: () => ({ data: pixels }) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: vi.fn().mockResolvedValue([]) } });
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
  const image = new Image(7);
  const createImage = vi.spyOn(Image, 'new').mockResolvedValue(image);
  expect(await threadMenuIcon()).toBe(image);
  expect(context.font).toContain('Segoe Fluent Icons');
  expect(context.font).toContain('Segoe MDL2 Assets');
  expect(context.fillStyle).toBe('#ffffff');
  expect(context.fillText).toHaveBeenCalledWith('\ue8f2', 16, 16);
  expect(createImage).toHaveBeenCalledWith(new Uint8Array(pixels), 32, 32);
});
