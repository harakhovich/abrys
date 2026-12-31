import type { KnowledgeCard, KnowledgeConnection } from '@abrys/core';
import type { ProjectSearchResult } from '../projects/ProjectSearch';
import { filterKnowledgeCards } from './knowledgeMapLayout';
import type { KnowledgeMapSelection } from './knowledgeMapSelection';

export function searchKnowledgeMap(cards: readonly KnowledgeCard[], connections: readonly KnowledgeConnection[], query: string) {
  const matches = filterKnowledgeCards(cards, query);
  const cardIds = new Set(matches.map(({ id }) => id));
  const names = new Map(cards.map(({ id, title }) => [id, title]));
  const needle = query.trim().toLowerCase();
  const results: ProjectSearchResult<KnowledgeMapSelection>[] = matches.map((card) => ({
    id: `knowledge-list-item-${card.id}`, icon: 'file', title: card.title, subtitle: card.description,
    value: { kind: 'card', cardId: card.id },
  }));
  for (const edge of connections) {
    const from = names.get(edge.fromId);
    const to = names.get(edge.toId);
    if (!from || !to) continue;
    const subtitle = `${from} ↔ ${to}`;
    if (![edge.label, edge.explanation, subtitle].some((text) => text.toLowerCase().includes(needle))) continue;
    cardIds.add(edge.fromId);
    cardIds.add(edge.toId);
    results.push({
      id: `knowledge-connection-item-${edge.id}`, icon: 'thread', title: edge.label, subtitle,
      value: { kind: 'connection', connectionId: edge.id },
    });
  }
  return { results, cardIds: needle ? cardIds : undefined };
}

export type NotesSearchMatch = Readonly<{ sectionId: string; query: string }>;

export type NotesSearchSection = Readonly<{ id: string; title: string; paragraphs: readonly string[] }>;

export function searchKnowledgeNotes(sections: readonly NotesSearchSection[], query: string): readonly ProjectSearchResult<NotesSearchMatch>[] {
  const needle = query.trim().toLowerCase();
  return sections.flatMap((section) => {
    const paragraph = section.paragraphs.find((text) => text.toLowerCase().includes(needle));
    if (!paragraph && !section.title.toLowerCase().includes(needle)) return [];
    const start = Math.max(0, (paragraph?.toLowerCase().indexOf(needle) ?? 0) - 25);
    return [{
      id: `knowledge-notes-search-result-${section.id}`, icon: 'file', title: section.title,
      subtitle: (start ? '…' : '') + (paragraph ?? section.paragraphs[0] ?? '').slice(start),
      value: { sectionId: section.id, query: query.trim() },
    }];
  });
}
