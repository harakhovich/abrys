import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { KnowledgeErrorCode, KnowledgeScope, KnowledgeSourceRef } from '@abrys/core';
import { knowledgeFor } from '../../app';
import { useSession } from '../../session';
import { ProjectShell } from '../projects/ProjectShell';
import { Button } from '../ui/button';
import { KnowledgeMap } from './KnowledgeMap';
import { KnowledgeNotes } from './KnowledgeNotes';
import type { KnowledgeSourceOpenRequest, KnowledgeSourceResolution } from './knowledgeMapSources';

type Props = Readonly<{ projectId: string; scope?: KnowledgeScope }>;

export function ProjectKnowledgePage({ projectId, scope }: Props) {
  const api = knowledgeFor(projectId);
  const { t } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const key = ['knowledge', projectId];
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<KnowledgeErrorCode | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const project = useQuery({ queryKey: ['project', projectId], queryFn: api.project });
  const graph = useQuery({ queryKey: [...key, 'graph'], queryFn: ({ signal }) => api.graph(signal) });
  const notesScope = scope ?? { kind: 'project' };
  const notes = useQuery({
    queryKey: [...key, 'notes', notesScope],
    queryFn: () => api.notes(notesScope),
    enabled: !!scope,
  });
  const note = notes.data && 'note' in notes.data ? notes.data.note ?? null : null;
  const refs = [
    ...(graph.data?.cards.flatMap((card) => [
      ...card.discussions.flatMap((discussion) => discussion.sources), ...card.summary?.sources ?? [],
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
        refs.some((ref) => ref.kind === 'passage') ? api.sourceMaterials() : [],
      ]);
      const chatById = new Map(chats.map((chat) => [chat.id, chat]));
      const materialById = new Map(materials.map((material) => [material.id, material.title]));
      const results = new Map<string, KnowledgeSourceResolution>();
      for (const [id, ref] of new Map(refs.map((ref) => [sourceKey(ref), ref]))) {
        const preview = await api.source(ref, signal);
        if (preview.status !== 'available') {
          results.set(id, { status: 'unavailable' });
        } else if (ref.kind === 'passage') {
          results.set(id, { ...preview, title: materialById.get(ref.materialId), group: 'books' });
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
    mutationFn: async (summaryCardId: string | null) => {
      controller.current = new AbortController();
      setProgress(0);
      setError(null);
      const signal = controller.current.signal;
      const result = summaryCardId
        ? await api.refreshSummary(summaryCardId, signal)
        : scope
          ? await api.refreshNotes(scope, signal)
          : await api.update(signal, () => {
            setProgress((count) => count + 1);
            return invalidate();
          });
      if (result.status === 'error') setError(result.error.code);
    },
    onError: () => setError('unavailable'),
    onSettled: invalidate,
  });
  const opened = useRef(false);
  const { mutate: generate } = generation;
  useEffect(() => {
    if (scope || !project.data || !graph.data || opened.current) return;
    opened.current = true;
    generate(null);
  }, [scope, project.data, graph.data, generate]);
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
  const updateLabel = scope ? t('knowledgeNotes.refresh') : t('knowledgeActions.update');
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
  if (graph.isPending || !graph.data || (scope && (notes.isPending || notes.isError))) {
    return (
      <ProjectShell current={current} active={active}>
        {graph.isError || (scope && notes.isError)
          ? <p className="project-view-status" role="alert">{t('error.generic')}</p>
          : <p className="project-view-status" role="status">{t('project.loading')}</p>}
      </ProjectShell>
    );
  }
  const graphData = graph.data;
  const resolveSource = (ref: KnowledgeSourceRef): KnowledgeSourceResolution =>
    sources.data?.get(sourceKey(ref)) ?? { status: 'unavailable' };
  const title = scope?.kind === 'card' ? graphData.cardById.get(scope.cardId)?.title : undefined;
  const actions = <>
    {!scope && graphData.suppressed.length > 0 && <details className="knowledge-board-hidden">
      <summary aria-label={t('knowledgeActions.hidden')} title={t('knowledgeActions.hidden')}>⋯</summary>
      <div className="knowledge-board-hidden-content">
        {graphData.suppressed.map((edge) => <div key={edge.id}>
          {graphData.cardById.get(edge.fromId)?.title} · {edge.label} · {graphData.cardById.get(edge.toId)?.title}
          <Button variant="secondary" disabled={feedback.isPending} onClick={() => feedback.mutate({ id: edge.id, suppressed: false })}>{t('knowledgeActions.restore')}</Button>
        </div>)}
      </div>
    </details>}
    {generation.isPending
      ? <Button variant="ghost" size="action" data-testid="project-knowledge-cancel" onClick={() => controller.current?.abort()}>{t('knowledgeActions.cancel')}</Button>
      : <Button variant="secondary" size="action" data-testid="project-knowledge-update" aria-label={updateLabel} title={updateLabel} onClick={() => generation.mutate(null)}>
        <span aria-hidden="true">↻</span> {t('knowledgeActions.updateShort')}
      </Button>}
  </>;
  return (
    <ProjectShell current={current} active={active} actions={actions}>
      <div className="knowledge-project-panel" role="tabpanel"
        id={scope ? 'project-panel-notes' : 'project-panel-map'}
        aria-labelledby={scope ? 'project-tab-notes' : 'project-tab-map'}>
        {!scope && generation.isPending && <span className="knowledge-project-progress" role="status">{t('knowledgeActions.progress', { count: progress })}</span>}
        {(!scope && error || feedback.isError || discussion.isError) && <p role="alert">{t('error.generic')}</p>}
        {scope ? (
          <div className="knowledge-project-notes-content">
            <KnowledgeNotes
              key={scope.kind === 'card' ? scope.cardId : projectId}
              projectId={projectId} scope={scope} note={note}
              freshness={notes.data?.status ?? 'missing'}
              staleSectionIds={notes.data?.status === 'stale' ? notes.data.staleSectionIds : []}
              scopeTitle={scope.kind === 'project' ? current.title : title} refreshing={generation.isPending} refreshErrorCode={error}
              hideRefreshAction
              onRefresh={() => generation.mutate(null)}
              returnLink={scope.kind === 'card' ? <Link to="/projects/$projectId/notes" params={{ projectId }}>{t('knowledgeNotes.backToProject')}</Link> : undefined}
              renderSectionAction={scope.kind === 'project' ? (section) => {
                const cards = Object.keys(section.cards).flatMap((cardId) => {
                  const card = graphData.cardById.get(cardId);
                  return card ? [card] : [];
                });
                return cards.length ? <details className="knowledge-notes-section-actions">
                  <summary>{t('knowledgeNotes.relatedCards')}</summary>
                  <ul>{cards.map((card) => <li key={card.id}><Link to="/projects/$projectId/notes/$cardId"
                    params={{ projectId, cardId: card.id }}>{card.title}</Link></li>)}</ul>
                </details> : null;
              } : undefined}
              loadSource={(ref) => client.fetchQuery({
                queryKey: [...key, 'note-citation', ref],
                queryFn: async ({ signal }) => {
                  const preview = await api.source(ref, signal);
                  if (preview.status !== 'available') return { status: 'unavailable' };
                  const title = ref.kind === 'passage'
                    ? (await api.sourceMaterials()).find(({ id }) => id === ref.materialId)?.title
                    : (await api.sourceChats()).find(({ id }) => id === ref.chatId)?.title;
                  return { status: 'available', text: preview.text, title };
                },
              })}
              onOpenSource={(request) => { void openSource(request).catch(() => setError('unavailable')); }}
            />
          </div>
        ) : (
          <KnowledgeMap projectId={projectId} cards={graphData.cards} connections={graphData.connections}
            renderCardActions={(card, remember) => <>
              <Link className="ui-button btn secondary knowledge-map-notes-link" to="/projects/$projectId/notes/$cardId"
                params={{ projectId, cardId: card.id }} onClick={remember}>{t('knowledgeMap.readNotes')}</Link>
              <Button disabled={discussion.isPending} onClick={() => { remember(); discussion.mutate({ kind: 'card', cardId: card.id }); }}>
                {t('knowledgeActions.discuss')}
              </Button>
            </>}
            renderSummaryAction={(card) => <Button variant="secondary" className="knowledge-map-refresh"
              aria-label={t('knowledgeActions.summary')} title={t('knowledgeActions.summary')}
              disabled={generation.isPending} onClick={() => generation.mutate(card.id)}>
              <span aria-hidden="true">↻</span> {t('knowledgeMap.refresh')}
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
