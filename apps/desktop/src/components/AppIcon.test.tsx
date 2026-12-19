import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppIcon } from './AppIcon';

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke, isTauri: () => true }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('tints SF Symbols with currentColor on macOS and switches to Segoe glyphs on Windows', async () => {
  const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  native.invoke.mockResolvedValue({ copy: [137, 80, 78, 71] });
  const { container, rerender } = render(<button aria-label="Copy"><AppIcon name="copy" size={18} /></button>);
  await waitFor(() => expect(container.querySelector('[data-icon-source="sf-symbol"]')).not.toBeNull());
  const symbol = container.querySelector<HTMLElement>('[data-icon="copy"]')!;
  expect(symbol.style.maskImage).toContain('data:image/png;base64,');
  expect(symbol.style.width).toBe('18px');
  expect(symbol.getAttribute('aria-hidden')).toBe('true');
  platform.mockReturnValue('Win32');
  rerender(<button aria-label="Copy"><AppIcon name="copy" size={18} /></button>);
  expect(container.querySelector('[data-icon-source="sf-symbol"]')).toBeNull();
  expect(container.querySelector('[data-icon-source="segoe"]')?.textContent).toBe('\ue8c8');
});
