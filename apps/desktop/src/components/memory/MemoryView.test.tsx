import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryEntry } from '@abrys/core';
import { translate } from '../../i18n';
import { deleteMemoryEntry, loadMemory, loadMemoryUndo, restoreMemoryEntry, undoMemoryBatch } from '../../app';
import { MemoryView } from './MemoryView';

vi.mock('../../app', () => ({
  loadMemory: vi.fn(),
  loadMemoryUndo: vi.fn(),
  undoMemoryBatch: vi.fn(),
  restoreMemoryEntry: vi.fn(),
  deleteMemoryEntry: vi.fn(),
}));

vi.mock('../../session', () => ({
  useSession: () => ({
    t: (key: string, vars?: Record<string, string | number>) => translate('en', key, vars),
  }),
}));

const scope = { scope: 'project', projectId: 'review' } as const;
const active: MemoryEntry = { id: 'active', status: 'active', context: 'Active context', content: 'Active content.' };
const archived: MemoryEntry = { id: 'archived', status: 'archived', context: 'Archived context', content: 'Archived content.' };
const data = (revision = 2, entries: MemoryEntry[] = [active, archived]) => ({ revision, entries });

function renderView() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><MemoryView projectId={scope.projectId} /></QueryClientProvider>);
  return { ...view, client, user: userEvent.setup() };
}

beforeEach(() => {
  vi.mocked(loadMemory).mockReset().mockResolvedValue(data());
  vi.mocked(loadMemoryUndo).mockReset().mockResolvedValue(2);
  vi.mocked(undoMemoryBatch).mockReset().mockResolvedValue({ revision: 3, ids: [], status: 'applied' });
  vi.mocked(restoreMemoryEntry).mockReset().mockResolvedValue({ revision: 3, ids: [], status: 'applied' });
  vi.mocked(deleteMemoryEntry).mockReset().mockResolvedValue({ revision: 3, ids: [], status: 'applied' });
});

afterEach(cleanup);

describe('MemoryView', () => {
  it('retries after an undo read error', async () => {
    vi.mocked(loadMemoryUndo).mockRejectedValueOnce(new Error('undo failed'));
    const { user } = renderView();
    await screen.findByTestId('memory-entry-active');
    expect(await screen.findByTestId('memory-error')).toBeTruthy();
    expect(screen.queryByTestId('memory-undo')).toBeNull();
    await user.click(screen.getByTestId('memory-retry'));
    expect(await screen.findByTestId('memory-undo')).toBeTruthy();
    expect(screen.queryByTestId('memory-error')).toBeNull();
  });

  it('hides stale data after a failed refresh', async () => {
    vi.mocked(restoreMemoryEntry).mockRejectedValueOnce(new Error('restore failed'));
    const { user } = renderView();
    await screen.findByTestId('memory-entry-archived');
    vi.mocked(loadMemory).mockRejectedValueOnce(new Error('load failed'));
    await user.click(screen.getByTestId('memory-restore-archived'));
    expect(await screen.findByTestId('memory-error')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByText('Active content.')).toBeNull();
      expect(screen.queryByTestId('memory-entry-archived')).toBeNull();
    });
    await user.click(screen.getByTestId('memory-retry'));
    expect(await screen.findByTestId('memory-entry-archived')).toBeTruthy();
  });

  it('focuses the heading after undo', async () => {
    vi.mocked(loadMemory).mockResolvedValueOnce(data()).mockResolvedValue(data(3));
    vi.mocked(loadMemoryUndo).mockResolvedValueOnce(2).mockResolvedValue(null);
    const { user } = renderView();
    await screen.findByTestId('memory-undo');
    await user.click(screen.getByTestId('memory-undo'));
    expect(undoMemoryBatch).toHaveBeenCalledWith(scope, 2);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('memory-heading')));
  });

  it('focuses the restored entry after restore', async () => {
    vi.mocked(loadMemory).mockResolvedValueOnce(data()).mockResolvedValue(data(3, [active, { ...archived, status: 'active' }]));
    const { user } = renderView();
    await screen.findByTestId('memory-entry-archived');
    await user.click(screen.getByTestId('memory-restore-archived'));
    expect(restoreMemoryEntry).toHaveBeenCalledWith(scope, 'archived', 2);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('memory-entry-archived')));
  });

  it('uses the captured revision when the list refetches before confirmation', async () => {
    const { user, client } = renderView();
    await screen.findByTestId('memory-entry-active');
    await user.click(screen.getByTestId('memory-delete-active'));
    await screen.findByTestId('memory-confirm-delete');
    vi.mocked(loadMemory).mockResolvedValue(data(3, [{ ...active, content: 'Changed content.' }, archived]));
    await client.invalidateQueries();
    expect(await screen.findByText('Changed content.')).toBeTruthy();
    await user.click(screen.getByTestId('memory-confirm-delete'));
    expect(deleteMemoryEntry).toHaveBeenCalledWith(scope, 'active', 2);
  });

  it('closes the confirmation after a failed delete', async () => {
    vi.mocked(deleteMemoryEntry).mockRejectedValueOnce(new Error('delete failed'));
    const { user } = renderView();
    await screen.findByTestId('memory-entry-active');
    await user.click(screen.getByTestId('memory-delete-active'));
    await user.click(await screen.findByTestId('memory-confirm-delete'));
    expect(deleteMemoryEntry).toHaveBeenCalledWith(scope, 'active', 2);
    expect(await screen.findByTestId('memory-error')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('memory-entry-active')).toBeTruthy();
  });

  it('shows the new revision on reopen and hides undo for the previous revision', async () => {
    const { unmount, client } = renderView();
    await screen.findByText('Active content.');
    unmount();
    vi.mocked(loadMemory).mockResolvedValue(data(3, [{ ...active, content: 'Fresh content.' }, archived]));
    render(<QueryClientProvider client={client}><MemoryView projectId={scope.projectId} /></QueryClientProvider>);
    expect(await screen.findByText('Fresh content.')).toBeTruthy();
    expect(screen.queryByTestId('memory-undo')).toBeNull();
  });
});
