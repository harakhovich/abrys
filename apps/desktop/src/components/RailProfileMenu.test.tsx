import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RailProfileMenu } from './RailProfileMenu';
import { createProfileMenu } from '../platform/profileMenu';

const flags = vi.hoisted(() => ({ nativeProfileMenus: true }));
vi.mock('../platform/profileMenu', () => ({
  get nativeProfileMenus() { return flags.nativeProfileMenus; },
  createProfileMenu: vi.fn(),
}));
const create = vi.mocked(createProfileMenu);
const popup = vi.fn();
const close = vi.fn(async () => {});
beforeEach(() => {
  vi.resetAllMocks();
  flags.nativeProfileMenus = true;
  create.mockResolvedValue({ popup, close });
});
afterEach(cleanup);

function setup(name = 'Ada Lovelace') {
  const props = { name, label: (key: string) => key, onSettings: vi.fn() };
  return { ...render(<RailProfileMenu {...props} />), ...props, user: userEvent.setup() };
}

it('shows the initials avatar and opens the native menu from the button', async () => {
  const { user, onSettings } = setup();
  const trigger = screen.getByTestId('rail-profile');
  expect(trigger.tagName).toBe('BUTTON');
  expect(trigger.textContent).toBe('AL');
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
  await user.click(trigger);
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  act(() => create.mock.calls[0]![0].onSettings());
  expect(onSettings).toHaveBeenCalledOnce();
});

it('opens the native menu from the keyboard', async () => {
  setup();
  fireEvent.keyDown(screen.getByTestId('rail-profile'), { key: 'ArrowDown' });
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
});

it('invalidates old native callbacks and releases resources on unmount', async () => {
  const { user, unmount, onSettings } = setup();
  await user.click(screen.getByTestId('rail-profile'));
  await waitFor(() => expect(popup).toHaveBeenCalledOnce());
  unmount();
  expect(close).toHaveBeenCalledOnce();
  act(() => create.mock.calls[0]![0].onSettings());
  expect(onSettings).not.toHaveBeenCalled();
});

it('reports a failed system menu without substituting an HTML menu', async () => {
  create.mockRejectedValue(new Error('native menu unavailable'));
  const { user } = setup();
  await user.click(screen.getByTestId('rail-profile'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('error.generic'));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
});

it('uses a standard select with the settings action in the browser demo', async () => {
  flags.nativeProfileMenus = false;
  const { user, onSettings } = setup('Grace Hopper');
  const select = screen.getByTestId('rail-profile');
  expect(select.tagName).toBe('SELECT');
  expect(select.getAttribute('aria-label')).toBe('nav.profileMenu');
  expect(select.textContent).toContain('GH');
  await user.selectOptions(select, 'settings');
  expect(onSettings).toHaveBeenCalledOnce();
});