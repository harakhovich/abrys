import { useEffect, useRef, useState } from 'react';
import { createChatMenu } from '../platform/chatMenu';

export function useNativeRenameMenu(menuKey: string) {
  const [menuError, setMenuError] = useState(false);
  const menu = useRef<Awaited<ReturnType<typeof createChatMenu>> | null>(null);
  const generation = useRef(0);

  useEffect(() => () => {
    generation.current++;
    void menu.current?.close();
    menu.current = null;
  }, [menuKey]);

  async function openMenu(trigger: HTMLButtonElement, options: Parameters<typeof createChatMenu>[0]) {
    const { left, bottom } = trigger.getBoundingClientRect();
    const request = ++generation.current;
    setMenuError(false);
    const previous = menu.current;
    menu.current = null;
    await previous?.close();
    const active = (action: () => void) => () => {
      if (request === generation.current) action();
    };
    try {
      const created = await createChatMenu({
        ...options,
        onRename: active(options.onRename),
        ...(options.leadingActions ? { leadingActions: options.leadingActions.map((action) => ({
          ...action, run: active(action.run),
        })) } : {}),
        ...(options.onDelete ? { onDelete: active(options.onDelete) } : {}),
      });
      if (request !== generation.current) {
        await created.close();
        return;
      }
      menu.current = created;
      await created.popup({ x: left, y: bottom });
    } catch {
      if (request === generation.current) {
        await menu.current?.close();
        menu.current = null;
        setMenuError(true);
      }
    }
  }

  return { openMenu, menuError };
}
