import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { isMessageControl, messageSelection, type MessageFragment } from '../lib/messageSelection';
import { createMessageMenu, macMessageGestures, nativeMessageMenus, type MenuPoint } from '../platform/messageMenu';
import { useSession } from '../session';

export function useMessageBranching(source: string, enabled: boolean, onBranch: (fragment?: MessageFragment) => void,
  deletion?: { onDelete: () => void; disabled: boolean }) {
  const { t } = useSession();
  const root = useRef<HTMLElement>(null);
  const down = useRef<{ x: number; y: number; fragment: MessageFragment | null } | null>(null);
  const captured = useRef<MessageFragment | null>(null);
  const menu = useRef<Awaited<ReturnType<typeof createMessageMenu>> | null>(null);
  const generation = useRef(0);
  const [error, setError] = useState(false);
  const menuEnabled = enabled || Boolean(deletion);

  useEffect(() => () => {
    generation.current++;
    void menu.current?.close();
    menu.current = null;
  }, [enabled, deletion?.disabled]);

  function selection() {
    const reading = root.current?.querySelector<HTMLElement>('.reading');
    return reading ? messageSelection(reading, source) : null;
  }

  async function open(point: MenuPoint, fragment: MessageFragment | null, contextMenu = false) {
    if (!menuEnabled || !nativeMessageMenus) return;
    const request = ++generation.current;
    setError(false);
    const previous = menu.current;
    menu.current = null;
    await previous?.close();
    try {
      const created = await createMessageMenu({
        branchLabel: t('message.branch'), copyLabel: t('message.copy'), selection: fragment !== null, showCopy: contextMenu,
        onBranch: enabled ? () => { if (generation.current === request) onBranch(fragment ?? undefined); } : undefined,
        deleteLabel: t('message.delete'), deleteEnabled: !deletion?.disabled,
        onDelete: deletion ? () => { if (generation.current === request && !deletion.disabled) deletion.onDelete(); } : undefined,
        onCopy: () => {
          if (generation.current === request) void navigator.clipboard.writeText(source).catch(() => {
            if (generation.current === request) setError(true);
          });
        },
      });
      if (generation.current !== request) { await created.close(); return; }
      menu.current = created;
      await created.popup(point);
    } catch {
      if (generation.current === request) {
        await menu.current?.close();
        menu.current = null;
        setError(true);
      }
    }
  }

  return {
    menuProps: {
      native: nativeMessageMenus, error,
      capture: () => { captured.current = selection(); },
      open: (point: MenuPoint) => { void open(point, captured.current); },
      branch: enabled ? () => onBranch(captured.current ?? undefined) : undefined,
      remove: deletion ? () => { if (!deletion.disabled) deletion.onDelete(); } : undefined,
      deleteDisabled: deletion?.disabled,
    },
    messageProps: {
      ref: root,
      tabIndex: 0,
      onPointerDown(event: PointerEvent<HTMLElement>) {
        down.current = null;
        if (!enabled || event.button !== 0 || isMessageControl(event.target)) return;
        down.current = { x: event.clientX, y: event.clientY, fragment: selection() };
        // Control-click on macOS keeps its native context-menu meaning.
        if (event.metaKey || (event.ctrlKey && !macMessageGestures)) event.preventDefault();
      },
      onPointerUp(event: PointerEvent<HTMLElement>) {
        const started = down.current;
        down.current = null;
        if (!enabled || isMessageControl(event.target)) return;
        if ((event.metaKey || (event.ctrlKey && !macMessageGestures)) && started && Math.hypot(event.clientX - started.x, event.clientY - started.y) < 4) onBranch(started.fragment ?? undefined);
      },
      onContextMenu(event: MouseEvent<HTMLElement>) {
        if (!menuEnabled || !nativeMessageMenus || isMessageControl(event.target)) return;
        event.preventDefault();
        const fragment = event.ctrlKey && down.current ? down.current.fragment : selection();
        down.current = null;
        const rect = root.current?.getBoundingClientRect();
        void open(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: rect?.left ?? 0, y: rect?.top ?? 0 }, fragment, true);
      },
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (!nativeMessageMenus || !menuEnabled || isMessageControl(event.target)) return;
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          const rect = root.current?.getBoundingClientRect();
          void open({ x: rect?.left ?? 0, y: rect?.top ?? 0 }, selection(), true);
        }
      },
    },
  };
}
