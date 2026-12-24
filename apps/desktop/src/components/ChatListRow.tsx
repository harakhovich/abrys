import { useEffect, useRef, useState } from 'react';
import { AppIcon } from './AppIcon';
import { UnreadDot } from './UnreadDot';
import type { ChatListItem } from '../lib/groupChats';
import { createChatMenu, nativeChatMenus } from '../platform/chatMenu';

type Label = (key: string, vars?: Record<string, string | number>) => string;

export function ChatListRow({ chat, active, onOpen, onRename, onDelete, onMove, label }: {
  chat: ChatListItem;
  active: boolean;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete?: ((id: string) => void) | undefined;
  onMove?: ((id: string) => void) | undefined;
  label: Label;
}) {
  const trigger = useRef<HTMLButtonElement | HTMLSelectElement>(null);
  const menu = useRef<Awaited<ReturnType<typeof createChatMenu>> | null>(null);
  const generation = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const editing = useRef(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(chat.title);
  const [menuError, setMenuError] = useState(false);
  const title = chat.title || label('nav.newChat');

  function rename() {
    setDraft(chat.title);
    editing.current = true;
    setRenaming(true);
  }

  async function openMenu() {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const request = ++generation.current;
    setMenuError(false);
    const previous = menu.current;
    menu.current = null;
    await previous?.close();
    const choose = (action: () => void) => () => {
      if (request !== generation.current) return;
      generation.current++;
      action();
    };
    try {
      const created = await createChatMenu({
        renameLabel: label('nav.rename'), moveLabel: label('nav.moveChat'), deleteLabel: label('nav.delete'),
        onRename: choose(rename),
        onMove: onMove ? choose(() => onMove(chat.id)) : undefined,
        onDelete: onDelete ? choose(() => { trigger.current?.focus(); onDelete(chat.id); }) : undefined,
      });
      if (request !== generation.current) { await created.close(); return; }
      menu.current = created;
      await created.popup({ x: rect.left, y: rect.bottom });
    } catch {
      if (request === generation.current) {
        await menu.current?.close();
        menu.current = null;
        setMenuError(true);
      }
    }
  }

  useEffect(() => () => {
    generation.current++;
    void menu.current?.close();
    menu.current = null;
  }, [chat.id, chat.title]);

  useEffect(() => {
    if (renaming) {
      input.current?.focus();
      input.current?.select();
    }
  }, [renaming]);

  function finishRename() {
    if (!editing.current) return;
    editing.current = false;
    setRenaming(false);
    const next = draft.trim();
    if (next && next !== chat.title) onRename(chat.id, next);
  }

  return (
    <><div className={`chat-row${active ? ' active' : ''}`} data-testid="chat-row">
      {renaming ? (
        <form className="chat-rename" onSubmit={(event) => {
          event.preventDefault();
          finishRename();
          trigger.current?.focus();
        }}>
          <input ref={input} aria-label={label('nav.chatTitle')} data-testid="rename-chat-input" value={draft}
            onChange={(event) => setDraft(event.target.value)} onBlur={finishRename}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                editing.current = false;
                setRenaming(false);
                trigger.current?.focus();
              }
            }} />
        </form>
      ) : (
        <button type="button" className="chat-link" aria-current={active ? 'page' : undefined} title={title}
          data-testid="chat-link" data-chat-id={chat.id} onClick={() => onOpen(chat.id)}>
          {chat.projectId && <AppIcon name="thread" size={16} />}
          <span className="chat-title">{title}</span>
          <UnreadDot count={chat.unreadCount} label={label('unread.messages', { count: chat.unreadCount ?? 0 })} testId="chat-unread" />
        </button>
      )}
      {nativeChatMenus ? <button ref={(node) => { trigger.current = node; }} type="button" className="icon-btn chat-actions" data-testid="chat-actions"
        aria-label={label('nav.chatActions')} aria-haspopup="menu"
        onClick={() => void openMenu()}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); void openMenu(); }
        }}>
        <AppIcon name="more" size={16} />
      </button> : <select ref={(node) => { trigger.current = node; }} className="chat-actions chat-actions-select" data-testid="chat-actions"
        aria-label={label('nav.chatActions')} title={label('nav.chatActions')} defaultValue=""
        onChange={(event) => {
          const action = event.currentTarget.value;
          event.currentTarget.value = '';
          if (action === 'rename') rename();
          if (action === 'move') onMove?.(chat.id);
          if (action === 'delete') onDelete?.(chat.id);
        }}>
        <option value="" disabled>⋯</option>
        <option value="rename">{label('nav.rename')}</option>
        {onMove ? <option value="move">{label('nav.moveChat')}</option> : null}
        {onDelete ? <option value="delete">{label('nav.delete')}</option> : null}
      </select>}
    </div>
      {menuError ? <p className="note" role="alert">{label('error.generic')}</p> : null}
    </>
  );
}
