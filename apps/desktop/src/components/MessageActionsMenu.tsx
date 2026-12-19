import { useRef } from 'react';
import { useSession } from '../session';
import type { MenuPoint } from '../platform/messageMenu';
import { IconButton } from './ui/IconButton';

export function MessageActionsMenu({ native, open, capture, branch, remove, deleteDisabled, error }: {
  native: boolean;
  open: (point: MenuPoint) => void;
  capture: () => void;
  branch?: () => void;
  remove?: () => void;
  deleteDisabled?: boolean;
  error: boolean;
}) {
  const { t } = useSession();
  const trigger = useRef<HTMLButtonElement>(null);
  function show() {
    const rect = trigger.current?.getBoundingClientRect();
    if (rect) open({ x: rect.left, y: rect.bottom });
  }
  return <>
    {native ? <IconButton ref={trigger} icon="more" label={t('message.actions')} data-testid="message-actions" aria-haspopup="menu"
      onPointerDown={capture} onFocus={capture} onClick={show}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); capture(); show(); }
      }} /> : <select className="message-actions-native" data-testid="message-actions" aria-label={t('message.actions')} title={t('message.actions')}
      defaultValue="" onPointerDown={capture} onFocus={capture}
      onChange={(event) => {
        if (event.target.value === 'branch') branch?.();
        if (event.target.value === 'delete' && !deleteDisabled) remove?.();
        event.target.value = '';
      }}>
      <option value="" disabled>⋯</option>
      {branch ? <option value="branch">{t('message.branch')}</option> : null}
      {remove ? <option value="delete" disabled={deleteDisabled}>{t('message.delete')}</option> : null}
    </select>}
    {error ? <span role="alert">{t('error.generic')}</span> : null}
  </>;
}
