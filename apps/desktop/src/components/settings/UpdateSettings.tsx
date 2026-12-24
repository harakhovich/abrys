import { useMutation } from '@tanstack/react-query';
import { useId } from 'react';
import { useSession } from '../../session';
import { useUpdates } from '../../stores/updates';
import { Button } from '../ui/button';
import { Switch } from '../ui/Switch';

/** The Updates section of Settings. One primary action per state, per ADR-026 D6. */
export function UpdateSettings() {
  const { t } = useSession();
  const autoDownloadId = useId();
  const autoDownloadHintId = useId();
  const state = useUpdates((s) => s.state);
  const autoDownload = useUpdates((s) => s.autoDownload);
  const version = useUpdates((s) => s.version);
  const checkNow = useUpdates((s) => s.checkNow);
  const download = useUpdates((s) => s.download);
  const restartToUpdate = useUpdates((s) => s.restartToUpdate);
  const setAutoDownloadSetting = useUpdates((s) => s.setAutoDownloadSetting);
  const changeAutoDownload = useMutation({ mutationFn: setAutoDownloadSetting });

  const primaryAction = (() => {
    switch (state.status) {
      case 'available': return { label: t('updates.download'), testId: 'updates-download', run: () => void download() };
      case 'readyToInstall': return { label: t('updates.restartToUpdate'), testId: 'updates-restart', run: () => void restartToUpdate() };
      case 'checking': case 'downloading': return null;
      default: return { label: t('updates.checkNow'), testId: 'updates-check', run: () => void checkNow() };
    }
  })();

  const statusText = (() => {
    switch (state.status) {
      case 'checking': return { text: t('updates.checking') };
      case 'upToDate': return { text: t('updates.upToDate') };
      case 'available': return { text: t('updates.available', { version: state.version }) };
      case 'downloading': return {
        text: state.progress == null
          ? t('updates.downloadingVersionPlain', { version: state.version })
          : t('updates.downloadingVersion', { version: state.version, percent: state.progress }),
      };
      case 'readyToInstall': return { text: t('updates.readyToInstall') };
      case 'error': return { text: t(`updates.error.${state.code}`) };
      default: return null;
    }
  })();
  const forcedMessage = state.status === 'available' && state.forced
    ? (state.messageKey ? t(state.messageKey) : t('updates.killSwitch.generic'))
    : null;

  const busy = state.status === 'checking' || state.status === 'downloading';

  return (
    <section className="settings-section" data-testid="updates-settings">
      <h2>{t('settings.tabUpdates')}</h2>
      <p className="muted" data-testid="updates-version">{t('updates.currentVersion')}: {version}</p>
      {forcedMessage ? <p className="note" role="alert" data-testid="updates-forced">{forcedMessage}</p> : null}
      <div className="settings-row ui-line">
        <label className="ui-line-text" htmlFor={autoDownloadId}>
          <span>{t('updates.autoDownload')}</span>
          <span className="search-setting-hint" id={autoDownloadHintId}>{t('updates.autoDownloadHint')}</span>
        </label>
        <Switch id={autoDownloadId} className="ui-line-trailing" aria-label={t('updates.autoDownload')} checked={autoDownload}
          aria-describedby={autoDownloadHintId} data-testid="updates-auto-download" disabled={changeAutoDownload.isPending}
          onChange={(event) => changeAutoDownload.mutate(event.currentTarget.checked)} />
      </div>
      {changeAutoDownload.isError ? <p role="alert" className="model-form-error">{t('error.generic')}</p> : null}
      {statusText ? (
        <p className="muted" data-testid="updates-status" role={state.status === 'error' ? 'alert' : 'status'}>{statusText.text}</p>
      ) : null}
      {state.status === 'downloading' && state.progress != null ? (
        <progress max={100} value={state.progress} data-testid="updates-progress" aria-label={statusText?.text} />
      ) : null}
      {primaryAction ? (
        <Button variant="secondary" data-testid={primaryAction.testId} disabled={busy} onClick={primaryAction.run}>{primaryAction.label}</Button>
      ) : null}
    </section>
  );
}
