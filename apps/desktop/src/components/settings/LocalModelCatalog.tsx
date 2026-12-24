import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import {
  installLocalModel, installedModelsKey, isInstalledCandidate, listInstalledModels,
  searchLocalModels, type InstallProgress, type LocalCandidate,
} from '../../localModels';
import { useSession } from '../../session';
import { errorCode } from '../chat/chatErrors';
import { Button } from '../ui/button';
import { Field } from '../ui/Field';
import { Switch } from '../ui/Switch';

export function LocalModelCatalog() {
  const { t, locale } = useSession();
  const client = useQueryClient();
  const recommendedId = useId();
  const [nameFilter, setNameFilter] = useState('');
  const [recommended, setRecommended] = useState(true);
  const [progress, setProgress] = useState<InstallProgress>();
  const [cancelling, setCancelling] = useState(false);
  const active = useRef<AbortController | null>(null);
  const sizes = new Intl.NumberFormat(locale, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 2 });
  const installed = useQuery({ queryKey: installedModelsKey, queryFn: ({ signal }) => listInstalledModels(signal) });
  const catalog = useQuery({
    queryKey: ['local-catalog', recommended],
    queryFn: ({ signal }) => searchLocalModels('', recommended, signal),
    retry: false,
  });
  const install = useMutation({
    mutationFn: ({ candidate, controller }: { candidate: LocalCandidate; controller: AbortController }) =>
      installLocalModel(candidate, controller.signal, setProgress),
    onSettled: async () => {
      try {
        // Refresh the installed inventory. The section list and the chat picker
        // share this key, so the new model appears without a reload.
        await client.invalidateQueries({ queryKey: installedModelsKey });
      } finally {
        active.current = null;
        setCancelling(false);
      }
    },
  });
  // Leaving the flow cancels an active install.
  useEffect(() => () => active.current?.abort(), []);

  function startInstall(candidate: LocalCandidate) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setProgress(undefined);
    install.mutate({ candidate, controller });
  }

  function cancelInstall() {
    setCancelling(true);
    active.current?.abort();
  }

  function installStatus(): string {
    if (cancelling) return t('localModels.statusCancelling');
    if (progress?.state === 'verifying') return t('localModels.statusVerifying');
    if (progress && progress.state === 'downloading' && progress.totalBytes > 0) {
      const percent = Math.min(100, Math.max(0, Math.round((progress.downloadedBytes / progress.totalBytes) * 100)));
      return t('localModels.statusDownloading', { percent });
    }
    return t('localModels.statusDownloadingUnknown');
  }

  const name = nameFilter.trim().toLowerCase();
  const candidates = (catalog.data ?? []).filter((candidate) =>
    candidate.label.toLowerCase().includes(name) && !isInstalledCandidate(candidate, installed.data ?? []));
  const installError = errorCode(install.error);
  const installing = (candidate: LocalCandidate) =>
    install.isPending && install.variables?.candidate.repository === candidate.repository
    && install.variables?.candidate.revision === candidate.revision;

  return (
    <div data-testid="local-model-catalog">
      <p className="muted">{t('localModels.hint')}</p>
      <div className="model-form">
        <fieldset disabled={install.isPending}>
          <Field label={t('localModels.filter')}>
            <input type="search" className="ui-input" value={nameFilter} maxLength={100} autoFocus onChange={(event) => setNameFilter(event.target.value)} />
          </Field>
          <div className="ui-line">
            <label className="ui-line-text" htmlFor={recommendedId}>{t('localModels.recommended')}</label>
            <Switch id={recommendedId} className="ui-line-trailing" checked={recommended}
              onChange={(event) => setRecommended(event.target.checked)} />
          </div>
        </fieldset>
      </div>
      {catalog.isFetching ? <p role="status">{t('project.loading')}</p> : null}
      {catalog.isError ? <p role="alert">{t('localModels.catalogError')}</p> : null}
      {catalog.isSuccess && candidates.length === 0 ? <p className="muted">{t('localModels.noResults')}</p> : null}
      {candidates.length ? <ul className="models-list">{candidates.map((candidate) =>
        <li className="model-row ui-line" key={`${candidate.repository}@${candidate.revision}`}>
          <div className="ui-line-text">
            <h3>{candidate.label}</h3>
            <div className="model-subtitle">
              {candidate.downloadBytes !== null ? sizes.format(candidate.downloadBytes / 1e9) : null}
              {candidate.estimatedRuntimeBytes ? <span>{t('localModels.estimated', { size: sizes.format(candidate.estimatedRuntimeBytes / 1e9) })}</span> : null}
              {installing(candidate) ? <span role="status" data-testid="local-install-status">{installStatus()}</span> : null}
            </div>
          </div>
          <div className="ui-line-trailing">
            {installing(candidate)
              ? <Button variant="secondary" disabled={cancelling} onClick={cancelInstall}>{t('project.cancel')}</Button>
              : <Button variant="secondary" disabled={install.isPending} onClick={() => startInstall(candidate)}
                aria-label={`${t('localModels.install')}: ${candidate.label}`}>
                {t('localModels.install')}
              </Button>}
          </div>
        </li>
      )}</ul> : null}
      {install.isSuccess ? <p role="status">{t('localModels.installDone')}</p> : null}
      {install.isError ? <p role={installError === 'aborted' ? 'status' : 'alert'}>{t(
        installError === 'aborted' ? 'localModels.cancelled' : installError === 'insufficient_disk' ? 'localModels.diskError' : 'localModels.installError'
      )}</p> : null}
    </div>
  );
}
