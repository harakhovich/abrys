import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatListRow } from './ChatListRow';
import { createChatMenu } from '../platform/chatMenu';

vi.mock('../platform/chatMenu', () => ({ nativeChatMenus: true, createChatMenu: vi.fn() }));
const create = vi.mocked(createChatMenu);
const popup = vi.fn();
const close = vi.fn(async () => {});
beforeEach(() => { vi.resetAllMocks(); create.mockResolvedValue({ popup, close }); });
afterEach(cleanup);

function setup() {
  const props = {
    chat: { id: 'c1', title: 'Algebra', pinned: false, lastActivityAt: '2026-11-11T12:00:00Z' },
    active: false, label: (key: string) => key,
    onOpen: vi.fn(), onRename: vi.fn(), onMove: vi.fn(), onDelete: vi.fn(),
  };
  return { ...render(<ChatListRow {...props} />), ...props, user: userEvent.setup() };
}

it('shows the unread dot only for chats with unread side replies', () => {
  const { rerender } = render(<ChatListRow
    chat={{ id: 'c1', title: 'Algebra', pinned: false, lastActivityAt: '2026-11-11T12:00:00Z', unreadCount: 2 }}
    active={false} label={(key) => key} onOpen={vi.fn()} onRename={vi.fn()} />);
  expect(screen.getByTestId('chat-unread').getAttribute('aria-label')).toBe('unread.messages');
  rerender(<ChatListRow
    chat={{ id: 'c1', title: 'Algebra', pinned: false, lastActivityAt: '2026-11-11T12:00:00Z', unreadCount: 0 }}
    active={false} label={(key) => key} onOpen={vi.fn()} onRename={vi.fn()} />);
  expect(screen.queryByTestId('chat-unread')).toBeNull();
});

it('opens a system menu from the ellipsis and renames inline without an HTML popup', async () => {
  const { user, onRename, onOpen } = setup();
  await user.click(screen.getByTestId('chat-actions'));
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  act(() => create.mock.calls[0]![0].onRename());
  const input = screen.getByTestId('rename-chat-input');
  expect(document.activeElement).toBe(input);
  await user.clear(input);
  await user.type(input, '  Groups  {Enter}');
  expect(onRename).toHaveBeenCalledExactlyOnceWith('c1', 'Groups');
  expect(onOpen).not.toHaveBeenCalled();
});

it('opens from the keyboard and dispatches only one action for the correct chat', async () => {
  const { onMove, onDelete } = setup();
  fireEvent.keyDown(screen.getByTestId('chat-actions'), { key: 'ArrowDown' });
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  act(() => create.mock.calls[0]![0].onMove?.());
  expect(onMove).toHaveBeenCalledExactlyOnceWith('c1');
  act(() => create.mock.calls[0]![0].onDelete?.());
  expect(onDelete).not.toHaveBeenCalled();
});

it('invalidates old native callbacks and releases resources on unmount', async () => {
  const { user, unmount, onDelete } = setup();
  await user.click(screen.getByTestId('chat-actions'));
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  unmount();
  expect(close).toHaveBeenCalledOnce();
  create.mock.calls[0]![0].onDelete?.();
  expect(onDelete).not.toHaveBeenCalled();
});

it('reports a failed system menu without substituting an HTML menu', async () => {
  create.mockRejectedValue(new Error('native menu unavailable'));
  const { user } = setup();
  await user.click(screen.getByTestId('chat-actions'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('error.generic'));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
});
