import { AppIcon } from '../AppIcon';
import type { IconName } from '../../platform/icons';
import { Button, type ButtonProps } from './button';

export function IconButton({ icon, label, iconSize = 18, variant = 'ghost', size = 'action', title, ...props }: Omit<ButtonProps, 'children' | 'aria-label'> & {
  icon: IconName;
  label: string;
  iconSize?: number;
}) {
  return <Button {...props} variant={variant} size={size} aria-label={label} title={title ?? label}><AppIcon name={icon} size={iconSize} /></Button>;
}
