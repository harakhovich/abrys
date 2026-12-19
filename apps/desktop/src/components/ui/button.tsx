import type { ButtonHTMLAttributes, Ref } from 'react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'secondary' | 'danger' | 'ghost';
  size?: 'default' | 'icon' | 'action' | 'composer';
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ variant = 'default', size = 'default', className = '', type = 'button', ...props }: ButtonProps) {
  const tone = variant === 'ghost' ? 'button-ghost' : ['btn', variant === 'default' ? '' : variant].filter(Boolean).join(' ');
  return <button type={type} className={['ui-button', tone, size === 'default' ? '' : `button-${size}`, className].filter(Boolean).join(' ')} {...props} />;
}
