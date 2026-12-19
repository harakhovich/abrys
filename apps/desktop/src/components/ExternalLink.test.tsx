import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalLink } from './ExternalLink';
const openUrl = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: (...args: unknown[]) => openUrl(...args) }));
afterEach(() => { cleanup(); openUrl.mockReset(); });
it('opens a real web source in the native external browser and reports failure', async () => {
  openUrl.mockRejectedValue(new Error('native failure'));
  render(<ExternalLink href="https://example.com/docs">Docs</ExternalLink>);
  fireEvent.click(screen.getByRole('link'));
  await waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://example.com/docs'));
  expect((await screen.findByRole('alert')).textContent).toContain('Could not open the link.');
});
it('does not make unsafe or unconfirmed URLs into clickable sources', () => {
  render(<><ExternalLink href="javascript:alert(1)">Unsafe</ExternalLink><ExternalLink href="https://invented.example" allowedUrls={new Set(['https://example.com/'])}>Invented</ExternalLink></>);
  expect(screen.queryByRole('link')).toBeNull();
});
