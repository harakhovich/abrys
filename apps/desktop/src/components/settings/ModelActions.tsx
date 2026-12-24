import { useSession } from '../../session';
import { ActionMenu } from '../ActionMenu';

export function ModelActions({ name, onDelete, onTest, onDefault, isDefault = false, disabled = false }: { name: string; onDelete?: (() => void) | undefined; onTest?: (() => void) | undefined; onDefault?: (() => void) | undefined; isDefault?: boolean; disabled?: boolean }) {
  const { t } = useSession();
  const actions = [
    ...(onTest ? [{ id: 'test', label: t('settings.test'), run: onTest }] : []),
    ...(onDefault && !isDefault ? [{ id: 'default', label: t('settings.useAsDefault'), run: onDefault }] : []),
    ...(onDelete ? [{ id: 'delete', label: t('settings.deleteModel'), run: onDelete }] : []),
  ];
  return <ActionMenu title={name} labelKey="settings.modelActions" testId="model-actions" disabled={disabled} actions={actions} />;
}
