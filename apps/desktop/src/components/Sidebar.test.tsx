import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SidebarList } from './Sidebar';

afterEach(cleanup);

function setup() {
  const onOpen = vi.fn();
  const onRename = vi.fn();
  const onDelete = vi.fn();
  render(<SidebarList
    chats={['c1', 'c2'].map((id) => ({ id, title: id, pinned: false, lastActivityAt: new Date().toISOString() }))}
    onOpen={onOpen} onRename={onRename} onDelete={onDelete} label={(key) => key}
  />);
  return { user: userEvent.setup(), onOpen, onRename, onDelete };
}

describe('SidebarList', () => {
  it('toggles a project from its whole row and opens its page with the separate nested action', async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn();
    const onOpen = vi.fn();
    render(<SidebarList projects={[{ id: 'p1', title: 'Algebra' }]}
      chats={[{ id: 'c1', title: 'Groups', projectId: 'p1', pinned: false, lastActivityAt: new Date().toISOString(), unreadCount: 2 }]}
      onOpen={onOpen} onOpenProject={onOpenProject} onRename={vi.fn()} label={(key) => key} />);
    const toggle = screen.getByTestId('project-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('project-unread').getAttribute('aria-label')).toBe('unread.messages');
    await user.click(screen.getByText('Algebra'));
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('chat-link').textContent).toBe('Groups');
    expect(onOpenProject).not.toHaveBeenCalled();
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('chat-link')).toBeNull();
    toggle.focus();
    await user.keyboard(' ');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByTestId('project-link'));
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('p1');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByTestId('chat-link'));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('c1');
  });

  it('renders no create action or Projects section when the project list is empty', () => {
    render(<SidebarList chats={[]} projects={[]} onCreateProject={vi.fn()} label={(key) => key}
      onOpen={vi.fn()} onRename={vi.fn()} />);
    expect(screen.queryByTestId('new-project')).toBeNull();
    expect(screen.queryByText('nav.projects')).toBeNull();
    expect(screen.queryAllByRole('button', { name: 'project.create' })).toHaveLength(0);
  });

  it('shows one icon create action with an accessible name when the project list is populated', () => {
    render(<SidebarList chats={[]} projects={[{ id: 'p1', title: 'Algebra' }]} onCreateProject={vi.fn()}
      label={(key) => key} onOpen={vi.fn()} onRename={vi.fn()} />);
    const create = screen.getByTestId('new-project');
    expect(create.getAttribute('aria-label')).toBe('project.create');
    expect(create.textContent).toBe('');
    expect(screen.getAllByRole('button', { name: 'project.create' })).toHaveLength(1);
    expect(screen.queryByText('project.create')).toBeNull();
  });

  it('renames and deletes a project through its row actions without toggling it', async () => {
    const user = userEvent.setup();
    const onRenameProject = vi.fn();
    const onDeleteProject = vi.fn();
    render(<SidebarList projects={[{ id: 'p1', title: 'Algebra' }]} chats={[]}
      onOpen={vi.fn()} onRename={vi.fn()} onRenameProject={onRenameProject} onDeleteProject={onDeleteProject}
      label={(key) => key} />);
    const toggle = screen.getByTestId('project-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.selectOptions(screen.getByTestId('project-row-actions'), 'rename');
    expect(onRenameProject).toHaveBeenCalledExactlyOnceWith('p1');
    expect(onDeleteProject).not.toHaveBeenCalled();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.selectOptions(screen.getByTestId('project-row-actions'), 'delete');
    expect(onDeleteProject).toHaveBeenCalledExactlyOnceWith('p1');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('renames through the actions menu without opening the conversation', async () => {
    const { user, onOpen, onRename } = setup();
    await user.selectOptions(screen.getAllByTestId('chat-actions')[0]!, 'rename');
    const input = screen.getByTestId('rename-chat-input');
    expect(document.activeElement).toBe(input);
    await user.clear(input);
    await user.type(input, '  Renamed  ');
    await user.keyboard('{Enter}');
    expect(onRename).toHaveBeenCalledExactlyOnceWith('c1', 'Renamed');
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('cancels rename on Escape and returns focus to the native select', async () => {
    const { user, onRename } = setup();
    const actions = screen.getAllByTestId('chat-actions')[0]!;
    await user.selectOptions(actions, 'rename');
    await user.type(screen.getByTestId('rename-chat-input'), ' changed');
    await user.keyboard('{Escape}');
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByTestId('rename-chat-input')).toBeNull();
    expect(document.activeElement).toBe(actions);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('deletes only the chat selected through its standard control', async () => {
    const { user, onOpen, onDelete } = setup();
    const actions = screen.getAllByTestId('chat-actions');
    await user.selectOptions(actions[1]!, 'delete');
    expect(onDelete).toHaveBeenCalledExactlyOnceWith('c2');
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
