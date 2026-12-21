import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  canRunLocalModels, installedModelsKey, installLocalModel, listInstalledModels, localAvailabilityKey,
  searchLocalModels, type InstallProgress, type LocalCandidate,
} from '../../localModels';
import { useSession } from '../../session';
import { errorCode } from '../chat/chatErrors';
import { Button } from '../ui/button';

export function LocalModelSettings() {
  const available = useQuery({ queryKey: localAvailabilityKey, queryFn: canRunLocalModels, staleTime: Infinity });
  return available.data === true ? <LocalModelCatalog /> : null;
}

function LocalModelCatalog() {
  const { t, locale } = useSession();
  const client = useQueryClient();
  const [query, setQuery] = useState('');
  const [recommended, setRecommended] = useState(true);
  const [filter, setFilter] = useState({ query: '', recommended: true });
  const [progress, setProgress] = useState<InstallProgress>();
  const [cancelling, setCancelling] = useState(false);
  const active = useRef<AbortController | null>(null);
  const sizes = new Intl.NumberFormat(locale, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 2 });
  const installed = useQuery({ queryKey: installedModelsKey, queryFn: ({ signal }) => listInstalledModels(signal) });
  const search = useQuery({
    queryKey: ['local-catalog', filter],
    queryFn: ({ signal }) => searchLocalModels(filter.query, filter.recommended, signal),
    retry: false,
  });
  const install = useMutation({
    mutationFn: ({ candidate, controller }: { candidate: LocalCandidate; controller: AbortController }) =>
      installLocalModel(candidate, controller.signal, setProgress),
    onSettled: async () => {
      try {
        await client.invalidateQueries({ queryKey: installedModelsKey });
      } finally {
        active.current = null;
        setCancelling(false);
      }
    },
  });
  useEffect(() => () => active.current?.abort(), []);

  function startInstall(candidate: LocalCandidate) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setProgress(undefined);
    install.mutate({ candidate, controller });
  }

  const installError = errorCode(install.error);
  return <section className="embedding-settings" aria-labelledby="local-models-heading" data-testid="local-model-settings">
    <div className="models-heading"><h2 id="local-models-heading">{t('localModels.title')}</h2></div>
    <p className="muted">{t('localModels.hint')}</p>
    <h3>{t('localModels.installed')}</h3>
    {installed.isPending ? <p role="status">{t('project.loading')}</p>
      : installed.isError ? <p role="alert">{t('localModels.listError')}</p>
      : !installed.data.length ? <p className="muted">{t('localModels.noneInstalled')}</p>
      : <ul className="models-list">{installed.data.map(({ modelId, label }) =>
        <li className="model-row" key={modelId}><div className="model-info">{label}</div></li>
      )}</ul>}
    <form className="model-form" onSubmit={(event) => {
      event.preventDefault();
      const trimmed = query.trim();
      if (trimmed === filter.query && recommended === filter.recommended) void search.refetch();
      else setFilter({ query: trimmed, recommended });
    }}>
      <fieldset>
        <label>{t('localModels.query')}
          <input type="search" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label className="model-vision-toggle">
          <span>{t('localModels.recommended')}</span>
          <input type="checkbox" checked={recommended} onChange={(event) => setRecommended(event.target.checked)} />
        </label>
        <div><Button type="submit" variant="secondary">{t('localModels.search')}</Button></div>
      </fieldset>
    </form>
    {search.isFetching ? <p role="status">{t('project.loading')}</p> : null}
    {search.isError ? <p role="alert">{t('localModels.searchError')}</p> : null}
    {search.data?.length === 0 ? <p className="muted">{t('localModels.noResults')}</p> : null}
    {search.data?.length ? <ul className="models-list">{search.data.map((candidate) =>
      <li className="model-row" key={`${candidate.repository}@${candidate.revision}`}>
        <div className="model-info">
          <h3>{candidate.label}</h3>
          <div className="model-subtitle">
            {candidate.downloadBytes !== null ? sizes.format(candidate.downloadBytes / 1e9) : null}
            {candidate.estimatedRuntimeBytes ? <span>{t('localModels.estimated', { size: sizes.format(candidate.estimatedRuntimeBytes / 1e9) })}</span> : null}
          </div>
        </div>
        <Button variant="secondary" disabled={install.isPending} onClick={() => startInstall(candidate)}
          aria-label={`${t('localModels.install')}: ${candidate.label}`}>
          {t('localModels.install')}
        </Button>
      </li>
    )}</ul> : null}
    {install.isPending ? <div className="settings-list">
      <p role="status">{t(cancelling ? 'localModels.cancelling' : progress?.state === 'verifying' ? 'localModels.verifying' : 'localModels.installing', { model: install.variables.candidate.label })}</p>
      <progress aria-label={t('localModels.progress')} max={progress?.totalBytes || 1} value={progress?.downloadedBytes} />
      <div><Button variant="secondary" disabled={cancelling} onClick={() => {
        setCancelling(true);
        active.current?.abort();
      }}>{t('project.cancel')}</Button></div>
    </div> : null}
    {install.isSuccess ? <p role="status">{t('localModels.installDone')}</p> : null}
    {install.isError ? <p role={installError === 'aborted' ? 'status' : 'alert'}>{t(
      installError === 'aborted' ? 'localModels.cancelled' : installError === 'insufficient_disk' ? 'localModels.diskError' : 'localModels.installError'
    )}</p> : null}
  </section>;
}
