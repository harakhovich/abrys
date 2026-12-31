import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { KnowledgeErrorCode, KnowledgeScope, KnowledgeSourceRef } from '@abrys/core';
import { knowledgeFor } from '../../app';
import { useSession } from '../../session';
import { ProjectSearch } from '../projects/ProjectSearch';
import { ProjectShell } from '../projects/ProjectShell';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/button';
import { KnowledgeMap } from './KnowledgeMap';
import { KnowledgeNotes } from './KnowledgeNotes';
import { searchKnowledgeMap, searchKnowledgeNotes, type NotesSearchMatch, type NotesSearchSection } from './knowledgeSearch';
import type { KnowledgeMapSelection } from './knowledgeMapSelection';
import type { KnowledgeSourceOpenRequest, KnowledgeSourceResolution } from './knowledgeMapSources';

type Props = Readonly<{ projectId: string; scope?: KnowledgeScope; focusCardId?: string | undefined }>;

export function ProjectKnowledgePage({ projectId, scope, focusCardId }: Props) {
  const api = knowledgeFor(projectId);
  const { t } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const key = ['knowledge', projectId];
  const [consentOpen, setConsentOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [mapSearchSelection, setMapSearchSelection] = useState<KnowledgeMapSelection | null>(null);
  const [notesSearchIndex, setNotesSearchIndex] = useState<readonly NotesSearchSection[]>([]);
  const [notesSearchMatch, setNotesSearchMatch] = useState<NotesSearchMatch | null>(null);
  const [progress, setProgress] = useState(0);
  const [rechecking, setRechecking] = useState(false);
  const [mapStatus, setMapStatus] = useState(() => api.status());
  const [error, setError] = useState<KnowledgeErrorCode | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const project = useQuery({ queryKey: ['project', projectId], queryFn: api.project });
  const needsGraph = scope?.kind !== 'project';
  const graph = useQuery({ queryKey: [...key, 'graph'], queryFn: ({ signal }) => api.graph(signal), enabled: needsGraph });
  const background = useQuery({ queryKey: [...key, 'background'], queryFn: api.background, enabled: !scope });
  const consent = useMutation({
    mutationFn: api.setBackground,
    onSuccess: async () => {
      setConsentOpen(false);
      await client.invalidateQueries({ queryKey: [...key, 'background'] });
    },
  });
  const bookCoverage = useQuery({ queryKey: [...key, 'book-coverage'], queryFn: api.incompleteBookCoverage });
  const notesScope = scope ?? { kind: 'project' };
  const notes = useQuery({
    queryKey: [...key, 'notes', notesScope],
    queryFn: ({ signal }) => api.notes(notesScope, signal),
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
  const generation = useMutation({
    mutationFn: async () => {
      controller.current = new AbortController();
      setProgress(0);
      setError(null);
      const signal = controller.current.signal;
      const result = scope
          ? await api.refreshNotes(signal)
          : await api.update(signal, () => {
            setProgress((count) => count + 1);
            return invalidate();
          });
      if (result?.status === 'error') setError(result.error.code);
    },
    onError: () => {
      setError('unavailable');
    },
    onSettled: invalidate,
  });
  const { mutate: generate } = generation;
  useEffect(() => {
    const currentApi = knowledgeFor(projectId);
    let version = 0;
    const unsubscribe = currentApi.subscribe((revoked) => {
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
    void knowledgeFor(projectId).activate().catch(() => setError('unavailable'));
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
  const active = scope ? 'notes' : 'map';
  const update = {
    run: () => generate(),
    busy: generation.isPending || (!scope && Boolean(mapStatus?.busy)),
    retry: !scope && Boolean(mapStatus?.failed),
    current: !error && (scope ? notes.data?.status === 'fresh' : Boolean(mapStatus?.current)),
  };
  if (project.isPending) {
    return <main className="project-view">
      <p className="project-view-status" role="status">{t('project.loading')}</p>
    </main>;
  }
  if (project.isError || !project.data) {
    return <main className="project-view">
      <p className="project-view-status" role="alert">{t('error.generic')}</p>
    </main>;
  }
  const current = project.data;
  if (rechecking || (needsGraph && (graph.isPending || !graph.data)) || (scope && (notes.isPending || notes.isError))) {
    return (
      <ProjectShell current={current} active={active} {...(scope?.kind !== 'card' ? { update: { ...update, disabled: needsGraph || !notes.isError } } : {})}>
        {(needsGraph && graph.isError) || (scope && notes.isError)
          ? <p className="project-view-status" role="alert">{t('error.generic')}</p>
          : <p className="project-view-status" role="status">{t('project.loading')}</p>}
      </ProjectShell>
    );
  }
  const graphData = graph.data;
  const resolveSource = (ref: KnowledgeSourceRef): KnowledgeSourceResolution =>
    sources.data?.get(sourceKey(ref)) ?? { status: 'unavailable' };
  const mapSearch = !scope && graphData ? searchKnowledgeMap(graphData.cards, graphData.connections, searchQuery) : null;
  const search = mapSearch ? (
    <ProjectSearch query={searchQuery} onQuery={setSearchQuery} results={mapSearch.results} onPick={setMapSearchSelection}
      placeholder={t('knowledgeMap.searchPlaceholder')} emptyMessage={t('knowledgeMap.noResults', { query: searchQuery.trim() })} />
  ) : (
    <ProjectSearch query={searchQuery} onQuery={setSearchQuery} results={searchKnowledgeNotes(note ? notesSearchIndex : [], searchQuery)} onPick={setNotesSearchMatch}
      placeholder={t('knowledgeNotes.searchPlaceholder')} emptyMessage={t('knowledgeNotes.noSearchResults', { query: searchQuery.trim() })} />
  );
  const title = scope?.kind === 'card' ? graphData?.cardById.get(scope.cardId)?.title : undefined;
  const mapControls = !scope && graphData && (bookCoverage.data || background.data || generation.isPending || graphData.suppressed.length > 0) && <div className="knowledge-map-maintenance">
    {graphData.suppressed.length > 0 && <details className="knowledge-board-hidden">
      <summary aria-label={t('knowledgeActions.hidden')} title={t('knowledgeActions.hidden')}>⋯</summary>
      <div className="knowledge-board-hidden-content">
        {graphData.suppressed.map((edge) => <div key={edge.id}>
          {graphData.cardById.get(edge.fromId)?.title} · {edge.label} · {graphData.cardById.get(edge.toId)?.title}
          <Button variant="secondary" disabled={feedback.isPending} onClick={() => feedback.mutate({ id: edge.id, suppressed: false })}>{t('knowledgeActions.restore')}</Button>
        </div>)}
      </div>
    </details>}
    {bookCoverage.data && <small>{t('knowledgeActions.bookCoverage')}</small>}
    {background.data && <Button variant="ghost" size="action" onClick={() => { consent.reset(); setConsentOpen(true); }}>
      {t('knowledgeActions.background')}
    </Button>}
    {generation.isPending && <Button variant="ghost" size="action" data-testid="project-knowledge-cancel"
      onClick={() => controller.current?.abort()}>{t('knowledgeActions.cancel')}</Button>}
  </div>;
  return (
    <ProjectShell current={current} active={active} {...(scope?.kind !== 'card' ? { update } : {})} search={search}>
      <div className="knowledge-project-panel" role="tabpanel"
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
        {!scope && generation.isPending && <span className="knowledge-project-progress" role="status">{t('knowledgeActions.progress', { count: progress })}</span>}
        {(!scope && error || feedback.isError || discussion.isError) && <p role="alert">{t('error.generic')}</p>}
        {scope ? (
          <div className="knowledge-project-notes-content">
            <KnowledgeNotes
              key={scope.kind === 'card' ? scope.cardId : projectId}
              projectId={projectId} scope={scope} note={note} searchMatch={notesSearchMatch} onSearchIndex={setNotesSearchIndex}
              incompleteBookCoverage={Boolean(bookCoverage.data)}
              freshness={notes.data?.status ?? 'missing'}
              freshnessReason={notes.data?.status === 'stale' ? notes.data.reason : undefined}
              scopeTitle={title} projectTitle={current.title}
              refreshing={generation.isPending} refreshErrorCode={error}
              {...(scope.kind === 'project' ? { onRefresh: () => generation.mutate() } : {})}
              onCancel={() => controller.current?.abort()}
              returnLink={scope.kind === 'card' ? <Link to="/projects/$projectId/map" params={{ projectId }}
                search={{ card: scope.cardId }}><span aria-hidden="true">←</span> {t('knowledgeNotes.backToMap')}</Link> : undefined}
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
              onOpenSource={(request) => { void openSource(request).catch(() => setError('unavailable')); }}
            />
          </div>
        ) : graphData && (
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
            onOpenSource={(request) => { void openSource(request).catch(() => setError('unavailable')); }}
          />
        )}
      </div>
    </ProjectShell>
  );
}
