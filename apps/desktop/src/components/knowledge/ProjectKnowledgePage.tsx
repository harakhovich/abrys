import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import type { KnowledgeErrorCode, KnowledgeSourceRef } from '@abrys/core';
import { knowledgeFor } from '../../app';
import { useKnowledgeGeneration } from '../../hooks/useKnowledgeGeneration';
import { useSession } from '../../session';
import { ProjectSearch } from '../projects/ProjectSearch';
import { ProjectShell } from '../projects/ProjectShell';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/button';
import { KnowledgeMap } from './KnowledgeMap';
import { KnowledgeNotes } from './KnowledgeNotes';
import { MarkdownRenderer } from '../Markdown';
import { KnowledgeStateBlock } from './KnowledgeStateBlock';
import { knowledgeProjectError, knowledgeProjectState } from './knowledgeProjectState';
import { searchKnowledgeMap, searchKnowledgeNotes, type NotesSearchMatch, type NotesSearchSection } from './knowledgeSearch';
import type { KnowledgeMapSelection } from './knowledgeMapSelection';
import type { KnowledgeSourceOpenRequest, KnowledgeSourceResolution } from './knowledgeMapSources';

type Props = Readonly<{ projectId: string; scope?: Readonly<{ kind: 'project' }>; focusCardId?: string | undefined }>;

export function ProjectKnowledgePage({ projectId, scope, focusCardId }: Props) {
  const api = knowledgeFor(projectId);
  const { t, locale } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const key = ['knowledge', projectId];
  const [consentOpen, setConsentOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [mapSearchSelection, setMapSearchSelection] = useState<KnowledgeMapSelection | null>(null);
  const [notesSearchIndex, setNotesSearchIndex] = useState<readonly NotesSearchSection[]>([]);
  const [notesSearchMatch, setNotesSearchMatch] = useState<NotesSearchMatch | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [mapStatus, setMapStatus] = useState(() => api.status());
  const [error, setError] = useState<KnowledgeErrorCode | 'unexpected' | null>(null);
  const active = scope ? 'notes' : 'map';
  const generation = useKnowledgeGeneration(projectId, active);
  const generating = generation?.kind === 'running';
  const generationError = generation?.kind === 'error' ? generation.code : null;
  const project = useQuery({ queryKey: ['project', projectId], queryFn: api.project });
  const needsGraph = scope?.kind !== 'project';
  const graph = useQuery({ queryKey: [...key, 'graph'], queryFn: ({ signal }) => api.graph(signal), enabled: needsGraph });
  const background = useQuery({ queryKey: [...key, 'background'], queryFn: api.background });
  const counts = useQuery({ queryKey: [...key, 'counts', active], queryFn: ({ signal }) => api.sourceCounts(active, signal) });
  const consent = useMutation({
    mutationFn: api.setBackground,
    onSuccess: async () => {
      setConsentOpen(false);
      await client.invalidateQueries({ queryKey: [...key, 'background'] });
    },
  });
  const bookCoverage = useQuery({ queryKey: [...key, 'book-coverage'], queryFn: api.incompleteBookCoverage });
  const notes = useQuery({
    queryKey: [...key, 'notes'],
    queryFn: ({ signal }) => api.notes(signal),
    enabled: !!scope,
  });
  const note = notes.data && 'note' in notes.data ? notes.data.note ?? null : null;
  const refs = [
    ...(graph.data?.cards.flatMap((card) => [
      ...card.discussions.flatMap((discussion) => discussion.sources),
    ]) ?? []),
    ...(graph.data?.connections.flatMap((edge) => [...edge.fromSources, ...edge.toSources]) ?? []),
  ];
  const sourceKey = (ref: KnowledgeSourceRef) => JSON.stringify(ref);
  const sources = useQuery({
    queryKey: [...key, 'sources', refs],
    enabled: !scope,
    queryFn: async ({ signal }) => {
      const [chats, materials] = await Promise.all([
        refs.some((ref) => ref.kind === 'message') ? api.sourceChats() : [],
        refs.some((ref) => ref.kind === 'passage' || Boolean(ref.documentMaterialId)) ? api.sourceMaterials() : [],
      ]);
      const chatById = new Map(chats.map((chat) => [chat.id, chat]));
      const materialById = new Map(materials.map((material) => [material.id, material.title]));
      const results = new Map<string, KnowledgeSourceResolution>();
      for (const [id, ref] of new Map(refs.map((ref) => [sourceKey(ref), ref]))) {
        const preview = await api.source(ref, signal);
        if (preview.status !== 'available') {
          results.set(id, { status: 'unavailable' });
        } else if (ref.kind === 'passage' || ref.documentMaterialId) {
          results.set(id, { ...preview, title: materialById.get(ref.kind === 'passage' ? ref.materialId : ref.documentMaterialId ?? ''), group: 'books' });
        } else {
          const chat = ref.chatId ? chatById.get(ref.chatId) : undefined;
          results.set(id, {
            ...preview, title: chat?.title,
            group: chat ? chat.mainThreadId === ref.threadId ? 'chats' : 'branches' : 'other',
          });
        }
      }
      return results;
    },
  });
  const invalidate = () => client.invalidateQueries({ queryKey: key });
  const startGeneration = (retryEmpty: boolean) => {
    setError(null);
    void api.generate(active, retryEmpty).then(invalidate);
  };
  const generate = () => startGeneration(false);
  const generateMap = () => startGeneration(true);
  const cancel = () => api.cancelGeneration(active);
  useEffect(() => {
    const currentApi = knowledgeFor(projectId);
    let version = 0;
    const unsubscribe = currentApi.subscribe((revoked, statusOnly) => {
      if (statusOnly) return;
      setMapStatus(currentApi.status());
      const queryKey = ['knowledge', projectId];
      if (!revoked) {
        void client.invalidateQueries({ queryKey });
        return;
      }
      const check = ++version;
      setRechecking(true);
      void client.cancelQueries({ queryKey }).then(async () => {
        client.removeQueries({ queryKey: [...queryKey, 'note-citation'] });
        await client.invalidateQueries({ queryKey });
      }).finally(() => {
        if (version === check) setRechecking(false);
      });
    });
    return () => { version += 1; unsubscribe?.(); };
  }, [client, projectId]);
  useEffect(() => {
    if (scope || !project.data) return;
    void knowledgeFor(projectId).activate().catch(() => setError('unexpected'));
  }, [projectId, project.data, scope]);
  const feedback = useMutation({
    mutationFn: ({ id, suppressed }: { id: string; suppressed: boolean }) => api.suppress(id, suppressed),
    onSettled: invalidate,
  });
  const discussion = useMutation({
    mutationFn: api.discuss,
    onSuccess: async ({ chatId }) => {
      await client.invalidateQueries({ queryKey: ['chats'] });
      await navigate({ to: '/chats/$chatId', params: { chatId } });
    },
  });
  const openSource = async ({ ref, locator }: KnowledgeSourceOpenRequest) => {
    const preview = await api.source(ref);
    if (preview.status !== 'available') {
      setError('source-unavailable');
      await invalidate();
      return;
    }
    if (locator.kind === 'document-message') {
      await navigate({
        to: '/projects/$projectId/read/$materialId', params: { projectId, materialId: locator.materialId },
        search: { view: 'document', discussion: locator.threadId, messageId: locator.messageId },
      });
      return;
    }
    if (locator.kind === 'message') {
      await navigate({
        to: '/chats/$chatId', params: { chatId: locator.chatId },
        search: {
          threadId: locator.threadId, messageId: locator.messageId,
          knowledgeMessage: locator.span ? [ref.version, locator.span.start, locator.span.end].join('/') : ref.version,
        },
      });
    } else {
      await navigate({
        to: '/projects/$projectId/read/$materialId', params: { projectId, materialId: locator.materialId },
        search: {
          view: 'document', knowledgeVersion: ref.version, knowledgePage: locator.page,
          knowledgeStart: locator.span.start, knowledgeEnd: locator.span.end,
        },
      });
    }
  };
  const graphData = graph.data;
  const hasContent = !rechecking && (scope ? Boolean(note) : Boolean(graphData?.cards.length));
  const processing = generating || (!scope && Boolean(mapStatus?.busy));
  const readFailed = scope ? notes.isError : graph.isError;
  const loading = rechecking || (scope ? notes.isPending : graph.isPending) || counts.isPending;
  const sourceCounts = counts.data ?? { chats: 0, materials: 0 };
  const total = sourceCounts.chats + sourceCounts.materials;
  const hasEligibleMapSources = Boolean(counts.data && (counts.data.eligible.chats || counts.data.eligible.materials));
  const blocked = !scope && total > 0 && background.data && !background.data.allowed;
  const stateError = error ?? generationError ?? (!scope ? mapStatus?.errorCode : undefined)
    ?? (readFailed || counts.isError || feedback.isError || discussion.isError ? 'unexpected' : blocked ? 'no-consent' : null);
  const state = knowledgeProjectState({ processing, error: stateError, hasContent, waiting: loading || (!scope && total > 0) });
  const update = {
    run: generate,
    busy: processing,
    stale: Boolean(scope && notes.data?.status === 'stale'),
  };
  const showUpdate = processing || (scope ? Boolean(note && update.stale) : total > 0 && !loading && !readFailed);
  if (project.isPending || project.isError || !project.data) {
    return <main className="project-view">
      <p className="project-view-status" role={project.isPending ? 'status' : 'alert'}>
        {t(project.isPending ? 'project.loading' : 'error.generic')}
      </p>
    </main>;
  }
  const current = project.data;
  const preview = !rechecking && generation?.kind === 'running' ? generation.preview ?? [] : [];
  const resolveSource = (ref: KnowledgeSourceRef): KnowledgeSourceResolution =>
    sources.data?.get(sourceKey(ref)) ?? { status: 'unavailable' };
  const mapSearch = !scope && state.showContent && graphData ? searchKnowledgeMap(graphData.cards, graphData.connections, searchQuery) : null;
  const search = !scope ? (
    <ProjectSearch query={searchQuery} onQuery={setSearchQuery} results={mapSearch?.results ?? []} onPick={setMapSearchSelection}
      placeholder={t('knowledgeMap.searchPlaceholder')} emptyMessage={t('knowledgeMap.noResults', { query: searchQuery.trim() })} />
  ) : (
    <ProjectSearch query={searchQuery} onQuery={setSearchQuery}
      results={searchKnowledgeNotes(state.showContent && !preview.length ? notesSearchIndex : [], searchQuery)} onPick={setNotesSearchMatch}
      placeholder={t('knowledgeNotes.searchPlaceholder')} emptyMessage={t('knowledgeNotes.noSearchResults', { query: searchQuery.trim() })} />
  );
  const settings = () => { consent.reset(); setConsentOpen(true); };
  const retry = () => {
    setError(null);
    if (feedback.isError && feedback.variables) feedback.mutate(feedback.variables);
    else if (discussion.isError && discussion.variables) discussion.mutate(discussion.variables);
    else if (readFailed || counts.isError || error === 'source-unavailable') void invalidate();
    else if (!scope && !hasContent) generateMap();
    else generate();
  };
  const plural = new Intl.PluralRules(locale);
  const sourceLabel = (kind: 'chats' | 'materials', count: number) =>
    t(`knowledgeState.${kind}.${plural.select(count)}`, { count });
  const describeSources = ({ chats, materials }: typeof sourceCounts) => new Intl.ListFormat(locale).format([
    ...(chats ? [sourceLabel('chats', chats)] : []),
    ...(materials ? [sourceLabel('materials', materials)] : []),
  ]);
  const sourceList = describeSources(sourceCounts);
  const sourceLine = t('knowledgeState.fromSources', { sources: sourceList });
  const mapSourceStatus = !hasEligibleMapSources ? t('knowledgeState.noMapSources')
    : total ? t('knowledgeState.waitingSources', { sources: sourceList }) : t('knowledgeActions.upToDate');
  const notesProgress = generation?.kind === 'running' ? generation.notes : undefined;
  const readingSources = notesProgress && 'chats' in notesProgress ? describeSources(notesProgress) : sourceList;
  const reading = readingSources ? t('knowledgeState.reading', { sources: readingSources }) : t('knowledgeState.readingProject');
  const progressLine = scope
    ? [reading, notesProgress && notesProgress.stage !== 'reading' ? t('knowledgeState.planning') : null,
      notesProgress?.stage === 'writing' ? t('knowledgeState.writing', { section: notesProgress.section, total: notesProgress.total }) : null]
      .filter(Boolean).join(' → ')
    : total > 0 ? t('knowledgeState.mapProcessing', { sources: sourceList })
      : t('knowledgeState.mapBuilding');
  const errorPresentation = stateError ? knowledgeProjectError(stateError, background.data?.provider) : null;
  const stateBlock = state.phase === 'error' && errorPresentation
    ? <KnowledgeStateBlock slim={state.showContent} error={stateError !== 'no-consent'}
        title={t(errorPresentation.message, { provider: background.data?.provider ?? '' })}
        primary={{ label: t(errorPresentation.action === 'allow' ? 'knowledgeState.allow' : 'knowledgeActions.retry'),
          run: errorPresentation.action === 'allow' ? settings : retry }}
        {...(errorPresentation.secondary ? { secondary: { label: t('knowledgeState.updateNow'), run: generate } } : {})}
        {...(errorPresentation.details ? { detail: { label: t('knowledgeState.details'),
          text: generation?.kind === 'error' && generation.detail ? generation.detail : t('knowledgeState.diagnostic') } } : {})} />
    : state.phase === 'processing'
      ? <KnowledgeStateBlock title={t(scope ? 'knowledgeState.notesBuilding' : 'knowledgeState.mapBuilding')}
          slim={state.showContent} status={progressLine === t('knowledgeState.mapBuilding') ? undefined : progressLine}
          {...(generating ? { secondary: { label: t('knowledgeActions.cancel'), run: cancel, testId: 'project-knowledge-cancel' } } : {})} />
      : !state.showContent && (state.phase === 'waiting' || state.phase === 'empty')
        ? <KnowledgeStateBlock title={t(loading ? 'project.loading' : scope ? 'knowledgeState.notesEmpty' : 'knowledgeState.mapEmpty')}
          {...(!loading && scope ? {
            explanation: t('knowledgeState.notesPurpose'),
            status: total ? sourceLine : t('knowledgeState.noSources'),
            primary: { label: t('knowledgeNotes.generate'), run: generate, disabled: !total, testId: 'knowledge-notes-refresh' },
          } : !loading && !scope ? {
            status: mapSourceStatus,
            primary: { label: t('knowledgeState.generateMap'), run: generateMap, disabled: !hasEligibleMapSources,
              testId: 'knowledge-map-generate' },
          } : {})} />
        : null;
  const mapControls = !scope && state.showContent && graphData && graphData.suppressed.length > 0 && <div className="knowledge-map-maintenance">
    <details className="knowledge-board-hidden">
      <summary aria-label={t('knowledgeActions.hidden')} title={t('knowledgeActions.hidden')}>⋯</summary>
      <div className="knowledge-board-hidden-content">
        {graphData.suppressed.map((edge) => <div key={edge.id}>
          {graphData.cardById.get(edge.fromId)?.title} · {edge.label} · {graphData.cardById.get(edge.toId)?.title}
          <Button variant="secondary" disabled={feedback.isPending} onClick={() => feedback.mutate({ id: edge.id, suppressed: false })}>{t('knowledgeActions.restore')}</Button>
        </div>)}
      </div>
    </details>
  </div>;
  return (
    <ProjectShell current={current} active={active} {...(showUpdate ? { update } : {})} search={search}>
      <div className="knowledge-project-panel" data-state={state.phase} data-has-content={state.showContent} role="tabpanel"
        id={scope ? 'project-panel-notes' : 'project-panel-map'}
        aria-labelledby={scope ? 'project-tab-notes' : 'project-tab-map'}>
        {mapControls}
        {consentOpen && background.data && <Modal title={t('knowledgeActions.background')} onClose={() => setConsentOpen(false)}>
          <p>{t('knowledgeActions.backgroundConsent', { provider: background.data.provider, host: background.data.host })}</p>
          {consent.isError && <p role="alert">{t('error.generic')}</p>}
          <div className="dialog-actions">
            <Button variant="ghost" onClick={() => setConsentOpen(false)}>{t('knowledgeActions.cancel')}</Button>
            <Button variant="secondary" disabled={consent.isPending}
              onClick={() => consent.mutate(background.data?.allowed ? null : background.data?.binding ?? null)}>
              {t(background.data.allowed ? 'knowledgeActions.disableBackground' : 'knowledgeActions.enableBackground')}
            </Button>
          </div>
        </Modal>}
        {stateBlock}
        {!scope && state.phase === 'ready' && !loading && total === 0 &&
          <p className="knowledge-scope-notice" role="status">{t('knowledgeActions.upToDate')}</p>}
        {bookCoverage.data && <p className="knowledge-scope-notice">{t('knowledgeActions.bookCoverage')}</p>}
        {!scope && background.data?.allowed && <div className="knowledge-scope-notice">
          <Button variant="ghost" size="action" onClick={settings}>{t('knowledgeState.backgroundSettings')}</Button>
        </div>}
        {scope && preview.length > 0 ? (
          <div className="knowledge-notes-preview">
            {preview.map(({ key, title, markdown }) => <section key={key} className="knowledge-notes-section">
              <header><h2>{title}</h2></header>
              <MarkdownRenderer text={markdown} locale={locale} failed={t('render.failed')} diagramLater={t('render.diagramLater')} documentSection preview />
            </section>)}
          </div>
        ) : scope && state.showContent ? (
          <div className="knowledge-project-notes-content">
            <KnowledgeNotes
              key={projectId}
              projectId={projectId} scope={scope} note={note} searchMatch={notesSearchMatch} onSearchIndex={setNotesSearchIndex}
              freshness={notes.data?.status ?? 'missing'}
              freshnessReason={notes.data?.status === 'stale' ? notes.data.reason : undefined}
              projectTitle={current.title}
              projectLayout
              loadSource={(ref) => client.fetchQuery({
                queryKey: [...key, 'note-citation', ref],
                queryFn: async ({ signal }) => {
                  const preview = await api.source(ref, signal);
                  if (preview.status !== 'available') return { status: 'unavailable' };
                  const materialId = ref.kind === 'passage' ? ref.materialId : ref.documentMaterialId;
                  const title = materialId
                    ? (await api.sourceMaterials()).find(({ id }) => id === materialId)?.title
                    : (await api.sourceChats()).find(({ id }) => ref.kind === 'message' && id === ref.chatId)?.title;
                  return { status: 'available', text: preview.text, title };
                },
              })}
              onOpenSource={(request) => { void openSource(request).catch(() => setError('source-unavailable')); }}
            />
          </div>
        ) : !scope && state.showContent && graphData && (
          <KnowledgeMap projectId={projectId} focusCardId={focusCardId}
            searchMatchIds={mapSearch?.cardIds} searchSelection={mapSearchSelection} cards={graphData.cards} connections={graphData.connections}
            renderCardActions={(card, remember) => <Button disabled={discussion.isPending}
              onClick={() => { remember(); discussion.mutate({ kind: 'card', cardId: card.id }); }}>
              {t('knowledgeActions.discuss')}
            </Button>}
            renderConnectionActions={(selectedConnection, remember) => <>
              <Button disabled={discussion.isPending} onClick={() => { remember(); discussion.mutate({ kind: 'connection', connectionId: selectedConnection.id }); }}>{t('knowledgeMap.discussConnection')}</Button>
              <Button variant="secondary" disabled={feedback.isPending} onClick={() => feedback.mutate({ id: selectedConnection.id, suppressed: true })}>{t('knowledgeActions.hide')}</Button>
            </>}
            resolveSource={resolveSource}
            onOpenSource={(request) => { void openSource(request).catch(() => setError('source-unavailable')); }}
          />
        )}
      </div>
    </ProjectShell>
  );
}
