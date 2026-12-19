import { useEffect, useRef, useState } from 'react';
import { createSettingMenu, nativeSettingMenus } from '../../platform/settingMenu';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';

export interface PickerOption<T extends string> {
  value: T;
  label: string;
}

export function SettingPicker<T extends string>({ label, value, options, onChange, testId, disabled = false }: {
  label: string;
  value: T;
  options: readonly PickerOption<T>[];
  onChange: (value: T) => void;
  testId: string;
  disabled?: boolean;
}) {
  const { t } = useSession();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<Awaited<ReturnType<typeof createSettingMenu>> | null>(null);
  const generation = useRef(0);
  const [failed, setFailed] = useState(false);
  const selected = options.find((option) => option.value === value);

  useEffect(() => () => {
    generation.current++;
    void menu.current?.close();
    menu.current = null;
  }, []);

  async function show() {
    const bounds = trigger.current?.getBoundingClientRect();
    if (!bounds) return;
    const request = ++generation.current;
    setFailed(false);
    const previous = menu.current;
    menu.current = null;
    await previous?.close();
    try {
      const created = await createSettingMenu({
        current: value,
        entries: options,
        onSelect: (next) => { if (request === generation.current) onChange(next); },
      });
      if (request !== generation.current) {
        await created.close();
        return;
      }
      menu.current = created;
      await created.popup({ x: bounds.left, y: bounds.bottom });
    } catch {
      if (request === generation.current) setFailed(true);
    }
  }

  return <>
    {nativeSettingMenus ? (
      <button ref={trigger} type="button" className="settings-picker" data-testid={testId}
        aria-haspopup="menu" aria-label={label} disabled={disabled} onClick={() => void show()}>
        <span>{selected?.label}</span>
        <AppIcon name="chevron" size={14} />
      </button>
    ) : (
      <select className="settings-picker" data-testid={testId} aria-label={label} value={value} disabled={disabled}
        onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    )}
    {failed ? <span role="alert" className="note">{t('error.generic')}</span> : null}
  </>;
}
