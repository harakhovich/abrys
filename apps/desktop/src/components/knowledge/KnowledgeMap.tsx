import type { KnowledgeCard, KnowledgeConnection, KnowledgeConnectionOrigin, KnowledgeSourceRef } from '@abrys/core';
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  NodeToolbar,
  ReactFlow,
  useReactFlow,
  useViewport,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/style.css';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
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
  knowledgeMapPanOffset,
  restoreKnowledgeMapSelection,
  type KnowledgeMapInspectorTab,
  type KnowledgeMapInspectorEntry,
  restoreKnowledgeMapReturnState,
  type KnowledgeMapReturnState,
  type KnowledgeMapSelection,
} from './knowledgeMapSelection';
import {
  readKnowledgeMapViewport,
  readKnowledgeMapPositions,
  readKnowledgeMapReturnState,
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
  renderSummaryAction?: (card: KnowledgeCard) => ReactNode;
  renderCardActions?: (card: KnowledgeCard, remember: () => void) => ReactNode;
  renderConnectionActions?: (connection: KnowledgeConnection, remember: () => void) => ReactNode;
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
  onOpenCard: (cardId: string) => void;
  onFocusCard: (cardId: string) => void;
  onLocateCard: (cardId: string) => void;
  showActions: boolean;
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
  const { t } = useSession();
  return (
    <>
      {sides.map((side) => <Handle key={side} type="source" id={side} position={side} className="knowledge-map-handle" aria-hidden="true" />)}
      {sides.map((side) => <Handle key={side} type="target" id={side} position={side} className="knowledge-map-handle" aria-hidden="true" />)}
      <NodeToolbar isVisible={selected && data.showActions} position={Position.Top} className="knowledge-map-contextual nopan">
        <Button size="action" data-testid="knowledge-open-card" onClick={() => data.onOpenCard(data.card.id)}>{t('knowledgeMap.openCard')}</Button>
        <Button size="action" variant="ghost" data-testid="knowledge-show-neighborhood" onClick={() => data.onFocusCard(data.card.id)}>{t('knowledgeMap.showNeighborhood')}</Button>
        <Button size="action" variant="ghost" onClick={() => data.onLocateCard(data.card.id)}>{t('knowledgeMap.locate')}</Button>
      </NodeToolbar>
      <button
        type="button"
        className="knowledge-map-node"
        id={`knowledge-node-${data.card.id}`}
        data-testid={`knowledge-node-${data.card.id}`}
        data-kind={data.isRoot ? 'root' : 'child'}
        data-selected={selected}
        aria-pressed={selected}
        onClick={(event) => {
          if (event.detail === 2) data.onOpenCard(data.card.id);
          else data.onSelectCard(data.card.id);
        }}
        onDoubleClick={() => data.onOpenCard(data.card.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && selected) {
            event.preventDefault();
            event.stopPropagation();
            data.onOpenCard(data.card.id);
          }
        }}
      >
        <span className="knowledge-map-node-title">{data.card.title}</span>
        <span className="knowledge-map-node-description">{data.card.description}</span>
        {data.childCount > 0 && <span className="knowledge-map-node-children">{data.childCountLabel}</span>}
      </button>
    </>
  );
}

type ViewportRequest = Readonly<{ cardId: string; center?: boolean }>;

function KnowledgeMapCanvasControls({ target, center, canvas, drawer, onHandled }: {
  target: KnowledgeMapPoint | null;
  center: boolean;
  canvas: RefObject<HTMLDivElement | null>;
  drawer: RefObject<HTMLDivElement | null>;
  onHandled: () => void;
}) {
  const { t } = useSession();
  const flow = useReactFlow<BoardNode, KnowledgeConnectionFlowEdge>();
  const { zoom } = useViewport();
  useEffect(() => {
    if (!target || !canvas.current) return;
    const frame = canvas.current.getBoundingClientRect();
    if (frame.width <= 0 || frame.height <= 0) {
      onHandled();
      return;
    }
    const panel = drawer.current?.getBoundingClientRect();
    const viewport = flow.getViewport();
    const duration = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 240;
    const visible = {
      left: frame.left + 12,
      top: frame.top + 12,
      right: frame.right - 12,
      bottom: frame.bottom - 12,
    };
    if (panel && panel.width > 0) {
      if (panel.top > frame.top + frame.height / 3) visible.bottom = panel.top - 12;
      else visible.right = panel.left - 12;
    }
    const card = {
      left: frame.left + viewport.x + target.x * viewport.zoom,
      top: frame.top + viewport.y + target.y * viewport.zoom,
      right: frame.left + viewport.x + (target.x + KNOWLEDGE_MAP_NODE_WIDTH) * viewport.zoom,
      bottom: frame.top + viewport.y + (target.y + KNOWLEDGE_MAP_NODE_HEIGHT) * viewport.zoom,
    };
    const delta = center
      ? { x: (visible.left + visible.right - card.left - card.right) / 2, y: (visible.top + visible.bottom - card.top - card.bottom) / 2 }
      : knowledgeMapPanOffset(card, visible);
    if (Math.abs(delta.x) > 1 || Math.abs(delta.y) > 1) {
      void flow.setViewport({ x: viewport.x + delta.x, y: viewport.y + delta.y, zoom: viewport.zoom }, { duration });
    }
    onHandled();
  }, [target, center, canvas, drawer, flow, onHandled]);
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
  };
}

export function KnowledgeMap({
  projectId,
  cards,
  connections,
  onSelectCard,
  onSelectConnection,
  renderCardActions,
  renderSummaryAction,
  renderConnectionActions,
  resolveSource,
  onOpenSource,
}: KnowledgeMapProps) {
  const { t } = useSession();
  const [initialReturn] = useState<KnowledgeMapReturnState | null>(() => {
    const saved = readKnowledgeMapReturnState(projectId);
    return saved ? restoreKnowledgeMapReturnState(projectId, cards, connections, saved) : null;
  });
  const [view, setView] = useState<KnowledgeMapView>(() => initialReturn?.view ?? { kind: 'overview' });
  const [selection, setSelection] = useState<KnowledgeMapSelection | null>(() => initialReturn?.selection ?? null);
  const [inspectorOpen, setInspectorOpen] = useState(Boolean(initialReturn?.selection));
  const [activeTab, setActiveTab] = useState<KnowledgeMapInspectorTab>(initialReturn?.activeTab ?? 'content');
  const [history, setHistory] = useState<readonly KnowledgeMapInspectorEntry[]>([]);
  const [pendingFocus, setPendingFocus] = useState<KnowledgeMapSelection | null>(null);
  const section = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [target, setTarget] = useState<ViewportRequest | null>(null);
  const clearTarget = useCallback(() => setTarget(null), []);
  const [searchCardId, setSearchCardId] = useState<string | null>(
    initialReturn?.selection?.kind === 'card' ? initialReturn.selection.cardId : null,
  );
  const [hoverCard, setHoverCard] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const [positions, setPositions] = useState<ReadonlyMap<string, KnowledgeMapPoint>>(() =>
    layoutKnowledgeMap(cards, readKnowledgeMapPositions(projectId)),
  );

  useEffect(() => {
    takeKnowledgeMapReturnState(projectId);
  }, [projectId]);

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
    let frame = 0;
    let attempts = 0;
    function restoreFocus() {
      const element = pendingFocus?.kind === 'card'
        ? document.getElementById(`knowledge-node-${pendingFocus.cardId}`)
        : [...section.current?.querySelectorAll<SVGElement>('.react-flow__edge') ?? []]
          .find((edge) => edge.dataset.id === pendingFocus?.connectionId);
      if (element || attempts >= 8) {
        element?.focus({ preventScroll: true });
        setPendingFocus(null);
        return;
      }
      attempts += 1;
      frame = requestAnimationFrame(restoreFocus);
    }
    restoreFocus();
    return () => cancelAnimationFrame(frame);
  }, [pendingFocus]);

  useEffect(() => {
    if (inspectorOpen && !pendingFocus && !section.current?.contains(document.activeElement)) {
      drawer.current?.querySelector('h3')?.focus({ preventScroll: true });
    }
  }, [inspectorOpen, pendingFocus]);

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

  function applySelection(next: KnowledgeMapSelection, tab: KnowledgeMapInspectorTab = 'content') {
    setSelection(next);
    setActiveTab(tab);
    setPaletteOpen(false);
    onSelectCard?.(next.kind === 'card' ? next.cardId : null);
    onSelectConnection?.(next.kind === 'connection' ? next.connectionId : null);
  }

  function selectCard(cardId: string) {
    if (!byId.has(cardId) || selectedCard?.id === cardId) return;
    applySelection(knowledgeMapCardSelection(cardId));
    setHistory([]);
  }

  function openCard(cardId: string) {
    selectCard(cardId);
    setInspectorOpen(true);
  }

  function navigateToCard(cardId: string) {
    if (!byId.has(cardId) || selectedCard?.id === cardId) return;
    if (selection && inspectorOpen) setHistory((previous) => [...previous, { selection, activeTab }]);
    applySelection(knowledgeMapCardSelection(cardId));
    setSearchCardId(cardId);
    setTarget({ cardId });
    setInspectorOpen(true);
  }

  function goBack() {
    const index = history.findLastIndex((entry) => restoreKnowledgeMapSelection(cards, connections, entry.selection) !== null);
    const previous = history[index];
    if (!previous) return;
    setHistory(history.slice(0, index));
    applySelection(previous.selection, previous.activeTab);
    if (previous.selection.kind === 'card') {
      setSearchCardId(previous.selection.cardId);
      setTarget({ cardId: previous.selection.cardId });
    }
  }

  function selectSearchCard(cardId: string) {
    setPaletteOpen(false);
    if (selectedCard?.id === cardId) {
      setInspectorOpen(true);
      setTarget({ cardId });
      return;
    }
    navigateToCard(cardId);
  }

  function selectConnection(connectionId: string) {
    if (!connections.some((connection) => connection.id === connectionId)) return;
    applySelection(knowledgeMapConnectionSelection(connectionId));
    setHistory([]);
    setInspectorOpen(true);
  }

  function clearSelection() {
    setSelection(null);
    setInspectorOpen(false);
    setHistory([]);
    setPaletteOpen(false);
    onSelectCard?.(null);
    onSelectConnection?.(null);
  }

  function showOverview() {
    clearSelection();
    setView({ kind: 'overview' });
    setSearchCardId(null);
  }

  function closeInspector() {
    setInspectorOpen(false);
    setHistory([]);
    setActiveTab('content');
    setPaletteOpen(false);
    setPendingFocus(selection);
  }

  function rememberView(): KnowledgeMapReturnState {
    const state = {
      projectId, selection, view, activeTab,
      viewport: readKnowledgeMapViewport(projectId) ?? savedViewport,
    };
    saveKnowledgeMapReturnState(projectId, state);
    return state;
  }

  function handleOpenSource(request: KnowledgeSourceOpenRequest) {
    if (!onOpenSource) return;
    onOpenSource({ ...request, returnState: rememberView() });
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
      onOpenCard: openCard,
      onFocusCard: (cardId) => { setSearchCardId(null); setView({ kind: 'focus', cardId }); },
      onLocateCard: (cardId) => setTarget({ cardId, center: true }),
      showActions: !inspectorOpen,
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
      type: 'smoothstep', label: active ? (connection.origin === 'inference' ? `✦ ${connection.label}` : connection.label) : undefined,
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
    <section ref={section} className="knowledge-map" data-testid="knowledge-map" aria-label={t('knowledgeMap.title')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && inspectorOpen) {
          event.stopPropagation();
          closeInspector();
        }
      }}
    >
      <div ref={canvas} className="knowledge-map-canvas" data-testid="knowledge-map-canvas" aria-label={t('knowledgeMap.canvas')}>
        <ReactFlow<BoardNode, KnowledgeConnectionFlowEdge>
          key={projectId}
          nodes={[...sections, ...cardNodes]}
          edges={edges}
          nodeTypes={nodeTypes}
          nodesDraggable
          autoPanOnNodeFocus={false}
          zoomOnDoubleClick={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          fitView={savedViewport === null}
          defaultViewport={savedViewport ?? undefined}
          fitViewOptions={{ padding: 0.2, nodes: cardNodes }}
          minZoom={0.15}
          maxZoom={2}
          onNodeMouseEnter={(_event, node) => { if (node.type === 'knowledge') setHoverCard(node.id); }}
          onNodeMouseLeave={() => setHoverCard(null)}
          onEdgeMouseEnter={(_event, edge) => setHoverEdge(edge.id)}
          onEdgeMouseLeave={() => setHoverEdge(null)}
          onEdgeClick={(_event, edge) => selectConnection(edge.id)}
          onPaneClick={clearSelection}
          onNodeDrag={(_event, node) => setPositions((current) => new Map(current).set(node.id, node.position))}
          onNodeDragStop={(_event, node) => {
            const next = new Map(positions).set(node.id, node.position);
            setPositions(next);
            saveKnowledgeMapPositions(projectId, next);
          }}
          onMoveEnd={(_event, viewport) => saveKnowledgeMapViewport(projectId, viewport)}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--border-strong)" />
          <KnowledgeMapCanvasControls
            target={target ? positions.get(target.cardId) ?? null : null}
            center={target?.center ?? false} canvas={canvas} drawer={drawer} onHandled={clearTarget}
          />
        </ReactFlow>
      </div>
      <div className="knowledge-map-toolbar" onKeyDown={(event) => {
        if (event.key === 'Escape' && paletteOpen) {
          event.stopPropagation();
          setPaletteOpen(false);
        }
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
      {inspectorOpen && (selectedCard || selectedConnection) && <div ref={drawer} className="knowledge-map-details">
        {selectedCard && <CardInspector
          key={selectedCard.id} activeTab={activeTab} onTabChange={setActiveTab}
          card={selectedCard} projectId={projectId} connections={connections} byId={byId}
          resolveSource={resolveSource} onOpenSource={handleOpenSource} onSelectCard={navigateToCard} onClose={closeInspector} onBack={history.length ? goBack : undefined}
          actions={renderCardActions?.(selectedCard, rememberView)} summaryAction={renderSummaryAction?.(selectedCard)}
        />}
        {selectedConnection && <ConnectionInspector
          connection={selectedConnection} projectId={projectId} byId={byId}
          resolveSource={resolveSource} onOpenSource={handleOpenSource} onSelectCard={navigateToCard} onClose={closeInspector} onBack={history.length ? goBack : undefined}
          actions={renderConnectionActions?.(selectedConnection, rememberView)}
        />}
      </div>}
    </section>
  );
}
