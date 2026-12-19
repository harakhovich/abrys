import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useSession } from '../../session';
import { IconButton } from '../ui/IconButton';
import { ModelPicker, type ModelPickerProps } from './ModelPicker';

export interface ChatComposerProps {
  text: string;
  onTextChange: (text: string) => void;
  onSubmit: () => void | Promise<void>;
  onStop: () => void;
  sending: boolean;
  busy: boolean;
  disabled?: boolean;
  scope?: 'main' | 'thread';
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Overrides the submit button test id for pages that reuse the composer. */
  submitTestId?: string;
  /** Page-specific placeholder; defaults to the shared chat placeholder. */
  placeholder?: string;
  model: Omit<ModelPickerProps, 'disabled'>;
  children?: ReactNode;
  error?: ReactNode;
}
export function ChatComposer({ text, onTextChange, onSubmit, onStop, sending, busy, disabled, scope = 'main', inputRef, submitTestId, placeholder, model, children, error }: ChatComposerProps) {
  const { t } = useSession();
  const label = placeholder ?? t('composer.placeholder');
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  const input = inputRef ?? fallbackRef;
  useEffect(() => {
    if (input.current) resizeInput(input.current);
  }, [text, input]);
  useEffect(() => {
    const textarea = input.current;
    if (!textarea) return;
    let width = textarea.clientWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === width) return;
      width = textarea.clientWidth;
      resizeInput(textarea);
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [input]);
  const prefix = scope === 'thread' ? 'thread-' : '';
  return <div className="composer-wrap">
    {children}
    <form className="composer" onSubmit={(event) => { event.preventDefault(); if (!busy && !disabled) void onSubmit(); }}>
      <textarea ref={input} rows={1} aria-label={label} data-testid={`${prefix}composer`}
        value={text} placeholder={label} onChange={(event) => onTextChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!busy && !disabled) void onSubmit(); }
        }} />
      <ModelPicker {...model} disabled={busy} />
      {sending ? <IconButton variant="default" size="composer" icon="stop" iconSize={20} label={t('composer.stop')}
        data-testid={`${prefix}stop`} onClick={onStop} /> : <IconButton type="submit" variant="default" size="composer" icon="send" iconSize={20}
        label={t('composer.send')} data-testid={submitTestId ?? `${prefix}send`} disabled={busy || disabled} />}

    </form>
    {error}
  </div>;
}

function resizeInput(input: HTMLTextAreaElement) {
  const styles = getComputedStyle(input);
  const min = Number.parseFloat(styles.getPropertyValue('--composer-input-min-height')) || 36;
  const max = Number.parseFloat(styles.getPropertyValue('--composer-input-max-height')) || 180;
  input.style.height = 'auto';
  input.style.height = `${input.value ? Math.min(max, Math.max(min, input.scrollHeight)) : min}px`;
  if (!input.value) {
    input.scrollTop = 0;
    input.scrollLeft = 0;
  }
}
