import type { KnowledgeCard, KnowledgeConnection } from '@abrys/core';
import { describe, expect, it } from 'vitest';
import {
  filterKnowledgeCards,
  KNOWLEDGE_MAP_NODE_HEIGHT,
  KNOWLEDGE_MAP_NODE_WIDTH,
  layoutKnowledgeMap,
  knowledgeMapSections,
  selectVisibleKnowledgeMap,
  type KnowledgeMapPoint,
} from './knowledgeMapLayout';

function card(id: string, parentId: string | null): KnowledgeCard {
  return { id, parentId, title: id, description: `${id} description`, aliases: [], discussions: [], revision: 1 };
}

function connection(id: string, fromId: string, toId: string): KnowledgeConnection {
  return {
    id, fromId, toId, directed: false, label: id, explanation: `${id} explanation`,
    origin: 'inference', fromSources: [], toSources: [], revision: 1,
  };
}

const baseCards: readonly KnowledgeCard[] = [
  card('people', null),
  card('scheduling', null),
  card('performance', 'people'),
  card('intervention', 'people'),
  card('release', 'scheduling'),
  card('tenure', 'performance'),
];

const baseConnections: readonly KnowledgeConnection[] = [
  connection('incident', 'performance', 'intervention'),
  connection('release-link', 'performance', 'release'),
  connection('tenure-link', 'tenure', 'performance'),
];

function overlaps(left: KnowledgeMapPoint, right: KnowledgeMapPoint): boolean {
  return (
    left.x < right.x + KNOWLEDGE_MAP_NODE_WIDTH &&
    right.x < left.x + KNOWLEDGE_MAP_NODE_WIDTH &&
    left.y < right.y + KNOWLEDGE_MAP_NODE_HEIGHT &&
    right.y < left.y + KNOWLEDGE_MAP_NODE_HEIGHT
  );
}

function expectNoOverlaps(positions: ReadonlyMap<string, KnowledgeMapPoint>): void {
  const points = [...positions.values()];
  for (let left = 0; left < points.length; left += 1) {
    for (let right = left + 1; right < points.length; right += 1) {
      expect(overlaps(points[left]!, points[right]!)).toBe(false);
    }
  }
}

describe('layoutKnowledgeMap', () => {
  it('is deterministic and places every card without overlap', () => {
    const first = layoutKnowledgeMap(baseCards, new Map());
    const second = layoutKnowledgeMap(baseCards, new Map());
    expect(first).toEqual(second);
    expect(first.size).toBe(baseCards.length);
    expectNoOverlaps(first);
  });

  it('packs root sections with room for their child cards', () => {
    const positions = layoutKnowledgeMap(baseCards, new Map());
    const sections = knowledgeMapSections(baseCards, baseCards, positions);
    const [left, right] = sections;
    expect(left?.rootId).toBe('people');
    expect(right?.rootId).toBe('scheduling');
    if (!left || !right) throw new Error('Expected two sections.');
    expect(left.position.x + left.width).toBeLessThan(right.position.x);
    expect(left.height).toBeGreaterThan(KNOWLEDGE_MAP_NODE_HEIGHT * 2);
    expectNoOverlaps(positions);
  });

  it('keeps saved positions and places a new child near its parent (A10)', () => {
    const before = layoutKnowledgeMap(baseCards, new Map());
    const added = card('follow-up', 'performance');
    const after = layoutKnowledgeMap([...baseCards, added], before);
    for (const [id, point] of before) {
      expect(after.get(id)).toEqual(point);
    }
    const parent = before.get('performance')!;
    const placed = after.get('follow-up')!;
    expect(Math.abs(placed.x - parent.x)).toBeLessThanOrEqual(KNOWLEDGE_MAP_NODE_WIDTH + 32);
    expect(Math.abs(placed.y - parent.y)).toBeLessThanOrEqual(3 * (KNOWLEDGE_MAP_NODE_HEIGHT + 40));
    expectNoOverlaps(after);
  });

  it('keeps distant positions when a new root is added', () => {
    const before = layoutKnowledgeMap(baseCards, new Map());
    const after = layoutKnowledgeMap([...baseCards, card('other-root', null)], before);
    for (const [id, point] of before) {
      expect(after.get(id)).toEqual(point);
    }
    expectNoOverlaps(after);
  });

  it('does not mutate the saved positions', () => {
    const saved = new Map<string, KnowledgeMapPoint>([['people', { x: 10, y: 20 }]]);
    const result = layoutKnowledgeMap(baseCards, saved);
    expect(saved.size).toBe(1);
    expect(result.get('people')).toEqual({ x: 10, y: 20 });
    expectNoOverlaps(result);
  });

  it('places a card with a missing parent on the grid without throwing', () => {
    const result = layoutKnowledgeMap([card('orphan', 'missing')], new Map());
    expect(result.get('orphan')).toEqual({ x: 0, y: 0 });
  });
});

describe('selectVisibleKnowledgeMap', () => {
  it('overview shows roots and direct children with their real connections', () => {
    const visible = selectVisibleKnowledgeMap(baseCards, baseConnections, { kind: 'overview' });
    expect(visible.cards.map((entry) => entry.id)).toEqual(['people', 'scheduling', 'performance', 'intervention', 'release']);
    expect(visible.connections.map((entry) => entry.id)).toEqual(['incident', 'release-link']);
  });

  it('focus shows the card, parent, children and connection neighbors', () => {
    const visible = selectVisibleKnowledgeMap(baseCards, baseConnections, { kind: 'focus', cardId: 'performance' });
    expect(visible.cards.map((entry) => entry.id)).toEqual(['people', 'performance', 'intervention', 'release', 'tenure']);
    expect(visible.connections.map((entry) => entry.id)).toEqual(['incident', 'release-link', 'tenure-link']);
  });

  it('focus on a missing card falls back to overview', () => {
    const visible = selectVisibleKnowledgeMap(baseCards, baseConnections, { kind: 'focus', cardId: 'missing' });
    expect(visible.cards.map((entry) => entry.id)).toEqual(['people', 'scheduling', 'performance', 'intervention', 'release']);
  });
});

describe('filterKnowledgeCards', () => {
  it('matches title, description and aliases case-insensitively', () => {
    const cards: readonly KnowledgeCard[] = [
      { ...card('a', null), aliases: ['Flag event'] },
      card('b', null),
    ];
    expect(filterKnowledgeCards(cards, 'flag').map((entry) => entry.id)).toEqual(['a']);
    expect(filterKnowledgeCards(cards, 'B DESCRIPTION').map((entry) => entry.id)).toEqual(['b']);
    expect(filterKnowledgeCards(cards, '  ')).toEqual(cards);
    expect(filterKnowledgeCards(cards, 'no match')).toEqual([]);
  });
});
