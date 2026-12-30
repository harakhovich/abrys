import { useId, type ReactNode } from 'react';
import type { KnowledgeCard, KnowledgeConnection, KnowledgeConnectionOrigin, KnowledgeSourceRef } from '@abrys/core';
import { useSession } from '../../session';
import { MarkdownRenderer } from '../Markdown';
import { Button } from '../ui/button';
import type { KnowledgeMapInspectorTab } from './knowledgeMapSelection';
import {
  knowledgeSourceLocator,
  sameKnowledgeSourceRef,
  structuralKnowledgeSourceResolution,
  type KnowledgeSourceGroup,
  type KnowledgeSourceOpenRequest,
  type KnowledgeSourceResolution,
} from './knowledgeMapSources';

type ResolveSource = (ref: KnowledgeSourceRef) => KnowledgeSourceResolution;
type OpenSource = (request: KnowledgeSourceOpenRequest) => void;

export type KnowledgeMapInspectorProps = Readonly<{
  actions?: ReactNode;
  byId: ReadonlyMap<string, KnowledgeCard>;
  resolveSource?: ResolveSource;
  onOpenSource?: OpenSource;
  onSelectCard: (cardId: string) => void;
  onClose: () => void;
  onBack?: () => void;
}>;

type SourceEntry = Readonly<{
  ref: KnowledgeSourceRef;
  key: string;
  locator: ReturnType<typeof knowledgeSourceLocator>;
  title?: string;
  group: KnowledgeSourceGroup;
  text: string;
}>;

function verifiedSources(
  refs: readonly Readonly<{ ref: KnowledgeSourceRef; key: string }>[],
  resolveSource: ResolveSource = structuralKnowledgeSourceResolution,
): SourceEntry[] {
  const sources: SourceEntry[] = [];
  for (const { ref, key } of refs) {
    if (sources.some((source) => sameKnowledgeSourceRef(source.ref, ref))) continue;
    const locator = knowledgeSourceLocator(ref);
    const resolved = resolveSource(ref);
    if (resolved.status !== 'available') continue;
    sources.push({
      ref, key, locator, title: resolved.title, text: resolved.text,
      group: resolved.group ?? (locator?.kind === 'passage' ? 'books' : locator ? 'chats' : 'other'),
    });
  }
  return sources;
}

function sourceTitle(t: ReturnType<typeof useSession>['t'], source: SourceEntry) {
  return source.title ?? (source.locator?.kind === 'passage'
    ? t('knowledgeMap.sourcePage', { page: source.locator.page })
    : t('knowledgeMap.openMessage'));
}

function SourceRows({
  sources, projectId, onOpenSource,
}: Readonly<{ sources: readonly SourceEntry[]; projectId: string; onOpenSource?: OpenSource }>) {
  const { t } = useSession();
  return <ul className="knowledge-map-source-list">
    {sources.map((source) => {
      const { locator } = source;
      return <li key={source.key} data-testid={`knowledge-source-${source.key}`}>
        {onOpenSource && locator ? <button type="button" className="knowledge-map-inspector-row"
          data-testid={`knowledge-source-open-${source.key}`}
          onClick={() => onOpenSource({ projectId, ref: source.ref, locator })}>
          <strong>{sourceTitle(t, source)}</strong>
          <span className="knowledge-map-inspector-snippet">{source.text}</span>
        </button> : <details className="knowledge-map-inspector-row">
          <summary>{sourceTitle(t, source)}</summary>
          <p>{source.text}</p>
        </details>}
      </li>;
    })}
  </ul>;
}

function InspectorHeader({ title, onClose, onBack, children }: Readonly<{
  title: string; onClose: () => void; onBack?: () => void; children?: ReactNode;
}>) {
  const { t } = useSession();
  return <header className="knowledge-map-inspector-header">
    <div className="knowledge-map-inspector-heading">
      {onBack && <Button variant="ghost" size="icon" data-testid="knowledge-inspector-back"
        aria-label={t('knowledgeMap.back')} onClick={onBack}>←</Button>}
      <h3 tabIndex={-1}>{title}</h3>
      <Button variant="ghost" size="icon" className="knowledge-map-inspector-close" data-testid="knowledge-inspector-close" aria-label={t('knowledgeMap.closeInspector')}
        title={t('knowledgeMap.closeWithEscape')} onClick={onClose}>×</Button>
    </div>
    {children}
  </header>;
}

const tabs: readonly KnowledgeMapInspectorTab[] = ['content', 'connections', 'sources'];
const groups: readonly KnowledgeSourceGroup[] = ['chats', 'branches', 'books', 'other'];

export function CardInspector({
  card, projectId, connections, byId, resolveSource, onOpenSource, onSelectCard, onClose, onBack,
  actions, summaryAction, activeTab, onTabChange,
}: KnowledgeMapInspectorProps & Readonly<{
  card: KnowledgeCard;
  projectId: string;
  connections: readonly KnowledgeConnection[];
  summaryAction?: ReactNode;
  activeTab: KnowledgeMapInspectorTab;
  onTabChange: (tab: KnowledgeMapInspectorTab) => void;
}>) {
  const { t, locale } = useSession();
  const id = useId();
  const touching = connections.flatMap((connection) => {
    const neighborId = connection.fromId === card.id ? connection.toId : connection.toId === card.id ? connection.fromId : null;
    const neighbor = neighborId === null ? undefined : byId.get(neighborId);
    return neighbor ? [{ connection, neighbor }] : [];
  });
  const sources = verifiedSources([
    ...card.discussions.flatMap((discussion, index) => discussion.sources.map((ref, source) => ({ ref, key: `discussion-${index}-${source}` }))),
    ...card.summary?.sources.map((ref, index) => ({ ref, key: `summary-${index}` })) ?? [],
  ], resolveSource);
  const content = card.summary ? card.summary.markdown : card.description;
  const summaryStale = Boolean(card.summary && card.summary.generatedFromRevision < card.revision);
  const canRefresh = Boolean(summaryAction && sources.length > 0 && (!card.summary || summaryStale));
  const citationRefs = card.summary?.sources ?? card.discussions[0]?.sources ?? [];
  const citations = sources.flatMap((source) =>
    source.locator && citationRefs.some((ref) => sameKnowledgeSourceRef(source.ref, ref))
      ? [{ ...source, locator: source.locator }] : [],
  );
  const tabLabels = {
    content: t('knowledgeMap.content'),
    connections: t('knowledgeMap.connectionsTab', { count: touching.length }),
    sources: t('knowledgeMap.sourcesTab', { count: sources.length }),
  };
  const names = (tab: KnowledgeMapInspectorTab) => ({ id: `${id}-${tab}`, body: `${id}-body-${tab}` });
  function renderConnections(limit: number) {
    return <ul className="knowledge-map-neighbor-list">
      {touching.slice(0, limit).map(({ connection, neighbor }) => <li key={connection.id}>
        <button type="button" className="knowledge-map-inspector-row" data-testid={`knowledge-neighbor-${connection.id}`}
          onClick={() => onSelectCard(neighbor.id)}>
          <strong>{neighbor.title} {connection.origin === 'inference' &&
            <span className="knowledge-map-origin" title={knowledgeMapOriginLabel(t, connection.origin)}>✦</span>}</strong>
          <span>{connection.label}</span>
          <span className="knowledge-map-inspector-snippet">{connection.explanation}</span>
        </button>
      </li>)}
    </ul>;
  }

  return <section className="knowledge-map-inspector knowledge-map-selected" data-testid="knowledge-selected"
    aria-label={t('knowledgeMap.selected', { title: card.title })}>
    <InspectorHeader title={card.title} onClose={onClose} onBack={onBack}>
      <div role="tablist" aria-label={t('knowledgeMap.cardDetails')} className="knowledge-map-inspector-tabs">
        {tabs.map((tab, index) => <button key={tab} type="button" role="tab" id={names(tab).id}
          aria-controls={names(tab).body} aria-selected={activeTab === tab} tabIndex={activeTab === tab ? 0 : -1}
          onClick={() => onTabChange(tab)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            const direction = event.key === 'ArrowLeft' ? -1 : 1;
            const next = tabs[(index + direction + tabs.length) % tabs.length];
            if (!next) return;
            event.preventDefault();
            onTabChange(next);
            document.getElementById(names(next).id)?.focus();
          }}>{tabLabels[tab]}</button>)}
      </div>
    </InspectorHeader>
    <div key={activeTab} className="knowledge-map-inspector-body" role="tabpanel" tabIndex={0}
      id={names(activeTab).body} aria-labelledby={names(activeTab).id}>
      {activeTab === 'content' && <>
        <div className="knowledge-map-inspector-lead">
          {card.summary
            ? <MarkdownRenderer text={content} locale={locale} failed={t('render.failed')} diagramLater={t('render.diagramLater')} />
            : content && <p>{content}</p>}
          {(canRefresh || summaryStale || (onOpenSource && citations.length > 0)) && (
            <div className="knowledge-map-lead-meta">
              {onOpenSource && citations.length > 0 && <div className="knowledge-map-inline-citations" aria-label={t('knowledgeMap.sources')}>
                <span>{t('knowledgeMap.sources')}</span>
                {citations.map((source, index) => <button type="button" key={source.key} title={source.text || sourceTitle(t, source)}
                  data-testid={`knowledge-citation-${index + 1}`}
                  aria-label={t('knowledgeMap.citation', { index: index + 1, title: sourceTitle(t, source) })}
                  onClick={() => onOpenSource({ projectId, ref: source.ref, locator: source.locator })}>[{index + 1}]</button>)}
              </div>}
              {summaryStale && <span className="knowledge-map-origin" role="status">{t('knowledgeMap.summaryStale')}</span>}
              {canRefresh && summaryAction}
            </div>
          )}
        </div>
        {!!card.summary?.openQuestions.length && <section className="knowledge-map-inspector-block knowledge-map-inspector-secondary">
          <h4>{t('knowledgeMap.openQuestions')}</h4>
          <ul className="knowledge-map-open-questions">{card.summary.openQuestions.map((question) => <li key={question}>{question}</li>)}</ul>
        </section>}
        {touching.length > 0 && <section className="knowledge-map-inspector-block knowledge-map-inspector-secondary">
          <h4>{t('knowledgeMap.relatedConcepts')}</h4>
          {renderConnections(3)}
          {touching.length > 3 && <button type="button" className="knowledge-map-inline-action" onClick={() => onTabChange('connections')}>
            {t('knowledgeMap.viewConnections', { count: touching.length })} →
          </button>}
        </section>}
      </>}
      {activeTab === 'connections' && (touching.length > 0 ? renderConnections(touching.length) : <p>{t('knowledgeMap.noNeighbors')}</p>)}
      {activeTab === 'sources' && (sources.length === 0 ? <p>{t('knowledgeMap.noSources')}</p> : groups.map((group) => {
        const entries = sources.filter((source) => source.group === group);
        return entries.length > 0 && <section key={group} className="knowledge-map-inspector-block">
          <h4>{t(`knowledgeMap.sourceGroup.${group}`)}</h4>
          <SourceRows sources={entries} projectId={projectId} onOpenSource={onOpenSource} />
        </section>;
      }))}
    </div>
    {actions && <footer className="knowledge-map-inspector-footer">{actions}</footer>}
  </section>;
}

export function knowledgeMapOriginLabel(
  t: (key: string, vars?: Record<string, string | number>) => string,
  origin: KnowledgeConnectionOrigin,
): string {
  return t(`knowledgeMap.origin.${origin}`);
}

export function ConnectionInspector({
  connection, projectId, byId, resolveSource, onOpenSource, onSelectCard, onClose, onBack, actions,
}: KnowledgeMapInspectorProps & Readonly<{ connection: KnowledgeConnection; projectId: string }>) {
  const { t } = useSession();
  const from = byId.get(connection.fromId);
  const to = byId.get(connection.toId);
  const title = from && to ? `${from.title} ${connection.directed ? '→' : '↔'} ${to.title}` : connection.label;
  const endpoints = [
    { side: 'from', card: from, refs: connection.fromSources },
    { side: 'to', card: to, refs: connection.toSources },
  ];
  return <section className="knowledge-map-inspector knowledge-map-selected" data-testid="knowledge-connection-inspector"
    aria-label={t('knowledgeMap.connectionSelected', { label: connection.label })}>
    <InspectorHeader title={title} onClose={onClose} onBack={onBack} />
    <div className="knowledge-map-inspector-body">
      <section className="knowledge-map-inspector-block" aria-label={t('knowledgeMap.explanation')}>
        <h4>{connection.label}</h4>
        <span className="knowledge-map-origin">{connection.origin === 'inference' && '✦ '}
          {knowledgeMapOriginLabel(t, connection.origin)} · {connection.directed ? t('knowledgeMap.directed') : t('knowledgeMap.undirected')}
        </span>
        <p>{connection.explanation}</p>
      </section>
      {endpoints.map(({ side, card, refs }) => <section key={side} className="knowledge-map-inspector-block">
        <h4>{t(`knowledgeMap.${side}`)}</h4>
        {card && <button type="button" className="knowledge-map-inspector-row"
          data-testid={`knowledge-connection-${side}`} onClick={() => onSelectCard(card.id)}>{card.title}</button>}
        <SourceRows projectId={projectId} onOpenSource={onOpenSource}
          sources={verifiedSources(refs.map((ref, index) => ({ ref, key: `${side}-${index}` })), resolveSource)} />
      </section>)}
    </div>
    {actions && <footer className="knowledge-map-inspector-footer">{actions}</footer>}
  </section>;
}
