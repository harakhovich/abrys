import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';
import { ConnectionStatus, type ConnectionProbe } from './ConnectionStatus';
import { ModelActions } from './ModelActions';

export interface ModelRowProps {
  /** Display name of the model. */
  name: string;
  /** Provider label under the name, for example a host or "On this Mac". */
  host: string;
  /** Value of the data-kind attribute. Omit it for local models. */
  kind?: string;
  /** Show the shared chat-default radio and the "Use as default" menu item. */
  showDefault?: boolean;
  isDefault: boolean;
  /** When false the default radio is disabled. */
  eligible: boolean;
  probe?: ConnectionProbe;
  onDefault?: (() => void) | undefined;
  onTest?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
  /** Disable the radio and the menu while an operation runs. */
  disabled: boolean;
}

/** One model row. The remote and the local section share this renderer. */
export function ModelRow({ name, host, kind, showDefault = false, isDefault, eligible, probe, onDefault, onTest, onDelete, disabled }: ModelRowProps) {
  const { t } = useSession();
  return <li className="model-row" data-testid="provider-row" data-kind={kind}>
    <span className="model-symbol" aria-hidden="true"><AppIcon name="model" size={22} /></span>
    <div className="model-info">
      <h3 data-testid="model-name">{name}</h3>
      <div className="model-subtitle"><span data-testid="model-host">{host}</span>{probe ? <ConnectionStatus probe={probe} /> : null}</div>
    </div>
    <div className="model-row-actions">
      {showDefault && isDefault ? <span className="model-default">{t('settings.defaultModel')}</span> : null}
      {showDefault ? <input type="radio" className="model-default-radio" name="default-chat-model" data-testid="model-default-radio" checked={isDefault}
        aria-label={`${t('settings.useAsDefault')}: ${name}`} title={t('settings.useAsDefault')}
        disabled={!eligible || disabled} onChange={() => onDefault?.()} /> : null}
      <ModelActions name={name} isDefault={isDefault} disabled={disabled}
        onDefault={showDefault && eligible ? onDefault : undefined}
        onTest={onTest} onDelete={onDelete} />
    </div>
  </li>;
}