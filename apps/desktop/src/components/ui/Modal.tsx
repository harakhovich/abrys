import { useLayoutEffect, useId, useRef, type ReactNode } from 'react';

export function Modal({ title, onClose, busy = false, children }: { title: string; onClose: () => void; busy?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="app-dialog" aria-labelledby={titleId} onCancel={(event) => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault(); if (!busy) onClose();
  }} onClick={(event) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!busy && event.target === event.currentTarget && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) onClose();
  }}><h2 id={titleId}>{title}</h2>{children}</dialog>;
}
