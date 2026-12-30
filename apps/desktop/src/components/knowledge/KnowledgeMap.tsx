import type { KnowledgeCard, KnowledgeConnection, KnowledgeConnectionOrigin, KnowledgeSourceRef } from '@abrys/core';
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
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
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
import {
  isKnowledgeMapCardSelection,
  isKnowledgeMapConnectionSelection,
  knowledgeMapCardSelection,
  knowledgeMapConnectionSelection,
  knowledgeMapFocusTarget,
  knowledgeMapFocusTestId,
  restoreKnowledgeMapReturnState,
  type KnowledgeMapReturnState,
  type KnowledgeMapSelection,
} from './knowledgeMapSelection';
import {
  readKnowledgeMapViewport,
  saveKnowledgeMapReturnState,
  saveKnowledgeMapViewport,
  takeKnowledgeMapReturnState,
} from './knowledgeMapViewState';
import {
  type KnowledgeSourceOpenRequest,
  type KnowledgeSourceResolution,
} from './knowledgeMapSources';
import { CardInspector, ConnectionInspector, knowledgeMapOriginLabel } from './KnowledgeMapInspectors';
import './knowledgeMap.css';

/** One request to open a verified source, with the map state to restore. */
export type KnowledgeMapSourceOpenRequest = KnowledgeSourceOpenRequest &
  Readonly<{ returnState: KnowledgeMapReturnState }>;

export type KnowledgeMapProps = Readonly<{
  projectId: string;
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  onSelectCard?: (cardId: string | null) => void;
  onSelectConnection?: (connectionId: string | null) => void;
  resolveSource?: (ref: KnowledgeSourceRef) => KnowledgeSourceResolution;
  onOpenSource?: (request: KnowledgeMapSourceOpenRequest) => void;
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

export function KnowledgeMap({
  projectId,
  cards,
  connections,
  onSelectCard,
  onSelectConnection,
  resolveSource,
  onOpenSource,
}: KnowledgeMapProps) {
  const { t } = useSession();
  const [initialReturn] = useState<KnowledgeMapReturnState | null>(() => {
    const taken = takeKnowledgeMapReturnState(projectId);
    return taken ? restoreKnowledgeMapReturnState(projectId, cards, connections, taken) : null;
  });
  const [view, setView] = useState<KnowledgeMapView>(() => initialReturn?.view ?? { kind: 'overview' });
  const [selection, setSelection] = useState<KnowledgeMapSelection | null>(() => initialReturn?.selection ?? null);
  const [pendingFocus, setPendingFocus] = useState<string | null>(() => {
    const target = initialReturn ? knowledgeMapFocusTarget(initialReturn.selection) : null;
    return target ? knowledgeMapFocusTestId(target) : null;
  });
  const inspector = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selection) inspector.current?.querySelector('h3')?.scrollIntoView?.({ block: 'nearest' });
  }, [selection]);

  const [query, setQuery] = useState('');
  const [positions, setPositions] = useState<ReadonlyMap<string, KnowledgeMapPoint>>(() =>
    layoutKnowledgeMap(cards, new Map()),
  );

  useEffect(() => {
    setPositions((current) => layoutKnowledgeMap(cards, current));
  }, [cards]);

  useEffect(() => {
    if (!pendingFocus) return;
    const element = document.querySelector<HTMLElement>(`[data-testid="${pendingFocus}"]`);
    if (element) {
      element.focus();
      setPendingFocus(null);
    }
  }, [pendingFocus]);

  const savedViewport = useMemo(
    () => initialReturn?.viewport ?? readKnowledgeMapViewport(projectId),
    [initialReturn, projectId],
  );
  const visible = useMemo(() => selectVisibleKnowledgeMap(cards, connections, view), [cards, connections, view]);
  const listed = useMemo(() => filterKnowledgeCards(cards, query), [cards, query]);
  const byId = useMemo(() => {
    const map = new Map<string, KnowledgeCard>();
    for (const card of cards) map.set(card.id, card);
    return map;
  }, [cards]);
  const childCounts = useMemo(() => knowledgeChildCounts(cards), [cards]);
  const focusedCard = view.kind === 'focus' ? byId.get(view.cardId) : undefined;
  const selectedCard = isKnowledgeMapCardSelection(selection) ? byId.get(selection.cardId) : undefined;
  const selectedConnection = isKnowledgeMapConnectionSelection(selection)
    ? connections.find((connection) => connection.id === selection.connectionId)
    : undefined;

  const relatedIds = useMemo(() => {
    if (!selection) return null;
    const ids = new Set<string>();
    const endpointIds =
      selection.kind === 'card'
        ? [selection.cardId]
        : (() => {
            const found = connections.find((connection) => connection.id === selection.connectionId);
            return found ? [found.fromId, found.toId] : [];
          })();
    for (const id of endpointIds) {
      ids.add(id);
      const card = byId.get(id);
      if (card?.parentId !== null && card?.parentId !== undefined && byId.has(card.parentId)) {
        ids.add(card.parentId);
      }
      for (const other of cards) {
        if (other.parentId === id) ids.add(other.id);
      }
    }
    for (const connection of connections) {
      if (endpointIds.includes(connection.fromId)) ids.add(connection.toId);
      if (endpointIds.includes(connection.toId)) ids.add(connection.fromId);
    }
    return ids;
  }, [byId, cards, connections, selection]);

  function selectCard(cardId: string) {
    if (!byId.has(cardId)) return;
    setSelection(knowledgeMapCardSelection(cardId));
    onSelectCard?.(cardId);
    onSelectConnection?.(null);
  }

  function selectConnection(connectionId: string) {
    if (!connections.some((connection) => connection.id === connectionId)) return;
    setSelection(knowledgeMapConnectionSelection(connectionId));
    onSelectCard?.(null);
    onSelectConnection?.(connectionId);
  }

  function showOverview() {
    setSelection(null);
    setView({ kind: 'overview' });
    onSelectCard?.(null);
    onSelectConnection?.(null);
  }

  function closeInspector() {
    const target = knowledgeMapFocusTarget(selection);
    setSelection(null);
    onSelectCard?.(null);
    onSelectConnection?.(null);
    if (target) setPendingFocus(knowledgeMapFocusTestId(target));
  }

  function handleOpenSource(request: KnowledgeSourceOpenRequest) {
    if (!onOpenSource) return;
    const returnState = {
      projectId,
      selection,
      view,
      viewport: readKnowledgeMapViewport(projectId),
    } satisfies KnowledgeMapReturnState;
    saveKnowledgeMapReturnState(projectId, returnState);
    onOpenSource({ ...request, returnState });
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
    selected: selection?.kind === 'card' && selection.cardId === card.id,
    className: relatedIds && !relatedIds.has(card.id) ? 'knowledge-map-node-dimmed' : undefined,
    draggable: false,
    selectable: true,
  }));

  const edges: KnowledgeConnectionFlowEdge[] = visible.connections.map((connection) => {
    const selected =
      (selection?.kind === 'connection' && selection.connectionId === connection.id) ||
      (selection?.kind === 'card' && (connection.fromId === selection.cardId || connection.toId === selection.cardId));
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
          {focusedCard
            ? t('knowledgeMap.focused', { title: focusedCard.title })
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

      <div className="knowledge-map-workspace">
        <div className="knowledge-map-details" ref={inspector} hidden={!selectedCard && !selectedConnection}>
          {selectedCard ? (
            <CardInspector
              onShowNeighborhood={() => setView({ kind: 'focus', cardId: selectedCard.id })}
              card={selectedCard}
              projectId={projectId}
              connections={connections}
              byId={byId}
              resolveSource={resolveSource}
              onOpenSource={handleOpenSource}
              onSelectCard={selectCard}
              onClose={closeInspector}
            />
          ) : selectedConnection ? (
            <ConnectionInspector
              connection={selectedConnection}
              projectId={projectId}
              byId={byId}
              resolveSource={resolveSource}
              onOpenSource={handleOpenSource}
              onSelectCard={selectCard}
              onClose={closeInspector}
            />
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
            onEdgeClick={(_event, edge) => selectConnection(edge.id)}
            onPaneClick={showOverview}
            onMoveEnd={(_event, viewport) => saveKnowledgeMapViewport(projectId, viewport)}
          >
            <Background gap={24} color="var(--border-subtle)" />
            <KnowledgeMapCanvasControls />
          </ReactFlow>
        </div>
      </div>

      {visible.connections.length > 0 ? (
        <section className="knowledge-map-list-section" aria-label={t('knowledgeMap.connectionsList')}>
          <h3>{t('knowledgeMap.connectionsList')}</h3>
          <ul className="knowledge-map-list">
            {visible.connections.map((connection) => {
              const fromCard = byId.get(connection.fromId);
              const toCard = byId.get(connection.toId);
              if (!fromCard || !toCard) return null;
              const selected = selection?.kind === 'connection' && selection.connectionId === connection.id;
              return (
                <li key={connection.id}>
                  <button
                    type="button"
                    className="knowledge-map-list-item knowledge-map-connection-item"
                    data-testid={`knowledge-connection-item-${connection.id}`}
                    data-selected={selected}
                    aria-pressed={selected}
                    aria-label={t('knowledgeMap.connectionItem', {
                      label: connection.label,
                      fromTitle: fromCard.title,
                      toTitle: toCard.title,
                    })}
                    onClick={() => selectConnection(connection.id)}
                  >
                    <span className="knowledge-map-node-kind">
                      {knowledgeMapOriginLabel(t, connection.origin)}
                    </span>
                    <span className="knowledge-map-node-title">{connection.label}</span>
                    <span className="knowledge-map-node-description">
                      {fromCard.title} → {toCard.title}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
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
                  data-selected={selection?.kind === 'card' && selection.cardId === card.id}
                  aria-pressed={selection?.kind === 'card' && selection.cardId === card.id}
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
