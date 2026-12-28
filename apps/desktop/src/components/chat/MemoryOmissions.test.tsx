import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryDiagnostics } from '@abrys/core';
import { translate } from '../../i18n';
import { loadMemoryOmissions } from '../../app';
import { MemoryOmissions } from './MemoryOmissions';

vi.mock('../../app', () => ({
  loadMemoryOmissions: vi.fn(),
}));

vi.mock('../../session', () => ({
  useSession: () => ({
    t: (key: string, vars?: Record<string, string | number>) => translate('en', key, vars),
  }),
}));

const omitted: MemoryDiagnostics = {
  projectId: 'P1',
  complete: false,
  scopes: [
    {
      scope: 'application',
      revision: 4,
      complete: false,
      writeGuidanceIncluded: false,
      included: [{ id: 'INCLUDED-1', tokens: 12 }],
      omitted: [{ id: 'OMITTED-1', tokens: 88, reason: 'memory_overflow' }],
    },
    {
      scope: 'project',
      projectId: 'P1',
      revision: 2,
      complete: true,
      writeGuidanceIncluded: false,
      included: [{ id: 'PROJECT-1', tokens: 20 }],
      omitted: [],
    },
  ],
};

function renderOmissions() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryOmissions messageId="answer-1" /></QueryClientProvider>);
  return userEvent.setup();
}

beforeEach(() => {
  vi.mocked(loadMemoryOmissions).mockReset();
});

afterEach(cleanup);

describe('MemoryOmissions', () => {
  it('loads only on open and lists only omitted IDs', async () => {
    vi.mocked(loadMemoryOmissions).mockResolvedValue(omitted);
    const user = renderOmissions();
    expect(loadMemoryOmissions).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('memory-omissions-summary'));
    expect(loadMemoryOmissions).toHaveBeenCalledWith('answer-1');
    expect(await screen.findByTestId('memory-omission-application-OMITTED-1')).toBeTruthy();
    expect(screen.getByTestId('memory-omissions-application').textContent).toContain('Application · Revision 4');
    expect(screen.getByTestId('memory-omission-application-OMITTED-1').textContent).toContain('88 tokens');
    expect(screen.queryByTestId('memory-omissions-project')).toBeNull();
    expect(document.body.textContent).not.toContain('INCLUDED-1');
  });

  it('shows no omissions when the saved diagnostics are complete', async () => {
    vi.mocked(loadMemoryOmissions).mockResolvedValue({
      ...omitted,
      complete: true,
      scopes: omitted.scopes.map((scope) => ({ ...scope, complete: true, omitted: [] })),
    });
    const user = renderOmissions();
    await user.click(screen.getByTestId('memory-omissions-summary'));
    expect((await screen.findByTestId('memory-omissions-none')).textContent).toContain('No memory entries were omitted.');
  });

  it('shows a missing diagnostic state', async () => {
    vi.mocked(loadMemoryOmissions).mockResolvedValue(null);
    const user = renderOmissions();
    await user.click(screen.getByTestId('memory-omissions-summary'));
    expect((await screen.findByTestId('memory-omissions-none')).textContent).toContain('No memory diagnostics were saved for this answer.');
  });

  it('shows an error when the diagnostic cannot be read', async () => {
    vi.mocked(loadMemoryOmissions).mockRejectedValue(new Error('read failed'));
    const user = renderOmissions();
    await user.click(screen.getByTestId('memory-omissions-summary'));
    expect(await screen.findByTestId('memory-omissions-error')).toBeTruthy();
  });
});
