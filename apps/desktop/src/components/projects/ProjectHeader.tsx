import type { getProject } from '@abrys/core';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { useSession } from '../../session';
import { useNativeRenameMenu } from '../../hooks/useNativeRenameMenu';
import { nativeChatMenus } from '../../platform/chatMenu';
import { Button } from '../ui/button';
import { IconButton } from '../ui/IconButton';
import { Modal } from '../ui/Modal';
import { ProjectContextDialog } from './ProjectContextDialog';
import { ProjectDeleteDialog } from './ProjectDeleteDialog';
import { ProjectDialog } from './ProjectDialog';
import { MemoryView } from '../memory/MemoryView';

type Props = {
  current: NonNullable<Awaited<ReturnType<typeof getProject>>>;
  heading?: Ref<HTMLHeadingElement>;
};

export function ProjectHeader({ current, heading }: Props) {
  const { t } = useSession();
  const navigate = useNavigate();
  const projectId = current.id;
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const { openMenu, menuError } = useNativeRenameMenu(projectId);
  const menuId = useId();
  const options = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const initialItem = useRef<'first' | 'last'>('first');
  const [menuOpen, setMenuOpen] = useState(false);
  const context = { label: t('project.contextAction') + '…', run: () => setContextOpen(true), id: 'project-context-action' };
  const memory = { label: t('project.memoryAction') + '…', run: () => setMemoryOpen(true), id: 'project-memory-action' };

  function closeMenu() {
    setMenuOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!menuOpen) return;
    const items = menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    if (items) items[initialItem.current === 'last' ? items.length - 1 : 0]?.focus();
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !options.current?.contains(event.target)) {
        event.preventDefault();
        closeMenu();
      }
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menuOpen]);

  function activate(action: () => void) {
    closeMenu();
    action();
  }

  return (
    <>
      <header className="project-heading">
        <div className="project-identity">
          <h1 ref={heading} tabIndex={-1} title={current.title}>{current.title}</h1>
        </div>
        <div className="project-options" ref={options}>
          <IconButton
            ref={trigger}
            icon="more"
            size="icon"
            label={t('project.options')}
            aria-haspopup="menu"
            aria-expanded={nativeChatMenus ? undefined : menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            data-testid="project-actions"
            onKeyDown={(event) => {
              if (nativeChatMenus || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
              event.preventDefault();
              initialItem.current = event.key === 'ArrowUp' ? 'last' : 'first';
              setMenuOpen(true);
            }}
            onClick={(event) => {
              if (nativeChatMenus) {
                event.currentTarget.focus();
                void openMenu(event.currentTarget, {
                  leadingActions: [context, memory],
                  renameLabel: t('project.rename'),
                  deleteLabel: t('project.delete'),
                  onRename: () => setEditing(true),
                  onDelete: () => setDeleting(true),
                });
              } else if (menuOpen) closeMenu();
              else {
                initialItem.current = 'first';
                setMenuOpen(true);
              }
            }}
          />
          {menuOpen && <div ref={menu} id={menuId} role="menu" aria-label={t('project.options')}
            className="project-overflow-menu"
            onKeyDown={(event) => {
              if (event.key === 'Escape' || event.key === 'Tab') {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                }
                closeMenu();
                return;
              }
              const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
              const index = items.findIndex((item) => item === event.target);
              const next = event.key === 'ArrowDown' ? (index + 1) % items.length
                : event.key === 'ArrowUp' ? (index + items.length - 1) % items.length
                  : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;
              if (next === null) return;
              event.preventDefault();
              items[next]?.focus();
            }}>
            {[context, memory].map((item) => <Button key={item.id} variant="ghost" role="menuitem" tabIndex={-1}
              data-testid={item.id} onClick={() => activate(item.run)}>{item.label}</Button>)}
            <div role="separator" />
            <Button variant="ghost" role="menuitem" tabIndex={-1} onClick={() => activate(() => setEditing(true))}>
              {t('project.rename')}
            </Button>
            <Button className="project-overflow-delete" variant="ghost" role="menuitem" tabIndex={-1} onClick={() => activate(() => setDeleting(true))}>
              {t('project.delete')}
            </Button>
          </div>}
        </div>
      </header>
      {menuError ? <p className="note" role="alert">{t('error.generic')}</p> : null}
      {contextOpen ? <ProjectContextDialog key={projectId} projectId={projectId} onClose={() => setContextOpen(false)} /> : null}
      {memoryOpen ? (
        <Modal title={current.title} onClose={() => setMemoryOpen(false)}>
          <div data-testid="project-memory-panel">
            <MemoryView key={projectId} projectId={projectId} />
          </div>
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => setMemoryOpen(false)}>{t('a11y.close')}</Button>
          </div>
        </Modal>
      ) : null}
      {editing ? <ProjectDialog project={current} onClose={() => setEditing(false)} onSaved={() => undefined} /> : null}
      {deleting ? (
        <ProjectDeleteDialog projectId={projectId} onClose={() => setDeleting(false)}
          onDeleted={() => void navigate({ to: '/' })} />
      ) : null}
    </>
  );
}
