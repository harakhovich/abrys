import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '../session';
import { IconButton } from './ui/IconButton';

type Action = { id: string; label: string; disabled?: boolean; run: () => void };

export function ActionMenu({ title, actions, disabled, testId = 'actions-menu', labelKey = 'reader.documentActions' }: {
  title: string;
  actions: Action[];
  disabled: boolean;
  testId?: string;
  labelKey?: string;
}) {
  const { t } = useSession();
  const label = t(labelKey) + ' · ' + title;
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<import('@tauri-apps/api/menu').Menu | null>(null);
  const generation = useRef(0);
  const [failed, setFailed] = useState(false);
  useEffect(
    () => () => {
      generation.current++;
      void menu.current?.close();
    },
    [],
  );
  async function show() {
    const bounds = trigger.current?.getBoundingClientRect();
    if (!bounds) return;
    const request = ++generation.current;
    setFailed(false);
    try {
      await menu.current?.close();
      menu.current = null;
      const [{ Menu }, { LogicalPosition }] = await Promise.all([
        import('@tauri-apps/api/menu'),
        import('@tauri-apps/api/dpi'),
      ]);
      const created = await Menu.new({
        items: actions.flatMap((item) => {
          const entry = { text: item.label, enabled: !item.disabled, action: item.run };
          return item.id === 'delete' ? [{ item: 'Separator' as const }, entry] : [entry];
        }),
      });
      if (request !== generation.current) {
        await created.close();
        return;
      }
      menu.current = created;
      await created.popup(new LogicalPosition(bounds.left, bounds.bottom));
    } catch {
      if (request === generation.current) setFailed(true);
    }
  }
  return isTauri() ? (
    <>
      <IconButton
        ref={trigger}
        icon="more"
        label={label}
        aria-haspopup="menu"
        disabled={disabled}
        data-testid={testId}
        onClick={() => void show()}
      />
      {failed && <span role="alert">{t('error.generic')}</span>}
    </>
  ) : (
    <select
      className="message-actions-native"
      aria-label={label}
      title={label}
      data-testid={testId}
      disabled={disabled}
      value=""
      onChange={(event) => actions.find((item) => item.id === event.target.value)?.run()}
    >
      <option value="" disabled>
        ⋯
      </option>
      {actions.map((item) => (
        <option key={item.id} value={item.id} disabled={item.disabled}>
          {item.label}
        </option>
      ))}
    </select>
  );
}
