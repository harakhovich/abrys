import {
  knowledgeSourceRefKey,
  type KnowledgeClassifiedSourceRef,
  type KnowledgeSourceStateStatus,
} from './sourceState';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeDiscussion,
  KnowledgeSourceRef,
  KnowledgeSummary,
} from './types';

/**
 * Project-scoped visibility projection for Knowledge V1.
 *
 * One pure function decides which stored cards and
 * connections a caller may see. Callers classify message
 * references in one project first. This module reads no
 * database and writes no storage.
 *
 * T10 whole-card rule. A card with any discussion source
 * that is unavailable or has no classification is hidden
 * as a whole. Title, description, and aliases have no
 * field level provenance. A current discussion cannot
 * prove those fields are safe. A hidden card hides every
 * incident connection. Callers classify passage
 * references through the stored material policy. A
 * passage with no classification hides its card.
 *
 * A summary source loss withholds only the summary. The
 * card stays visible. Superseded only sources keep the
 * card visible and mark it stale. A visible descendant
 * of a hidden parent is reparented to the nearest
 * visible ancestor, or to no parent when none remains.
 * This matches the reconcile reparenting policy.
 */

export type KnowledgeVisibilityFreshness = 'fresh' | 'stale';

export type KnowledgeVisibleGraph = Readonly<{
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  cardById: ReadonlyMap<string, KnowledgeCard>;
  connectionById: ReadonlyMap<string, KnowledgeConnection>;
  freshnessById: ReadonlyMap<string, KnowledgeVisibilityFreshness>;
  hiddenCardIds: ReadonlySet<string>;
}>;

function sourceStatus(
  ref: KnowledgeSourceRef,
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): KnowledgeSourceStateStatus {
  return statusByKey.get(knowledgeSourceRefKey(ref)) ?? 'unavailable';
}

function sourceIsWithheld(
  ref: KnowledgeSourceRef,
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): boolean {
  return sourceStatus(ref, statusByKey) === 'unavailable';
}

function sourceIsSuperseded(
  ref: KnowledgeSourceRef,
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): boolean {
  return sourceStatus(ref, statusByKey) === 'superseded';
}

function allSourcesAccessible(
  refs: readonly KnowledgeSourceRef[],
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): boolean {
  return refs.every((ref) => !sourceIsWithheld(ref, statusByKey));
}

function cardIsHidden(
  card: KnowledgeCard,
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): boolean {
  return card.discussions.some((discussion) =>
    discussion.sources.some((ref) => sourceIsWithheld(ref, statusByKey)),
  );
}

function copyDiscussion(discussion: KnowledgeDiscussion): KnowledgeDiscussion {
  return { summary: discussion.summary, sources: [...discussion.sources] };
}

function copySummary(summary: KnowledgeSummary): KnowledgeSummary {
  return {
    markdown: summary.markdown,
    openQuestions: [...summary.openQuestions],
    generatedFromRevision: summary.generatedFromRevision,
    sources: [...summary.sources],
  };
}

function nearestVisibleParentId(
  card: KnowledgeCard,
  cardById: ReadonlyMap<string, KnowledgeCard>,
  visibleIds: ReadonlySet<string>,
): string | null {
  const visited = new Set<string>();
  let cursor = card.parentId;
  while (cursor !== null && !visibleIds.has(cursor) && !visited.has(cursor)) {
    visited.add(cursor);
    cursor = cardById.get(cursor)?.parentId ?? null;
  }
  return cursor !== null && visibleIds.has(cursor) ? cursor : null;
}

function cardFreshness(
  card: KnowledgeCard,
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): KnowledgeVisibilityFreshness {
  const discussionRefs = card.discussions.flatMap((discussion) => discussion.sources);
  const summaryRefs = card.summary ? card.summary.sources : [];
  const stale = [...discussionRefs, ...summaryRefs].some(
    (ref) => sourceIsWithheld(ref, statusByKey) || sourceIsSuperseded(ref, statusByKey),
  );
  return stale ? 'stale' : 'fresh';
}

function projectCard(
  card: KnowledgeCard,
  parentId: string | null,
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): KnowledgeCard {
  const visibleDiscussions = card.discussions
    .filter(
      (discussion) =>
        discussion.sources.length > 0 && allSourcesAccessible(discussion.sources, statusByKey),
    )
    .map(copyDiscussion);
  const includeSummary =
    card.summary !== undefined &&
    card.summary.sources.length > 0 &&
    allSourcesAccessible(card.summary.sources, statusByKey);
  return {
    id: card.id,
    parentId,
    title: card.title,
    description: card.description,
    aliases: [...card.aliases],
    discussions: visibleDiscussions,
    revision: card.revision,
    ...(includeSummary && card.summary ? { summary: copySummary(card.summary) } : {}),
  };
}

/**
 * Collect distinct source references that need
 * classification, in first occurrence order. Callers
 * classify message references and passage references
 * through their own scoped resolvers.
 */
export function collectKnowledgeVisibilityRefs(
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
): KnowledgeSourceRef[] {
  const seen = new Set<string>();
  const refs: KnowledgeSourceRef[] = [];
  const add = (ref: KnowledgeSourceRef): void => {
    const key = knowledgeSourceRefKey(ref);
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };
  for (const card of cards) {
    for (const discussion of card.discussions) {
      for (const ref of discussion.sources) add(ref);
    }
    if (card.summary) {
      for (const ref of card.summary.sources) add(ref);
    }
  }
  for (const connection of connections) {
    for (const ref of connection.fromSources) add(ref);
    for (const ref of connection.toSources) add(ref);
  }
  return refs;
}

export function knowledgeVisibilityStatusByKey(
  classified: readonly KnowledgeClassifiedSourceRef[],
): ReadonlyMap<string, KnowledgeSourceStateStatus> {
  return new Map(classified.map((entry) => [knowledgeSourceRefKey(entry.ref), entry.status]));
}

/**
 * Project one project snapshot to its visible cards
 * and connections. Inputs are not mutated. Hidden
 * cards and incident connections are omitted.
 */
export function projectKnowledgeVisibility(
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
  withheldEvidence: ReadonlySet<string> = new Set(),
): KnowledgeVisibleGraph {
  const cardById = new Map<string, KnowledgeCard>();
  for (const card of cards) cardById.set(card.id, card);
  const hiddenCardIds = new Set<string>();
  for (const card of cards) {
    if (withheldEvidence.has(`card/${card.id}`) || cardIsHidden(card, statusByKey)) hiddenCardIds.add(card.id);
  }
  const visibleIds = new Set<string>();
  for (const card of cards) {
    if (!hiddenCardIds.has(card.id)) visibleIds.add(card.id);
  }
  const projectedCards: KnowledgeCard[] = [];
  const projectedById = new Map<string, KnowledgeCard>();
  const freshnessById = new Map<string, KnowledgeVisibilityFreshness>();
  for (const card of cards) {
    if (hiddenCardIds.has(card.id)) continue;
    const parentId = nearestVisibleParentId(card, cardById, visibleIds);
    const projected = projectCard(card, parentId, statusByKey);
    projectedCards.push(projected);
    projectedById.set(projected.id, projected);
    freshnessById.set(projected.id, cardFreshness(card, statusByKey));
  }
  const projectedConnections: KnowledgeConnection[] = [];
  const projectedConnectionById = new Map<string, KnowledgeConnection>();
  for (const connection of connections) {
    if (!visibleIds.has(connection.fromId) || !visibleIds.has(connection.toId)) continue;
    if (withheldEvidence.has(`connection/${connection.id}`)) continue;
    if (!allSourcesAccessible(connection.fromSources, statusByKey)) continue;
    if (!allSourcesAccessible(connection.toSources, statusByKey)) continue;
    projectedConnections.push(connection);
    projectedConnectionById.set(connection.id, connection);
  }
  return {
    cards: projectedCards,
    connections: projectedConnections,
    cardById: projectedById,
    connectionById: projectedConnectionById,
    freshnessById,
    hiddenCardIds,
  };
}
