import type { KnowledgeCard, KnowledgeConnection, KnowledgeConnectionOrigin } from '@abrys/core';
import {
  Background,
  Handle,
  Position,
  ReactFlow,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/style.css';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Field } from '../ui/Field';
import {
  filterKnowledgeCards,
  isRootKnowledgeCard,
  knowledgeChildCounts,
  layoutKnowledgeMap,
  selectVisibleKnowledgeMap,
  type KnowledgeMapPoint,
  type KnowledgeMapView,
} from './knowledgeMapLayout';
import { readKnowledgeMapViewport, saveKnowledgeMapViewport } from './knowledgeMapViewState';
import './knowledgeMap.css';

export type KnowledgeMapProps = Readonly<{
  projectId: string;
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  onSelectCard?: (cardId: string | null) => void;
}>;

type KnowledgeMapNodeData = Readonly<{
  card: KnowledgeCard;
  isRoot: boolean;
  childCount: number;
  childCountLabel: string;
  kindLabel: string;
  onSelectCard: (cardId: string) => void;
}>;

type KnowledgeCardFlowNode = Node<KnowledgeMapNodeData, 'knowledge'>;
type KnowledgeConnectionFlowEdge = Edge<Readonly<{ origin: KnowledgeConnectionOrigin }>, 'default'>;

const nodeTypes: NodeTypes = { knowledge: KnowledgeCardNode };

function KnowledgeCardNode({ data, selected }: NodeProps<KnowledgeCardFlowNode>) {
  return (
    <>
      <Handle type="target" position={Position.Left} className="knowledge-map-handle" aria-hidden="true" />
      <button
        type="button"
        className={`knowledge-map-node${selected ? ' knowledge-map-node-selected' : ''}`}
        data-testid={`knowledge-node-${data.card.id}`}
        data-kind={data.isRoot ? 'root' : 'child'}
        data-selected={selected}
        aria-pressed={selected}
        onClick={() => data.onSelectCard(data.card.id)}
      >
        <span className="knowledge-map-node-kind">{data.kindLabel}</span>
        <span className="knowledge-map-node-title">{data.card.title}</span>
        <span className="knowledge-map-node-description">{data.card.description}</span>
        {data.childCount > 0 ? (
          <span className="knowledge-map-node-children">{data.childCountLabel}</span>
        ) : null}
      </button>
      <Handle type="source" position={Position.Right} className="knowledge-map-handle" aria-hidden="true" />
    </>
  );
}

function KnowledgeMapCanvasControls() {
  const { t } = useSession();
  const flow = useReactFlow<KnowledgeCardFlowNode, KnowledgeConnectionFlowEdge>();
  return (
    <div className="knowledge-map-canvas-controls">
      <Button variant="secondary" data-testid="knowledge-fit-view" onClick={() => void flow.fitView({ padding: 0.15 })}>
        {t('knowledgeMap.fitView')}
      </Button>
      <Button variant="secondary" data-testid="knowledge-zoom-in" onClick={() => flow.zoomIn()}>
        {t('knowledgeMap.zoomIn')}
      </Button>
      <Button variant="secondary" data-testid="knowledge-zoom-out" onClick={() => flow.zoomOut()}>
        {t('knowledgeMap.zoomOut')}
      </Button>
    </div>
  );
}

function edgeStyle(origin: KnowledgeConnectionOrigin, selected: boolean): CSSProperties {
  return {
    stroke: selected ? 'var(--accent)' : 'var(--fg-secondary)',
    strokeWidth: selected ? 2.5 : 1.5,
    ...(origin === 'inference' ? { strokeDasharray: '6 4' } : {}),
    ...(origin === 'material' ? { strokeDasharray: '2 3' } : {}),
  };
}

export function KnowledgeMap({ projectId, cards, connections, onSelectCard }: KnowledgeMapProps) {
  const { t } = useSession();
  const [view, setView] = useState<KnowledgeMapView>({ kind: 'overview' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [positions, setPositions] = useState<ReadonlyMap<string, KnowledgeMapPoint>>(() =>
    layoutKnowledgeMap(cards, new Map()),
  );

  useEffect(() => {
    setPositions((current) => layoutKnowledgeMap(cards, current));
  }, [cards]);

  const savedViewport = useMemo(() => readKnowledgeMapViewport(projectId), [projectId]);
  const visible = useMemo(() => selectVisibleKnowledgeMap(cards, connections, view), [cards, connections, view]);
  const listed = useMemo(() => filterKnowledgeCards(cards, query), [cards, query]);
  const byId = useMemo(() => {
    const map = new Map<string, KnowledgeCard>();
    for (const card of cards) map.set(card.id, card);
    return map;
  }, [cards]);
  const childCounts = useMemo(() => knowledgeChildCounts(cards), [cards]);
  const selectedCard = selectedId ? byId.get(selectedId) : undefined;
  const selectedConnectionCount = selectedId
    ? connections.filter((connection) => connection.fromId === selectedId || connection.toId === selectedId).length
    : 0;

  const relatedIds = useMemo(() => {
    if (!selectedId) return null;
    const ids = new Set<string>([selectedId]);
    const selected = byId.get(selectedId);
    if (selected?.parentId !== null && selected?.parentId !== undefined && byId.has(selected.parentId)) {
      ids.add(selected.parentId);
    }
    for (const card of cards) {
      if (card.parentId === selectedId) ids.add(card.id);
    }
    for (const connection of connections) {
      if (connection.fromId === selectedId) ids.add(connection.toId);
      if (connection.toId === selectedId) ids.add(connection.fromId);
    }
    return ids;
  }, [byId, cards, connections, selectedId]);

  function selectCard(cardId: string) {
    setSelectedId(cardId);
    setView({ kind: 'focus', cardId });
    onSelectCard?.(cardId);
  }

  function showOverview() {
    setSelectedId(null);
    setView({ kind: 'overview' });
    onSelectCard?.(null);
  }

  const nodes: KnowledgeCardFlowNode[] = visible.cards.map((card) => ({
    id: card.id,
    type: 'knowledge',
    position: positions.get(card.id) ?? { x: 0, y: 0 },
    data: {
      card,
      isRoot: isRootKnowledgeCard(card, byId),
      childCount: childCounts.get(card.id) ?? 0,
      childCountLabel:
        childCounts.get(card.id) === 1
          ? t('knowledgeMap.childCountOne')
          : t('knowledgeMap.childCount', { count: childCounts.get(card.id) ?? 0 }),
      kindLabel: isRootKnowledgeCard(card, byId) ? t('knowledgeMap.root') : t('knowledgeMap.child'),
      onSelectCard: selectCard,
    },
    selected: card.id === selectedId,
    className: relatedIds && !relatedIds.has(card.id) ? 'knowledge-map-node-dimmed' : undefined,
    draggable: false,
    selectable: true,
  }));

  const edges: KnowledgeConnectionFlowEdge[] = visible.connections.map((connection) => {
    const selected = selectedId !== null && (connection.fromId === selectedId || connection.toId === selectedId);
    return {
      id: connection.id,
      source: connection.fromId,
      target: connection.toId,
      type: 'default',
      label: connection.label,
      data: { origin: connection.origin },
      selected,
      reconnectable: false,
      deletable: false,
      interactionWidth: 20,
      className: relatedIds && !selected ? 'knowledge-map-edge-dimmed' : undefined,
      style: edgeStyle(connection.origin, selected),
      labelStyle: { fill: 'var(--fg-secondary)', fontSize: 12 },
      labelBgStyle: { fill: 'var(--bg-surface)', fillOpacity: 0.9 },
    };
  });

  if (cards.length === 0) {
    return (
      <section className="knowledge-map" data-testid="knowledge-map" aria-label={t('knowledgeMap.title')}>
        <h2>{t('knowledgeMap.title')}</h2>
        <p className="knowledge-map-empty" data-testid="knowledge-map-empty">{t('knowledgeMap.empty')}</p>
      </section>
    );
  }

  return (
    <section className="knowledge-map" data-testid="knowledge-map" aria-label={t('knowledgeMap.title')}>
      <div className="knowledge-map-header">
        <h2>{t('knowledgeMap.title')}</h2>
        <p className="knowledge-map-status" data-testid="knowledge-map-status">
          {view.kind === 'focus' && selectedCard
            ? t('knowledgeMap.focused', { title: selectedCard.title })
            : t('knowledgeMap.overview')}
        </p>
        {view.kind === 'focus' ? (
          <Button variant="secondary" data-testid="knowledge-show-overview" onClick={showOverview}>
            {t('knowledgeMap.showOverview')}
          </Button>
        ) : null}
      </div>

      <div className="knowledge-map-toolbar">
        <Field label={t('knowledgeMap.search')} className="knowledge-map-search">
          <input
            type="search"
            className="ui-input"
            data-testid="knowledge-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
        {query.length > 0 ? (
          <Button variant="ghost" data-testid="knowledge-search-clear" onClick={() => setQuery('')}>
            {t('knowledgeMap.clearSearch')}
          </Button>
        ) : null}
      </div>

      <div className="knowledge-map-canvas" data-testid="knowledge-map-canvas" aria-label={t('knowledgeMap.canvas')}>
        <ReactFlow
          key={projectId}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          fitView={savedViewport === null}
          defaultViewport={savedViewport ?? undefined}
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.25}
          maxZoom={2}
          onNodeClick={(_event, node) => selectCard(node.id)}
          onPaneClick={showOverview}
          onMoveEnd={(_event, viewport) => saveKnowledgeMapViewport(projectId, viewport)}
        >
          <Background gap={24} color="var(--border-subtle)" />
          <KnowledgeMapCanvasControls />
        </ReactFlow>
      </div>

      {selectedCard ? (
        <section className="knowledge-map-selected" data-testid="knowledge-selected" aria-label={t('knowledgeMap.selected', { title: selectedCard.title })}>
          <h3>{selectedCard.title}</h3>
          <p>{selectedCard.description}</p>
          <p>
            {isRootKnowledgeCard(selectedCard, byId) ? t('knowledgeMap.root') : t('knowledgeMap.child')}
            {selectedCard.parentId !== null && byId.has(selectedCard.parentId)
              ? ` · ${t('knowledgeMap.parent', { title: byId.get(selectedCard.parentId)!.title })}`
              : ''}
            {' · '}
            {t('knowledgeMap.connections', { count: selectedConnectionCount })}
          </p>
        </section>
      ) : null}

      <section className="knowledge-map-list-section" aria-label={t('knowledgeMap.list')}>
        <h3>{t('knowledgeMap.list')}</h3>
        {listed.length === 0 ? (
          <p className="knowledge-map-empty" data-testid="knowledge-map-no-results">{t('knowledgeMap.noResults')}</p>
        ) : (
          <ul className="knowledge-map-list">
            {listed.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  className="knowledge-map-list-item"
                  data-testid={`knowledge-list-item-${card.id}`}
                  data-selected={card.id === selectedId}
                  aria-pressed={card.id === selectedId}
                  onClick={() => selectCard(card.id)}
                >
                  <span className="knowledge-map-node-kind">
                    {isRootKnowledgeCard(card, byId) ? t('knowledgeMap.root') : t('knowledgeMap.child')}
                  </span>
                  <span className="knowledge-map-node-title">{card.title}</span>
                  <span className="knowledge-map-node-description">{card.description}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
