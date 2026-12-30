import type { KnowledgeCard, KnowledgeConnection, KnowledgeConnectionOrigin, KnowledgeSourceRef } from '@abrys/core';
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  useReactFlow,
  useViewport,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/style.css';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import {
  filterKnowledgeCards,
  isRootKnowledgeCard,
  knowledgeChildCounts,
  knowledgeMapSections,
  KNOWLEDGE_MAP_NODE_WIDTH,
  KNOWLEDGE_MAP_NODE_HEIGHT,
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
  readKnowledgeMapPositions,
  saveKnowledgeMapPositions,
  saveKnowledgeMapReturnState,
  saveKnowledgeMapViewport,
  takeKnowledgeMapReturnState,
} from './knowledgeMapViewState';
import {
  type KnowledgeSourceOpenRequest,
  type KnowledgeSourceResolution,
} from './knowledgeMapSources';
import { CardInspector, ConnectionInspector } from './KnowledgeMapInspectors';
import './knowledgeMap.css';

/** One request to open a verified source, with the map state to restore. */
export type KnowledgeMapSourceOpenRequest = KnowledgeSourceOpenRequest &
  Readonly<{ returnState: KnowledgeMapReturnState }>;

export type KnowledgeMapProps = Readonly<{
  projectId: string;
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  renderCardActions?: (card: KnowledgeCard) => ReactNode;
  renderConnectionActions?: (connection: KnowledgeConnection) => ReactNode;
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
  onSelectCard: (cardId: string) => void;
}>;

type KnowledgeCardFlowNode = Node<KnowledgeMapNodeData, 'knowledge'>;
type KnowledgeSectionFlowNode = Node<Readonly<{ title: string }>, 'section'>;
type BoardNode = KnowledgeCardFlowNode | KnowledgeSectionFlowNode;
type KnowledgeConnectionFlowEdge = Edge<Readonly<{ origin: KnowledgeConnectionOrigin }>, 'smoothstep'>;

const sides = [Position.Left, Position.Right, Position.Top, Position.Bottom] as const;
const nodeTypes: NodeTypes = { knowledge: KnowledgeCardNode, section: KnowledgeSectionNode };

function KnowledgeSectionNode({ data }: NodeProps<KnowledgeSectionFlowNode>) {
  return <div className="knowledge-board-section" aria-hidden="true">{data.title}</div>;
}

function KnowledgeCardNode({ data, selected }: NodeProps<KnowledgeCardFlowNode>) {
  return (
    <>
      {sides.map((side) => <Handle key={side} type="source" id={side} position={side} className="knowledge-map-handle" aria-hidden="true" />)}
      {sides.map((side) => <Handle key={side} type="target" id={side} position={side} className="knowledge-map-handle" aria-hidden="true" />)}
      <button
        type="button"
        className="knowledge-map-node"
        data-testid={`knowledge-node-${data.card.id}`}
        data-kind={data.isRoot ? 'root' : 'child'}
        data-selected={selected}
        aria-pressed={selected}
        onClick={() => data.onSelectCard(data.card.id)}
      >
        <span className="knowledge-map-node-title">{data.card.title}</span>
        <span className="knowledge-map-node-description">{data.card.description}</span>
        {data.childCount > 0 && <span className="knowledge-map-node-children">{data.childCountLabel}</span>}
      </button>
    </>
  );
}

function KnowledgeMapCanvasControls({ target, onCentered }: {
  target: KnowledgeMapPoint | null;
  onCentered: () => void;
}) {
  const { t } = useSession();
  const flow = useReactFlow<BoardNode, KnowledgeConnectionFlowEdge>();
  const { zoom } = useViewport();
  useEffect(() => {
    if (!target) return;
    const wide = window.matchMedia?.('(min-width: 1000px)').matches;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    void flow.setCenter(
      target.x + KNOWLEDGE_MAP_NODE_WIDTH / 2 + (wide ? 150 : 0),
      target.y + KNOWLEDGE_MAP_NODE_HEIGHT / 2,
      { zoom: 1, duration: reduceMotion ? 0 : 300 },
    );
    onCentered();
  }, [target, flow, onCentered]);
  return (
    <div className="knowledge-map-canvas-controls">
      <Button variant="ghost" data-testid="knowledge-zoom-out" aria-label={t('knowledgeMap.zoomOut')} title={t('knowledgeMap.zoomOut')} onClick={() => void flow.zoomOut()}>−</Button>
      <output>{Math.round(zoom * 100)}%</output>
      <Button variant="ghost" data-testid="knowledge-zoom-in" aria-label={t('knowledgeMap.zoomIn')} title={t('knowledgeMap.zoomIn')} onClick={() => void flow.zoomIn()}>+</Button>
      <Button variant="ghost" data-testid="knowledge-fit-view" aria-label={t('knowledgeMap.fitView')} title={t('knowledgeMap.fitView')}
        onClick={() => void flow.fitView({ nodes: flow.getNodes().filter(({ type }) => type === 'knowledge'), padding: 0.2, duration: 250 })}>⤢</Button>
    </div>
  );
}

function edgeStyle(origin: KnowledgeConnectionOrigin, selected: boolean): CSSProperties {
  return {
    stroke: selected ? 'var(--accent)' : 'var(--fg-secondary)',
    strokeWidth: selected ? 2.5 : 1.5,
    opacity: selected ? 1 : 0.45,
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
  renderCardActions,
  renderConnectionActions,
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
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(Boolean(initialReturn?.selection));
  const [target, setTarget] = useState<string | null>(null);
  const [searchCardId, setSearchCardId] = useState<string | null>(null);
  const [hoverCard, setHoverCard] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const [positions, setPositions] = useState<ReadonlyMap<string, KnowledgeMapPoint>>(() =>
    layoutKnowledgeMap(cards, readKnowledgeMapPositions(projectId)),
  );

  useEffect(() => {
    function openSearch(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
        search.current?.focus();
      }
    }
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, []);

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
  const visible = useMemo(() => {
    const graph = selectVisibleKnowledgeMap(cards, connections, view);
    const found = cards.find(({ id }) => id === searchCardId);
    if (!found || graph.cards.some(({ id }) => id === found.id)) return graph;
    const shown = [...graph.cards, found];
    const ids = new Set(shown.map(({ id }) => id));
    return { cards: shown, connections: connections.filter(({ fromId, toId }) => ids.has(fromId) && ids.has(toId)) };
  }, [cards, connections, view, searchCardId]);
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
    setPaletteOpen(false);
    onSelectCard?.(cardId);
    onSelectConnection?.(null);
  }

  function selectSearchCard(cardId: string) {
    setSearchCardId(cardId);
    setTarget(cardId);
    selectCard(cardId);
  }

  function selectConnection(connectionId: string) {
    if (!connections.some((connection) => connection.id === connectionId)) return;
    setSelection(knowledgeMapConnectionSelection(connectionId));
    setPaletteOpen(false);
    onSelectCard?.(null);
    onSelectConnection?.(connectionId);
  }

  function showOverview() {
    setSelection(null);
    setView({ kind: 'overview' });
    setSearchCardId(null);
    onSelectCard?.(null);
    onSelectConnection?.(null);
  }

  function closeInspector() {
    const target = knowledgeMapFocusTarget(selection);
    setSelection(null);
    onSelectCard?.(null);
    onSelectConnection?.(null);
    if (target) {
      setPaletteOpen(true);
      setPendingFocus(knowledgeMapFocusTestId(target));
    }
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

  const matchingIds = new Set(listed.map(({ id }) => id));
  const cardNodes: KnowledgeCardFlowNode[] = visible.cards.map((card) => ({
    id: card.id,
    type: 'knowledge',
    zIndex: 2,
    position: positions.get(card.id) ?? { x: 0, y: 0 },
    data: {
      card,
      isRoot: isRootKnowledgeCard(card, byId),
      childCount: childCounts.get(card.id) ?? 0,
      childCountLabel:
        childCounts.get(card.id) === 1
          ? t('knowledgeMap.childCountOne')
          : t('knowledgeMap.childCount', { count: childCounts.get(card.id) ?? 0 }),
      onSelectCard: selectCard,
    },
    selected: selection?.kind === 'card' && selection.cardId === card.id,
    className: (paletteOpen && query.trim() ? !matchingIds.has(card.id) : relatedIds && !relatedIds.has(card.id))
      ? 'knowledge-map-node-dimmed' : undefined,
    draggable: true,
    selectable: true,
  }));

  const sections: KnowledgeSectionFlowNode[] = knowledgeMapSections(cards, visible.cards, positions).map((section) => ({
    id: `section/${section.rootId}`, type: 'section', data: { title: section.title },
    position: section.position, width: section.width, height: section.height,
    draggable: false, selectable: false, focusable: false, zIndex: -1,
    style: { pointerEvents: 'none' },
  }));
  const edges: KnowledgeConnectionFlowEdge[] = visible.connections.map((connection) => {
    const active = hoverEdge === connection.id || hoverCard === connection.fromId || hoverCard === connection.toId ||
      (selection?.kind === 'connection' && selection.connectionId === connection.id) ||
      (selection?.kind === 'card' && [connection.fromId, connection.toId].includes(selection.cardId));
    const from = positions.get(connection.fromId);
    const to = positions.get(connection.toId);
    const dx = (to?.x ?? 0) - (from?.x ?? 0);
    const dy = (to?.y ?? 0) - (from?.y ?? 0);
    const [sourceHandle, targetHandle] = Math.abs(dx) >= Math.abs(dy)
      ? dx >= 0 ? [Position.Right, Position.Left] : [Position.Left, Position.Right]
      : dy >= 0 ? [Position.Bottom, Position.Top] : [Position.Top, Position.Bottom];
    return {
      id: connection.id, source: connection.fromId, target: connection.toId, sourceHandle, targetHandle,
      type: 'smoothstep', label: active ? connection.label : undefined,
      data: { origin: connection.origin }, selected: selection?.kind === 'connection' && selection.connectionId === connection.id,
      reconnectable: false, deletable: false, interactionWidth: 20,
      style: edgeStyle(connection.origin, active),
      labelStyle: { fill: 'var(--fg-primary)', fontSize: 12 },
      labelBgStyle: { fill: 'var(--bg-elevated)' },
      labelBgBorderRadius: 8,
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
      <div className="knowledge-map-canvas" data-testid="knowledge-map-canvas" aria-label={t('knowledgeMap.canvas')}>
        <ReactFlow<BoardNode, KnowledgeConnectionFlowEdge>
          key={projectId}
          nodes={[...sections, ...cardNodes]}
          edges={edges}
          nodeTypes={nodeTypes}
          nodesDraggable
          nodesConnectable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          fitView={savedViewport === null}
          defaultViewport={savedViewport ?? undefined}
          fitViewOptions={{ padding: 0.2, nodes: cardNodes }}
          minZoom={0.15}
          maxZoom={2}
          onNodeClick={(_event, node) => { if (node.type === 'knowledge') selectCard(node.id); }}
          onNodeMouseEnter={(_event, node) => { if (node.type === 'knowledge') setHoverCard(node.id); }}
          onNodeMouseLeave={() => setHoverCard(null)}
          onEdgeMouseEnter={(_event, edge) => setHoverEdge(edge.id)}
          onEdgeMouseLeave={() => setHoverEdge(null)}
          onEdgeClick={(_event, edge) => selectConnection(edge.id)}
          onPaneClick={() => {
            setSelection(null);
            setPaletteOpen(false);
            onSelectCard?.(null);
            onSelectConnection?.(null);
          }}
          onNodeDrag={(_event, node) => setPositions((current) => new Map(current).set(node.id, node.position))}
          onNodeDragStop={(_event, node) => {
            const next = new Map(positions).set(node.id, node.position);
            setPositions(next);
            saveKnowledgeMapPositions(projectId, next);
          }}
          onMoveEnd={(_event, viewport) => saveKnowledgeMapViewport(projectId, viewport)}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--border-strong)" />
          <KnowledgeMapCanvasControls target={target ? positions.get(target) ?? null : null} onCentered={() => setTarget(null)} />
        </ReactFlow>
      </div>
      <div className="knowledge-map-toolbar" onKeyDown={(event) => {
        if (event.key === 'Escape') setPaletteOpen(false);
      }}>
        <div className="knowledge-map-bar">
          <span className="knowledge-map-status" data-testid="knowledge-map-status">
            {focusedCard ? t('knowledgeMap.focused', { title: focusedCard.title }) : t('knowledgeMap.overview')}
          </span>
          {view.kind === 'focus' && <Button variant="ghost" data-testid="knowledge-show-overview" onClick={showOverview}>
            ← {t('knowledgeMap.showOverview')}
          </Button>}
          <input ref={search} type="search" className="knowledge-map-search" data-testid="knowledge-search"
            aria-label={t('knowledgeMap.search')} aria-expanded={paletteOpen} aria-controls="knowledge-board-results"
            placeholder={t('knowledgeMap.searchPlaceholder')} value={query} onFocus={() => setPaletteOpen(true)}
            onChange={(event) => { setQuery(event.target.value); setPaletteOpen(true); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && listed[0]) { event.preventDefault(); selectSearchCard(listed[0].id); }
            }}
          />
          <Button variant="ghost" aria-label={t('knowledgeMap.list')} aria-expanded={paletteOpen}
            data-testid="knowledge-palette-toggle" onClick={() => setPaletteOpen((open) => !open)}>⌘K</Button>
          {query && <Button variant="ghost" data-testid="knowledge-search-clear" onClick={() => {
            setQuery('');
            search.current?.focus();
          }}>{t('knowledgeMap.clearSearch')}</Button>}
        </div>
        <div id="knowledge-board-results" className="knowledge-map-palette" hidden={!paletteOpen}>
          <div aria-label={t('knowledgeMap.list')}>
            {!listed.length && <p data-testid="knowledge-map-no-results">{t('knowledgeMap.noResults')}</p>}
            {listed.map((card) => <button key={card.id} type="button" className="knowledge-map-result"
              data-testid={`knowledge-list-item-${card.id}`}
              data-selected={selection?.kind === 'card' && selection.cardId === card.id}
              aria-pressed={selection?.kind === 'card' && selection.cardId === card.id}
              onClick={() => selectSearchCard(card.id)}>
              <strong>{card.title}</strong><span>{card.description}</span>
            </button>)}
          </div>
          {!query.trim() && visible.connections.length > 0 && <div aria-label={t('knowledgeMap.connectionsList')}>
            {visible.connections.map((connection) => <button key={connection.id} type="button" className="knowledge-map-result"
              data-testid={`knowledge-connection-item-${connection.id}`}
              data-selected={selection?.kind === 'connection' && selection.connectionId === connection.id}
              aria-pressed={selection?.kind === 'connection' && selection.connectionId === connection.id}
              onClick={() => selectConnection(connection.id)}>
              <strong>{connection.label}</strong>
              <span>{byId.get(connection.fromId)?.title} · {byId.get(connection.toId)?.title}</span>
            </button>)}
          </div>}
        </div>
      </div>
      {(selectedCard || selectedConnection) && <div className="knowledge-map-details">
        {selectedCard && <CardInspector
          onShowNeighborhood={() => { setSearchCardId(null); setView({ kind: 'focus', cardId: selectedCard.id }); }}
          card={selectedCard} projectId={projectId} connections={connections} byId={byId}
          resolveSource={resolveSource} onOpenSource={handleOpenSource} onSelectCard={selectCard} onClose={closeInspector}
          actions={renderCardActions?.(selectedCard)}
        />}
        {selectedConnection && <ConnectionInspector
          connection={selectedConnection} projectId={projectId} byId={byId}
          resolveSource={resolveSource} onOpenSource={handleOpenSource} onSelectCard={selectCard} onClose={closeInspector}
          actions={renderConnectionActions?.(selectedConnection)}
        />}
      </div>}
    </section>
  );
}
