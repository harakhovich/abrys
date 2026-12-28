import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../i18n';
import { ProjectContextDialog } from './ProjectContextDialog';

const loadProjectContext = vi.fn();
const saveProjectContext = vi.fn();
const onClose = vi.fn();

vi.mock('../../app', () => ({
  loadProjectContext: (...args: unknown[]) => loadProjectContext(...args),
  saveProjectContext: (...args: unknown[]) => saveProjectContext(...args),
  projectContextStarter: (locale: string) => (locale === 'en' ? 'Starter goal.' : undefined),
}));
vi.mock('../../session', () => ({
  useSession: () => ({
    t: (key: string, vars?: Record<string, string | number>) => translate('en', key, vars),
    locale: 'en',
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function openDialog(projectId = 'project-1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ProjectContextDialog projectId={projectId} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { ...view, client, user: userEvent.setup() };
}

describe('ProjectContextDialog', () => {
  it('shows a starter draft, enables it with the keyboard, and saves the edited text', async () => {
    loadProjectContext.mockResolvedValue({ projectId: 'project-1', instructions: '', enabled: false });
    saveProjectContext.mockResolvedValue({ projectId: 'project-1', instructions: 'Edited goal.', enabled: true });
    const { user } = openDialog();

    const text = await screen.findByTestId('project-context-text');
    expect((text as HTMLTextAreaElement).value).toBe('Starter goal.');
    expect(document.activeElement).toBe(text);
    expect((screen.getByTestId('project-context-enabled') as HTMLInputElement).checked).toBe(false);

    await user.clear(text);
    await user.type(text, 'Edited goal.');
    const enabled = screen.getByTestId('project-context-enabled');
    await user.tab();
    expect(document.activeElement).toBe(enabled);
    await user.keyboard(' ');
    expect((enabled as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByTestId('project-context-save'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saveProjectContext).toHaveBeenCalledWith('project-1', 'Edited goal.', true);
  });

  it('does not store the untouched starter when saving with the field off', async () => {
    loadProjectContext.mockResolvedValue({ projectId: 'project-1', instructions: '', enabled: false });
    saveProjectContext.mockResolvedValue({ projectId: 'project-1', instructions: '', enabled: false });
    const { user } = openDialog();
    await screen.findByTestId('project-context-text');
    await user.click(screen.getByTestId('project-context-save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saveProjectContext).toHaveBeenCalledWith('project-1', '', false);
  });

  it('requires text when enabling, keeps the draft, and focuses the textarea', async () => {
    loadProjectContext.mockResolvedValue({ projectId: 'project-1', instructions: '', enabled: false });
    const { user } = openDialog();
    const text = await screen.findByTestId('project-context-text');
    await user.clear(text);
    await user.click(screen.getByTestId('project-context-enabled'));
    await user.click(screen.getByTestId('project-context-save'));
    expect(await screen.findByText('Enter context text when the field is on.')).toBeTruthy();
    expect(text.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(text);
    expect(saveProjectContext).not.toHaveBeenCalled();
  });

  it('keeps the draft and shows an error when saving fails', async () => {
    loadProjectContext.mockResolvedValue({ projectId: 'project-1', instructions: 'Kept goal.', enabled: true });
    saveProjectContext.mockRejectedValueOnce(new Error('write failed'))
      .mockResolvedValue({ projectId: 'project-1', instructions: 'Unsaved edit.', enabled: false });
    const { user } = openDialog();
    const text = await screen.findByTestId('project-context-text');
    expect((text as HTMLTextAreaElement).value).toBe('Kept goal.');
    expect((screen.getByTestId('project-context-enabled') as HTMLInputElement).checked).toBe(true);
    await user.clear(text);
    await user.type(text, 'Unsaved edit.');
    await user.click(screen.getByTestId('project-context-enabled'));
    await user.click(screen.getByTestId('project-context-save'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((text as HTMLTextAreaElement).value).toBe('Unsaved edit.');
    expect((screen.getByTestId('project-context-enabled') as HTMLInputElement).checked).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('project-context-save'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(saveProjectContext).toHaveBeenLastCalledWith('project-1', 'Unsaved edit.', false);
  });

  it('does not seed a draft from a stale cached result on reopen', async () => {
    loadProjectContext.mockResolvedValue({ projectId: 'project-1', instructions: 'FRESH SAVED', enabled: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['project-context', 'project-1'], { projectId: 'project-1', instructions: 'STALE CACHED', enabled: true });
    const view = render(
      <QueryClientProvider client={client}>
        <ProjectContextDialog projectId="project-1" onClose={onClose} />
      </QueryClientProvider>,
    );
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    const text = await screen.findByTestId('project-context-text');
    expect((text as HTMLTextAreaElement).value).toBe('FRESH SAVED');
    expect((screen.getByTestId('project-context-enabled') as HTMLInputElement).checked).toBe(false);
    expect(loadProjectContext).toHaveBeenCalledWith('project-1');
  });

  it('does not allow a save when the stored context cannot be read', async () => {
    loadProjectContext.mockRejectedValueOnce(new Error('read failed'));
    const { user } = openDialog();
    await screen.findByRole('alert');
    expect(screen.queryByTestId('project-context-save')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(saveProjectContext).not.toHaveBeenCalled();
  });

  it('cancels without saving', async () => {
    loadProjectContext.mockResolvedValue({ projectId: 'project-1', instructions: 'Kept goal.', enabled: false });
    const { user } = openDialog();
    await screen.findByTestId('project-context-text');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(saveProjectContext).not.toHaveBeenCalled();
  });
});
