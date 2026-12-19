import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../session';
import { MarkdownRenderer } from '../components/Markdown';
import { MessageActionsMenu } from '../components/MessageActionsMenu';
import { createMessageMenu } from '../platform/messageMenu';
import { useMessageBranching } from './useMessageBranching';

vi.mock('../platform/messageMenu', () => ({ nativeMessageMenus: true, macMessageGestures: true, createMessageMenu: vi.fn() }));
const create = vi.mocked(createMessageMenu);
const popup = vi.fn();
const close = vi.fn(async () => {});
beforeEach(() => { vi.resetAllMocks(); create.mockResolvedValue({ popup, close }); });
afterEach(() => { window.getSelection()?.removeAllRanges(); cleanup(); });

function Message({ branch, remove, enabled = true, busy = false }: { branch: (fragment?: { text: string }) => void; remove?: () => void; enabled?: boolean; busy?: boolean }) {
  const branching = useMessageBranching('before **term**, after', enabled, branch, remove ? { onDelete: remove, disabled: busy } : undefined);
  return <article {...branching.messageProps} data-testid="message" tabIndex={0}>
    <MarkdownRenderer text="before **term**, after" failed="failed" diagramLater="later" />
    <MessageActionsMenu {...branching.menuProps} />
  </article>;
}
function mount(branch = vi.fn(), actions: { remove?: () => void; enabled?: boolean; busy?: boolean } = {}) {
  return { ...render(<SessionProvider ready initialProfile={null}><Message branch={branch} {...actions} /></SessionProvider>), branch };
}

it('selection alone stays quiet; its native context-menu action preserves the selected hint', async () => {
  const { container, branch } = mount();
  const word = container.querySelector('strong')!;
  const range = document.createRange(); range.selectNodeContents(word);
  window.getSelection()!.addRange(range);
  fireEvent.pointerUp(word);
  expect(create).not.toHaveBeenCalled();
  fireEvent.contextMenu(word, { clientX: 40, clientY: 50 });
  await waitFor(() => expect(popup).toHaveBeenCalledWith({ x: 40, y: 50 }));
  expect(create.mock.calls[0]![0].selection).toBe(true);
  expect(branch).not.toHaveBeenCalled();
  act(() => create.mock.calls[0]![0].onBranch?.());
  expect(branch).toHaveBeenCalledWith({ start: 9, end: 13, text: 'term' });
  expect(screen.queryByRole('menu')).toBeNull();
});

it('ellipsis and keyboard context-menu open native menus; unmount invalidates their actions', async () => {
  const { unmount, branch } = mount();
  fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]![0].showCopy).toBe(false);
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByTestId('message'), { key: 'F10', shiftKey: true });
  await waitFor(() => expect(popup).toHaveBeenCalledTimes(2));
  expect(create.mock.calls[1]![0].showCopy).toBe(true);
  expect(close).toHaveBeenCalledOnce();
  unmount();
  expect(close).toHaveBeenCalledTimes(2);
  create.mock.calls[1]![0].onBranch?.();
  expect(branch).not.toHaveBeenCalled();
});

it('macOS Control-click opens a native menu instead of immediately branching', async () => {
  const { container, branch } = mount();
  const word = container.querySelector('strong')!;
  fireEvent.pointerDown(word, { button: 0, ctrlKey: true, clientX: 40, clientY: 50 });
  fireEvent.contextMenu(word, { ctrlKey: true, clientX: 40, clientY: 50 });
  fireEvent.pointerUp(word, { ctrlKey: true, clientX: 40, clientY: 50 });
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  expect(branch).not.toHaveBeenCalled();
});

it('does not intercept the native editing menu on text inputs', () => {
  const { container } = mount();
  const input = document.createElement('textarea');
  container.querySelector('article')!.append(input);
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  input.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(create).not.toHaveBeenCalled();
});

it('disposes a menu created after its message has already unmounted', async () => {
  let resolve!: (value: { popup: typeof popup; close: typeof close }) => void;
  create.mockReturnValue(new Promise((done) => { resolve = done; }));
  const { unmount } = mount();
  fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  unmount();
  await act(async () => { resolve({ popup, close }); });
  expect(close).toHaveBeenCalledOnce();
  expect(popup).not.toHaveBeenCalled();
});

it('opens a deletion-only native menu in a side chat without enabling branching', async () => {
  const remove = vi.fn();
  const { branch } = mount(vi.fn(), { remove, enabled: false });
  fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  const options = create.mock.calls[0]![0];
  expect(options.onBranch).toBeUndefined();
  act(() => options.onDelete?.());
  expect(remove).toHaveBeenCalledOnce();
  expect(branch).not.toHaveBeenCalled();
});

it('invalidates open delete actions when generation starts and enables a fresh menu after it stops', async () => {
  const remove = vi.fn();
  const { branch, rerender } = mount(vi.fn(), { remove });
  fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  const oldAction = create.mock.calls[0]![0].onDelete;
  rerender(<SessionProvider ready initialProfile={null}><Message branch={branch} remove={remove} busy /></SessionProvider>);
  expect(close).toHaveBeenCalledOnce();
  act(() => oldAction?.());
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
  await waitFor(() => expect(popup).toHaveBeenCalledTimes(2));
  expect(create.mock.calls[1]![0].deleteEnabled).toBe(false);
  act(() => create.mock.calls[1]![0].onDelete?.());
  expect(remove).not.toHaveBeenCalled();
  rerender(<SessionProvider ready initialProfile={null}><Message branch={branch} remove={remove} /></SessionProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Message actions' }));
  await waitFor(() => expect(popup).toHaveBeenCalledTimes(3));
  expect(create.mock.calls[2]![0].deleteEnabled).toBe(true);
  act(() => create.mock.calls[2]![0].onDelete?.());
  expect(remove).toHaveBeenCalledOnce();
});
