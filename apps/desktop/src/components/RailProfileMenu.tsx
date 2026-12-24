import { useEffect, useRef, useState } from 'react';
import { profileInitials } from '../lib/profileInitials';
import { createProfileMenu, nativeProfileMenus } from '../platform/profileMenu';

/**
 * Profile control for the collapsed sidebar rail. Desktop opens the native Tauri
 * menu; the browser demo uses a standard select, as recorded in docs/DEVIATIONS.md.
 */
export function RailProfileMenu({ name, label, onSettings }: {
  name: string;
  label: (key: string) => string;
  onSettings: () => void;
}) {
  const trigger = useRef<HTMLButtonElement | HTMLSelectElement>(null);
  const menu = useRef<Awaited<ReturnType<typeof createProfileMenu>> | null>(null);
  const generation = useRef(0);
  const [menuError, setMenuError] = useState(false);
  const initials = profileInitials(name);

  async function openMenu() {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const request = ++generation.current;
    setMenuError(false);
    const previous = menu.current;
    menu.current = null;
    await previous?.close();
    try {
      const created = await createProfileMenu({
        settingsLabel: label('nav.settings'),
        onSettings: () => {
          if (request !== generation.current) return;
          generation.current++;
          trigger.current?.focus();
          onSettings();
        },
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
  }, []);

  if (nativeProfileMenus) return <>
    <button ref={(node) => { trigger.current = node; }} type="button" className="rail-profile" data-testid="rail-profile"
      aria-label={label('nav.profileMenu')} aria-haspopup="menu"
      onClick={() => void openMenu()}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); void openMenu(); }
      }}>
      <span className="profile-avatar" aria-hidden="true">{initials}</span>
    </button>
    {menuError ? <p className="note rail-profile-error" role="alert">{label('error.generic')}</p> : null}
  </>;
  return <select ref={(node) => { trigger.current = node; }} className="rail-profile-select" data-testid="rail-profile"
    aria-label={label('nav.profileMenu')} title={label('nav.profileMenu')} defaultValue=""
    onChange={(event) => {
      const action = event.currentTarget.value;
      event.currentTarget.value = '';
      if (action === 'settings') {
        event.currentTarget.focus();
        onSettings();
      }
    }}>
    <option value="" disabled>{initials || '…'}</option>
    <option value="settings">{label('nav.settings')}</option>
  </select>;
}
