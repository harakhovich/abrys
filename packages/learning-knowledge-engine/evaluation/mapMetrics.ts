import type { KnowledgeCard, KnowledgeConnection } from '@abrys/core';

export function summarizeMap(
  cards: readonly Pick<KnowledgeCard, 'id' | 'parentId' | 'title'>[],
  connections: readonly Pick<KnowledgeConnection, 'fromId' | 'toId' | 'origin' | 'fromSources' | 'toSources'>[],
) {
  const adjacency = new Map(cards.map(({ id }) => [id, new Set<string>()]));
  const connect = (from: string, to: string) => {
    const fromNeighbors = adjacency.get(from);
    const toNeighbors = adjacency.get(to);
    if (!fromNeighbors || !toNeighbors) return;
    fromNeighbors.add(to);
    toNeighbors.add(from);
  };
  const concepts = new Map<string, string[]>();
  for (const { id, parentId, title } of cards) {
    if (parentId) connect(parentId, id);
    const name = title.trim().toLowerCase().replace(/\s+/gu, ' ');
    concepts.set(name, [...(concepts.get(name) ?? []), id]);
  }
  for (const { fromId, toId } of connections) connect(fromId, toId);
  const remaining = new Set(adjacency.keys());
  const components: string[][] = [];
  for (const root of remaining) {
    remaining.delete(root);
    const members = [root];
    for (const id of members) {
      for (const next of adjacency.get(id) ?? []) {
        if (remaining.delete(next)) members.push(next);
      }
    }
    components.push(members);
  }
  return {
    cards: cards.length,
    roots: cards.filter(({ parentId }) => parentId === null).length,
    connections: connections.length,
    inferredConnections: connections.filter(({ origin }) => origin === 'inference').length,
    disconnectedComponents: components.length,
    components,
    duplicateTitleCandidates: [...concepts.entries()].filter(([, ids]) => ids.length > 1),
    connectionsMissingRequiredEvidence: connections.filter(({ origin, fromSources, toSources }) => origin === 'inference'
      ? !fromSources.length || !toSources.length : !fromSources.length && !toSources.length).length,
  };
}
