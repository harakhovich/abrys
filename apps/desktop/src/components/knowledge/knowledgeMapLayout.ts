import type { KnowledgeCard } from '@abrys/core';

export const KNOWLEDGE_MAP_NODE_WIDTH = 236;
export const KNOWLEDGE_MAP_NODE_HEIGHT = 148;
const GAP = 32;
const SECTION_GAP = 144;
const SECTION_WIDTH = KNOWLEDGE_MAP_NODE_WIDTH * 2 + GAP;

export type KnowledgeMapPoint = Readonly<{ x: number; y: number }>;

export type KnowledgeMapViewport = Readonly<{ x: number; y: number; zoom: number }>;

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

export function knowledgeMapRootId(card: KnowledgeCard, byId: ReadonlyMap<string, KnowledgeCard>): string {
  const visited = new Set<string>();
  let current = card;
  while (current.parentId !== null && !visited.has(current.id)) {
    visited.add(current.id);
    const parent = byId.get(current.parentId);
    if (!parent) return current.id;
    current = parent;
  }
  return current.id;
}

function sectionGroups(cards: readonly KnowledgeCard[], byId: ReadonlyMap<string, KnowledgeCard>) {
  const groups = new Map<string, KnowledgeCard[]>();
  for (const card of cards) {
    const rootId = knowledgeMapRootId(card, byId);
    const group = groups.get(rootId);
    if (group) group.push(card);
    else groups.set(rootId, [card]);
  }
  return groups;
}

/** Preserve existing points and place new cards in a two-column section. */
export function layoutKnowledgeMap(
  cards: readonly KnowledgeCard[],
  savedPositions: ReadonlyMap<string, KnowledgeMapPoint>,
): ReadonlyMap<string, KnowledgeMapPoint> {
  const byId = cardById(cards);
  const groups = sectionGroups(cards, byId);
  const result = new Map(cards.flatMap(({ id }) => {
    const saved = savedPositions.get(id);
    return saved ? [[id, saved] as const] : [];
  }));
  let nextSectionX = 0;
  for (const rootId of groups.keys()) {
    const root = result.get(rootId);
    if (root) nextSectionX = Math.max(nextSectionX, root.x + SECTION_WIDTH + SECTION_GAP);
  }
  for (const [rootId, members] of groups) {
    const ordered = [...members].sort((a, b) => knowledgeCardDepth(a, byId) - knowledgeCardDepth(b, byId));
    const origin = result.get(rootId) ?? { x: nextSectionX, y: 0 };
    if (!result.has(rootId)) nextSectionX += SECTION_WIDTH + SECTION_GAP;
    let slot = 0;
    for (const card of ordered) {
      if (result.has(card.id)) continue;
      let point: KnowledgeMapPoint;
      do {
        point = {
          x: origin.x + (slot % 2) * (KNOWLEDGE_MAP_NODE_WIDTH + GAP),
          y: origin.y + Math.floor(slot / 2) * (KNOWLEDGE_MAP_NODE_HEIGHT + GAP),
        };
        slot += 1;
      } while ([...result.values()].some((position) => rectanglesOverlap(position, point)));
      result.set(card.id, point);
    }
  }
  return result;
}

export function knowledgeMapSections(
  cards: readonly KnowledgeCard[],
  visible: readonly KnowledgeCard[],
  positions: ReadonlyMap<string, KnowledgeMapPoint>,
) {
  const byId = cardById(cards);
  return [...sectionGroups(visible, byId)].flatMap(([rootId, members]) => {
    const points = members.flatMap(({ id }) => {
      const point = positions.get(id);
      return point ? [point] : [];
    });
    const root = byId.get(rootId);
    if (!root || points.length === 0) return [];
    const x = Math.min(...points.map((point) => point.x)) - 24;
    const y = Math.min(...points.map((point) => point.y)) - 52;
    const width = Math.max(...points.map((point) => point.x)) + KNOWLEDGE_MAP_NODE_WIDTH + 24 - x;
    const height = Math.max(...points.map((point) => point.y)) + KNOWLEDGE_MAP_NODE_HEIGHT + 24 - y;
    return [{ rootId, title: root.title, position: { x, y }, width, height }];
  });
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
