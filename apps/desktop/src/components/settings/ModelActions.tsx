import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';

export function ModelActions({ name, onDelete, onTest, onDefault, isDefault = false, disabled = false }: { name: string; onDelete?: (() => void) | undefined; onTest?: (() => void) | undefined; onDefault?: (() => void) | undefined; isDefault?: boolean; disabled?: boolean }) {
  const { t } = useSession();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const [popup, setPopup] = useState<{ host: HTMLDialogElement; top: number; left: number } | null>(null);
  function open() {
    const button = trigger.current;
    const host = button?.closest('dialog');
    if (!button || !host) return;
    const rect = button.getBoundingClientRect();
    const bounds = host.getBoundingClientRect();
    const below = rect.bottom - bounds.top + 4;
    const items = (onTest ? 1 : 0) + (onDefault && !isDefault ? 1 : 0) + (onDelete ? 1 : 0);
    const height = items * 40 + 16;
    setPopup({ host, top: below + height < bounds.height - 12 ? below : Math.max(12, rect.top - bounds.top - height - 4), left: Math.max(12, rect.right - bounds.left - 224) });
  }
  useEffect(() => {
    if (!popup) return;
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) setPopup(null);
    };
    const dismiss = () => setPopup(null);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [popup]);
  return <>
    <button ref={trigger} type="button" className="settings-icon-button" data-testid="model-actions" aria-label={`${t('settings.modelActions')}: ${name}`}
      disabled={disabled} aria-haspopup="menu" aria-expanded={Boolean(popup)} aria-controls={popup ? id : undefined}
      onClick={() => popup ? setPopup(null) : open()} onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); open(); }
      }}><svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="4" cy="10" r="1.4" /><circle cx="10" cy="10" r="1.4" /><circle cx="16" cy="10" r="1.4" /></svg></button>
    {popup ? createPortal(<div ref={menu} id={id} role="menu" aria-label={t('settings.modelActions')} className="settings-model-menu" style={{ top: popup.top, left: popup.left }}
      onKeyDown={(event) => {
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
          setPopup(null); trigger.current?.focus();
        }
      }}>{onTest ? <button type="button" role="menuitem" data-testid="test-saved-model" onClick={() => { setPopup(null); onTest(); }}><AppIcon name="refresh" size={17} />{t('settings.test')}</button> : null}
      {onDefault && !isDefault ? <button type="button" role="menuitem" data-testid="set-default-model" onClick={() => { setPopup(null); onDefault(); }}><AppIcon name="check" size={17} />{t('settings.useAsDefault')}</button> : null}
      {onDelete ? <button type="button" className="danger" role="menuitem" data-testid="delete-model" onClick={() => { setPopup(null); onDelete(); }}><AppIcon name="trash" size={17} />{t('settings.deleteModel')}</button> : null}</div>, popup.host) : null}
  </>;
}
