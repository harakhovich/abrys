import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';

export type ConnectionProbe = { state: 'checking' | 'success' | 'error'; detail?: string };

export function ConnectionStatus({ probe }: { probe: ConnectionProbe }) {
  const { t } = useSession();
  // The notice announces the result once. The row is a passive display so the
  // same text is not announced a second time.
  return <span className={`connection-status ${probe.state}`} title={probe.detail} data-testid="model-test-status" data-state={probe.state}>
    {probe.state === 'checking' ? <span className="connection-spinner" aria-hidden="true" /> : <AppIcon name={probe.state === 'success' ? 'check' : 'close'} size={14} />}
    {t(probe.state === 'checking' ? 'settings.checking' : probe.state === 'success' ? 'settings.connectionReady' : 'settings.connectionFailed')}
  </span>;
}
