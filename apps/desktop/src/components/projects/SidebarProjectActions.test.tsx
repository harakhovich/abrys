import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SidebarProjectActions } from './SidebarProjectActions';
import { createChatMenu } from '../../platform/chatMenu';

vi.mock('../../platform/chatMenu', () => ({ nativeChatMenus: true, createChatMenu: vi.fn() }));
const create = vi.mocked(createChatMenu);
const popup = vi.fn();
const close = vi.fn(async () => {});
beforeEach(() => { vi.resetAllMocks(); create.mockResolvedValue({ popup, close }); });
afterEach(cleanup);

function setup() {
  const onRename = vi.fn();
  const onDelete = vi.fn();
  const rendered = render(<SidebarProjectActions projectId="p1" label={(key) => key} onRename={onRename} onDelete={onDelete} />);
  return { ...rendered, onRename, onDelete, user: userEvent.setup() };
}

it('opens a native menu with rename and delete and dispatches only the chosen action', async () => {
  const { user, onRename, onDelete } = setup();
  await user.click(screen.getByTestId('project-row-actions'));
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  const options = create.mock.calls[0]![0];
  expect(options.renameLabel).toBe('project.rename');
  expect(options.deleteLabel).toBe('project.delete');
  act(() => options.onRename());
  expect(onRename).toHaveBeenCalledExactlyOnceWith('p1');
  expect(onDelete).not.toHaveBeenCalled();
});

it('reports a failed native menu without substituting an HTML menu', async () => {
  create.mockRejectedValue(new Error('native menu unavailable'));
  const { user } = setup();
  await user.click(screen.getByTestId('project-row-actions'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('error.generic'));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
});
