import { useSession } from '../../session';
import { useUpdates } from '../../stores/updates';

/** The Updates section of Settings. One primary action per state, per ADR-026 D6. */
export function UpdateSettings() {
  const { t } = useSession();
  const state = useUpdates((s) => s.state);
  const autoDownload = useUpdates((s) => s.autoDownload);
  const version = useUpdates((s) => s.version);
  const checkNow = useUpdates((s) => s.checkNow);
  const download = useUpdates((s) => s.download);
  const restartToUpdate = useUpdates((s) => s.restartToUpdate);
  const setAutoDownloadSetting = useUpdates((s) => s.setAutoDownloadSetting);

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
      <div className="search-settings-group">
        <label className="search-settings-row search-toggle-row">
          <span className="search-setting-copy"><span>{t('updates.autoDownload')}</span><span className="search-setting-hint">{t('updates.autoDownloadHint')}</span></span>
          <input type="checkbox" role="switch" {...{ switch: '' }} className="search-toggle" checked={autoDownload}
            ref={(node) => { if (node) node.dataset.nativeSwitch = String('switch' in node); }}
            aria-label={t('updates.autoDownload')} data-testid="updates-auto-download" onChange={(event) => void setAutoDownloadSetting(event.currentTarget.checked)} />
        </label>
      </div>
      {statusText ? (
        <p className="muted" data-testid="updates-status" role={state.status === 'error' ? 'alert' : 'status'}>{statusText.text}</p>
      ) : null}
      {state.status === 'downloading' && state.progress != null ? (
        <progress max={100} value={state.progress} data-testid="updates-progress" aria-label={statusText?.text} />
      ) : null}
      {primaryAction ? (
        <button type="button" className="btn secondary" data-testid={primaryAction.testId} disabled={busy} onClick={primaryAction.run}>{primaryAction.label}</button>
      ) : null}
    </section>
  );
}
