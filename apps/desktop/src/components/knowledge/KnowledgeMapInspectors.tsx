import type { ReactNode } from 'react';
import type { KnowledgeCard, KnowledgeConnection, KnowledgeConnectionOrigin, KnowledgeSourceRef } from '@abrys/core';
import { useSession } from '../../session';
import { MarkdownRenderer } from '../Markdown';
import { Button } from '../ui/button';
import { isRootKnowledgeCard } from './knowledgeMapLayout';
import {
  knowledgeSourceLocator,
  structuralKnowledgeSourceResolution,
  type KnowledgeSourceOpenRequest,
  type KnowledgeSourceResolution,
} from './knowledgeMapSources';

type ResolveSource = (ref: KnowledgeSourceRef) => KnowledgeSourceResolution;

export type KnowledgeMapInspectorProps = Readonly<{
  actions?: ReactNode;
  byId: ReadonlyMap<string, KnowledgeCard>;
  resolveSource?: ResolveSource;
  onOpenSource?: (request: KnowledgeSourceOpenRequest) => void;
  onSelectCard: (cardId: string) => void;
  onClose: () => void;
}>;

function resolve(ref: KnowledgeSourceRef, resolveSource: ResolveSource | undefined): KnowledgeSourceResolution {
  return resolveSource ? resolveSource(ref) : structuralKnowledgeSourceResolution(ref);
}

/** One verified source. Unverified sources render nothing. */
function KnowledgeMapSourceRow({
  ref,
  listId,
  index,
  resolveSource,
  onOpenSource,
  projectId,
}: Readonly<{
  ref: KnowledgeSourceRef;
  listId: string;
  index: number;
  resolveSource: ResolveSource | undefined;
  onOpenSource: ((request: KnowledgeSourceOpenRequest) => void) | undefined;
  projectId: string;
}>) {
  const { t } = useSession();
  const locator = knowledgeSourceLocator(ref);
  const resolution = locator ? resolve(ref, resolveSource) : { status: 'unavailable' as const };
  if (!locator || resolution.status !== 'available') return null;
  const label = locator.kind === 'message' ? t('knowledgeMap.openMessage') : t('knowledgeMap.openPassage');
  return (
    <li className="knowledge-map-source-row" data-testid={`knowledge-source-${listId}-${index}`}>
      {resolution.text.length > 0 ? <blockquote className="knowledge-map-source-text">{resolution.text}</blockquote> : null}
      {onOpenSource ? (
        <Button
          variant="secondary"
          data-testid={`knowledge-source-open-${listId}-${index}`}
          onClick={() => onOpenSource({ projectId, ref, locator })}
        >
          {label}
        </Button>
      ) : null}
    </li>
  );
}

function KnowledgeMapSourceList({
  listId,
  refs,
  resolveSource,
  onOpenSource,
  projectId,
}: Readonly<{
  listId: string;
  refs: readonly KnowledgeSourceRef[];
  resolveSource: ResolveSource | undefined;
  onOpenSource: ((request: KnowledgeSourceOpenRequest) => void) | undefined;
  projectId: string;
}>) {
  if (refs.length === 0) return null;
  return (
    <ul className="knowledge-map-source-list">
      {refs.map((ref, index) => (
        <KnowledgeMapSourceRow
          key={`${ref.kind}-${index}`}
          ref={ref}
          listId={listId}
          index={index}
          resolveSource={resolveSource}
          onOpenSource={onOpenSource}
          projectId={projectId}
        />
      ))}
    </ul>
  );
}

export function CardInspector({
  card,
  onShowNeighborhood,
  projectId,
  connections,
  byId,
  resolveSource,
  onOpenSource,
  onSelectCard,
  onClose,
  actions,
}: KnowledgeMapInspectorProps & Readonly<{
  card: KnowledgeCard;
  onShowNeighborhood: () => void;
  projectId: string;
  connections: readonly KnowledgeConnection[];
}>) {
  const { t, locale } = useSession();
  const parent = card.parentId !== null ? byId.get(card.parentId) : undefined;
  const touching = connections.filter((connection) => connection.fromId === card.id || connection.toId === card.id);
  return (
    <section
      className="knowledge-map-inspector knowledge-map-selected"
      data-testid="knowledge-selected"
      aria-label={t('knowledgeMap.selected', { title: card.title })}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="knowledge-map-inspector-header">
        <h3>{card.title}</h3>
        <Button variant="ghost" data-testid="knowledge-inspector-close" onClick={onClose}>
          {t('knowledgeMap.closeInspector')}
        </Button>
      </div>
      <p>{card.description}</p>
      {actions}
      <div>
        <Button variant="secondary" data-testid="knowledge-show-neighborhood" onClick={onShowNeighborhood}>
          {t('knowledgeMap.showNeighborhood')}
        </Button>
      </div>
      <p>
        {isRootKnowledgeCard(card, byId) ? t('knowledgeMap.root') : t('knowledgeMap.child')}
        {parent ? ` · ${t('knowledgeMap.parent', { title: parent.title })}` : ''}
        {' · '}
        {t('knowledgeMap.connections', { count: touching.length })}
      </p>
      {card.summary ? (
        <section className="knowledge-map-inspector-block" aria-label={t('knowledgeMap.summary')}>
          <h4>{t('knowledgeMap.summary')}</h4>
          <MarkdownRenderer
            text={card.summary.markdown}
            locale={locale}
            failed={t('render.failed')}
            diagramLater={t('render.diagramLater')}
          />
          {card.summary.openQuestions.length > 0 ? (
            <>
              <h4>{t('knowledgeMap.openQuestions')}</h4>
              <ul>
                {card.summary.openQuestions.map((question) => (
                  <li key={question}>{question}</li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}
      <section className="knowledge-map-inspector-block" aria-label={t('knowledgeMap.discussions')}>
        <h4>{t('knowledgeMap.discussions')}</h4>
        {card.discussions.length === 0 ? (
          <p className="knowledge-map-empty">{t('knowledgeMap.noDiscussions')}</p>
        ) : (
          <ul className="knowledge-map-discussion-list">
            {card.discussions.map((discussion, index) => (
              <li key={`${discussion.summary}-${index}`} className="knowledge-map-discussion">
                <p>{discussion.summary}</p>
                <KnowledgeMapSourceList
                  listId={`discussion-${index}`}
                  refs={discussion.sources}
                  resolveSource={resolveSource}
                  onOpenSource={onOpenSource}
                  projectId={projectId}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="knowledge-map-inspector-block" aria-label={t('knowledgeMap.neighbors')}>
        <h4>{t('knowledgeMap.neighbors')}</h4>
        {touching.length === 0 ? (
          <p className="knowledge-map-empty">{t('knowledgeMap.noNeighbors')}</p>
        ) : (
          <ul className="knowledge-map-neighbor-list">
            {touching.map((connection) => {
              const neighborId = connection.fromId === card.id ? connection.toId : connection.fromId;
              const neighbor = byId.get(neighborId);
              if (!neighbor) return null;
              return (
                <li key={connection.id}>
                  <Button
                    variant="secondary"
                    data-testid={`knowledge-neighbor-${connection.id}`}
                    onClick={() => onSelectCard(neighbor.id)}
                  >
                    {t('knowledgeMap.connectionItem', {
                      label: connection.label,
                      fromTitle: connection.fromId === card.id ? card.title : neighbor.title,
                      toTitle: connection.fromId === card.id ? neighbor.title : card.title,
                    })}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
}

export function knowledgeMapOriginLabel(
  t: (key: string, vars?: Record<string, string | number>) => string,
  origin: KnowledgeConnectionOrigin,
): string {
  return t(`knowledgeMap.origin.${origin}`);
}

export function ConnectionInspector({
  connection,
  projectId,
  byId,
  resolveSource,
  onOpenSource,
  onSelectCard,
  onClose,
  actions,
}: KnowledgeMapInspectorProps & Readonly<{
  connection: KnowledgeConnection;
  projectId: string;
}>) {
  const { t } = useSession();
  const fromCard = byId.get(connection.fromId);
  const toCard = byId.get(connection.toId);
  return (
    <section
      className="knowledge-map-inspector knowledge-map-selected"
      data-testid="knowledge-connection-inspector"
      aria-label={t('knowledgeMap.connectionSelected', { label: connection.label })}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="knowledge-map-inspector-header">
        <h3>{connection.label}</h3>
        <Button variant="ghost" data-testid="knowledge-inspector-close" onClick={onClose}>
          {t('knowledgeMap.closeInspector')}
        </Button>
      </div>
      <p>
        {t('knowledgeMap.direction')}: {connection.directed ? t('knowledgeMap.directed') : t('knowledgeMap.undirected')}
        {' · '}
        {t('knowledgeMap.origin')}: {knowledgeMapOriginLabel(t, connection.origin)}
      </p>
      {actions}
      <section className="knowledge-map-inspector-block" aria-label={t('knowledgeMap.explanation')}>
        <h4>{t('knowledgeMap.explanation')}</h4>
        <p>{connection.explanation}</p>
      </section>
      <section className="knowledge-map-inspector-block" aria-label={t('knowledgeMap.from')}>
        <h4>{t('knowledgeMap.from')}</h4>
        {fromCard ? (
          <Button variant="secondary" data-testid="knowledge-connection-from" onClick={() => onSelectCard(fromCard.id)}>
            {fromCard.title}
          </Button>
        ) : null}
        <h5>{t('knowledgeMap.sources')}</h5>
        <KnowledgeMapSourceList
          listId="from"
          refs={connection.fromSources}
          resolveSource={resolveSource}
          onOpenSource={onOpenSource}
          projectId={projectId}
        />
      </section>
      <section className="knowledge-map-inspector-block" aria-label={t('knowledgeMap.to')}>
        <h4>{t('knowledgeMap.to')}</h4>
        {toCard ? (
          <Button variant="secondary" data-testid="knowledge-connection-to" onClick={() => onSelectCard(toCard.id)}>
            {toCard.title}
          </Button>
        ) : null}
        <h5>{t('knowledgeMap.sources')}</h5>
        <KnowledgeMapSourceList
          listId="to"
          refs={connection.toSources}
          resolveSource={resolveSource}
          onOpenSource={onOpenSource}
          projectId={projectId}
        />
      </section>
    </section>
  );
}
