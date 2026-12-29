import type { KnowledgeCard, KnowledgeConnection } from '@abrys/core';

/** Width of one map card in flow units. */
export const KNOWLEDGE_MAP_NODE_WIDTH = 240;
/** Height reserved for one map card in flow units. */
export const KNOWLEDGE_MAP_NODE_HEIGHT = 96;
/** Gap between depth columns in flow units. */
export const KNOWLEDGE_MAP_HORIZONTAL_GAP = 72;
/** Gap between rows in flow units. */
export const KNOWLEDGE_MAP_VERTICAL_GAP = 40;

const STEP_X = KNOWLEDGE_MAP_NODE_WIDTH + KNOWLEDGE_MAP_HORIZONTAL_GAP;
const STEP_Y = KNOWLEDGE_MAP_NODE_HEIGHT + KNOWLEDGE_MAP_VERTICAL_GAP;

export type KnowledgeMapPoint = Readonly<{ x: number; y: number }>;

export type KnowledgeMapViewport = Readonly<{ x: number; y: number; zoom: number }>;

export type KnowledgeMapView =
  | Readonly<{ kind: 'overview' }>
  | Readonly<{ kind: 'focus'; cardId: string }>;

export type KnowledgeMapVisibleGraph = Readonly<{
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
}>;

function cardById(cards: readonly KnowledgeCard[]): ReadonlyMap<string, KnowledgeCard> {
  const map = new Map<string, KnowledgeCard>();
  for (const card of cards) map.set(card.id, card);
  return map;
}

/** A card is a root when it has no parent or its parent is not in the set. */
export function isRootKnowledgeCard(card: KnowledgeCard, byId: ReadonlyMap<string, KnowledgeCard>): boolean {
  return card.parentId === null || !byId.has(card.parentId);
}

/** Depth in the parent chain. A missing parent or a cycle stops the walk. */
export function knowledgeCardDepth(card: KnowledgeCard, byId: ReadonlyMap<string, KnowledgeCard>): number {
  let depth = 0;
  let current: KnowledgeCard | undefined = card;
  const seen = new Set<string>();
  while (current?.parentId !== null && current?.parentId !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = byId.get(current.parentId);
    if (!parent) break;
    depth += 1;
    current = parent;
  }
  return depth;
}

function rectanglesOverlap(left: KnowledgeMapPoint, right: KnowledgeMapPoint): boolean {
  return (
    left.x < right.x + KNOWLEDGE_MAP_NODE_WIDTH &&
    right.x < left.x + KNOWLEDGE_MAP_NODE_WIDTH &&
    left.y < right.y + KNOWLEDGE_MAP_NODE_HEIGHT &&
    right.y < left.y + KNOWLEDGE_MAP_NODE_HEIGHT
  );
}

function isFree(candidate: KnowledgeMapPoint, placed: readonly KnowledgeMapPoint[]): boolean {
  return placed.every((point) => !rectanglesOverlap(candidate, point));
}

/** First free point in a fixed grid scan from the origin. */
function firstFreeGridPoint(placed: readonly KnowledgeMapPoint[]): KnowledgeMapPoint {
  for (let row = 0; row <= 32; row += 1) {
    for (let column = 0; column <= 16; column += 1) {
      const candidate: KnowledgeMapPoint = { x: column * STEP_X, y: row * STEP_Y };
      if (isFree(candidate, placed)) return candidate;
    }
  }
  return { x: 0, y: (placed.length + 1) * STEP_Y };
}

/**
 * First free point near a parent. Candidates move right first, then
 * down and up beside the parent, then to wider columns. The scan is
 * fixed, so the same input always gives the same point.
 */
function firstFreePointNearParent(parent: KnowledgeMapPoint, placed: readonly KnowledgeMapPoint[]): KnowledgeMapPoint {
  for (let step = 0; step <= 24; step += 1) {
    const offsets: readonly KnowledgeMapPoint[] = [
      { x: STEP_X, y: step * STEP_Y },
      { x: STEP_X, y: -step * STEP_Y },
      { x: 2 * STEP_X, y: step * STEP_Y },
      { x: 2 * STEP_X, y: -step * STEP_Y },
      { x: 0, y: step * STEP_Y },
      { x: 0, y: -step * STEP_Y },
      { x: -STEP_X, y: step * STEP_Y },
      { x: -STEP_X, y: -step * STEP_Y },
    ];
    for (const offset of offsets) {
      const candidate: KnowledgeMapPoint = { x: parent.x + offset.x, y: parent.y + offset.y };
      if (isFree(candidate, placed)) return candidate;
    }
  }
  return firstFreeGridPoint(placed);
}

/**
 * Assign a position to every card. Saved positions are kept exactly.
 * Only cards without a saved position get a new point, placed near
 * their parent when the parent has a point. Inputs are not mutated.
 */
export function layoutKnowledgeMap(
  cards: readonly KnowledgeCard[],
  savedPositions: ReadonlyMap<string, KnowledgeMapPoint>,
): ReadonlyMap<string, KnowledgeMapPoint> {
  const byId = cardById(cards);
  const result = new Map<string, KnowledgeMapPoint>();
  for (const card of cards) {
    const saved = savedPositions.get(card.id);
    if (saved) result.set(card.id, { x: saved.x, y: saved.y });
  }
  const pending = cards
    .map((card, index) => ({ card, index }))
    .filter((entry) => !result.has(entry.card.id))
    .sort((left, right) => {
      const depthDifference = knowledgeCardDepth(left.card, byId) - knowledgeCardDepth(right.card, byId);
      return depthDifference !== 0 ? depthDifference : left.index - right.index;
    });
  for (const { card } of pending) {
    const parent = card.parentId !== null ? byId.get(card.parentId) : undefined;
    const parentPoint = parent ? result.get(parent.id) : undefined;
    const placed = [...result.values()];
    const point = parentPoint
      ? firstFreePointNearParent(parentPoint, placed)
      : firstFreeGridPoint(placed);
    result.set(card.id, point);
  }
  return result;
}

/**
 * Cards and connections for one view. Overview shows roots and their
 * direct children. Focus shows a card, its parent, its direct children
 * and the other endpoint of each connection that touches it. A
 * connection is shown only when both endpoints are visible.
 */
export function selectVisibleKnowledgeMap(
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
  view: KnowledgeMapView,
): KnowledgeMapVisibleGraph {
  const byId = cardById(cards);
  let visibleIds: ReadonlySet<string>;
  if (view.kind === 'focus' && byId.has(view.cardId)) {
    const ids = new Set<string>([view.cardId]);
    const focused = byId.get(view.cardId);
    if (focused?.parentId !== null && focused?.parentId !== undefined && byId.has(focused.parentId)) {
      ids.add(focused.parentId);
    }
    for (const card of cards) {
      if (card.parentId === view.cardId) ids.add(card.id);
    }
    for (const connection of connections) {
      if (connection.fromId === view.cardId) ids.add(connection.toId);
      if (connection.toId === view.cardId) ids.add(connection.fromId);
    }
    visibleIds = ids;
  } else {
    visibleIds = new Set(
      cards
        .filter((card) => knowledgeCardDepth(card, byId) <= 1)
        .map((card) => card.id),
    );
  }
  return {
    cards: cards.filter((card) => visibleIds.has(card.id)),
    connections: connections.filter(
      (connection) => visibleIds.has(connection.fromId) && visibleIds.has(connection.toId),
    ),
  };
}

/** Cards whose title, description or alias contains the query. Order is kept. */
export function filterKnowledgeCards(cards: readonly KnowledgeCard[], query: string): readonly KnowledgeCard[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return cards;
  return cards.filter(
    (card) =>
      card.title.toLowerCase().includes(needle) ||
      card.description.toLowerCase().includes(needle) ||
      card.aliases.some((alias) => alias.toLowerCase().includes(needle)),
  );
}

/** Direct child count for every card. */
export function knowledgeChildCounts(cards: readonly KnowledgeCard[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const card of cards) {
    if (card.parentId !== null) counts.set(card.parentId, (counts.get(card.parentId) ?? 0) + 1);
  }
  return counts;
}
