import { useEffect, useId, useRef, useState } from 'react';
import { AppIcon } from './AppIcon';
import { profileInitials } from '../lib/profileInitials';

export function ProfileMenu({ name, onSettings, label }: {
  name: string;
  onSettings: () => void;
  label: (key: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const initials = profileInitials(name);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  return <div className="sidebar-profile" ref={root}>
    <button ref={trigger} type="button" className="profile-trigger" data-testid="profile-menu-trigger"
      aria-label={label('nav.profileMenu')} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)} onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); }
      }}>
      <span className="profile-avatar" aria-hidden="true">{initials}</span>
      <span className="profile-details"><span className="profile-name">{name}</span><span className="profile-caption">{label('nav.localProfile')}</span></span>
      <AppIcon name="chevron" size={16} />
    </button>
    {open ? <div ref={menu} id={id} role="menu" aria-label={label('nav.profileMenu')} className="profile-menu"
      onKeyDown={(event) => {
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
        } else if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <button type="button" role="menuitem" tabIndex={-1} data-testid="open-settings" onClick={() => { setOpen(false); trigger.current?.focus(); onSettings(); }}>
        <AppIcon name="settings" size={18} />{label('nav.settings')}
      </button>
    </div> : null}
  </div>;
}
