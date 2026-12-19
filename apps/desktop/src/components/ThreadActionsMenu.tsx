import { useEffect, useRef } from 'react';
import { useSession } from '../session';
import { createThreadMenu, nativeThreadMenus } from '../platform/threadMenu';
import { IconButton } from './ui/IconButton';

export function ThreadActionsMenu({
  testId,
  onDelete,
  disabled = false,
  error = false,
}: {
  testId: string;
  onDelete: () => void;
  disabled?: boolean;
  error?: boolean;
}) {
  const { t } = useSession();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<Awaited<ReturnType<typeof createThreadMenu>> | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
      void menu.current?.close();
      menu.current = null;
    },
    [],
  );
  function confirmDelete() {
    if (!disabled && window.confirm(t('thread.deleteConfirm'))) onDelete();
  }
  async function show() {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const id = ++generation.current;
    await menu.current?.close();
    const created = await createThreadMenu({ deleteLabel: t('nav.delete'), onDelete: confirmDelete });
    if (generation.current !== id) {
      await created.close();
      return;
    }
    menu.current = created;
    await created.popup({ x: rect.left, y: rect.bottom });
  }
  return (
    <>
      {nativeThreadMenus ? (
        <IconButton
          ref={trigger}
          icon="more"
          label={t('thread.actions')}
          title={t('thread.actions')}
          data-testid={testId}
          aria-haspopup="menu"
          disabled={disabled}
          onClick={() => void show()}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              void show();
            }
          }}
        />
      ) : (
        <select
          className="message-actions-native"
          data-testid={testId}
          aria-label={t('thread.actions')}
          title={t('thread.actions')}
          disabled={disabled}
          defaultValue=""
          onChange={(event) => {
            if (event.target.value === 'delete') confirmDelete();
            event.target.value = '';
          }}
        >
          <option value="" disabled>
            ⋯
          </option>
          <option value="delete">{t('nav.delete')}</option>
        </select>
      )}
      {error ? <span role="alert">{t('error.generic')}</span> : null}
    </>
  );
}
