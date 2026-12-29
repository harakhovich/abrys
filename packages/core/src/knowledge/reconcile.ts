import {
  knowledgeSourceRefKey,
  type KnowledgeClassifiedSourceRef,
  type KnowledgeSourceClassification,
} from './sourceState';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeNote,
  KnowledgeScope,
  KnowledgeSourceRef,
} from './types';

/**
 * Pure reconcile plan for Knowledge V1, task T10a.
 *
 * This module writes no storage. It calls no provider.
 * It reads no database. The caller supplies current
 * card, connection, and note DTOs. The caller supplies
 * classified refs from the scoped source-state reader.
 * The caller supplies a classification map for old
 * material refs. This module builds no material
 * policy. A ref with no classification is
 * unavailable. This conservative choice withholds
 * published content until a later run classifies it.
 *
 * Superseded means access still permits publication.
 * It marks work stale. Unavailable means access was
 * lost. It purges summaries and note sections.
 * A dependency removed by an earlier sweep is stale
 * when every citation stays accessible. It is not
 * purged again. A checkpoint change that only adds source keys is
 * an ordinary append. It invalidates no work.
 */

export type KnowledgeStreamCheckpointChange = Readonly<{
  streamKey: string;
  previousSourceVersions: Readonly<Record<string, string>>;
  nextSourceVersions: Readonly<Record<string, string>>;
}>;

export type KnowledgeReconcilePlanInput = Readonly<{
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
  notes: readonly KnowledgeNote[];
  classifiedRefs: readonly KnowledgeClassifiedSourceRef[];
  materialClassifications?: Readonly<Record<string, KnowledgeSourceClassification>>;
  checkpointChanges: readonly KnowledgeStreamCheckpointChange[];
}>;

export type KnowledgeInvalidationReason =
  | 'source-superseded'
  | 'source-unavailable'
  | 'source-unclassified'
  | 'citation-superseded'
  | 'citation-unavailable'
  | 'citation-unclassified'
  | 'card-superseded'
  | 'card-unavailable'
  | 'connection-superseded'
  | 'connection-unavailable'
  | 'dependency-missing'
  | 'summary-source-superseded'
  | 'summary-source-unavailable'
  | 'summary-source-unclassified'
  | 'discussion-superseded'
  | 'discussion-unavailable';

export type KnowledgeInvalidatedDiscussion = Readonly<{
  cardId: string;
  discussionIndex: number;
  reasons: readonly KnowledgeInvalidationReason[];
  refs: readonly KnowledgeSourceRef[];
}>;

export type KnowledgeInvalidatedConnection = Readonly<{
  connectionId: string;
  reasons: readonly KnowledgeInvalidationReason[];
  refs: readonly KnowledgeSourceRef[];
}>;

export type KnowledgeCardRevisionEntry = Readonly<{
  cardId: string;
  reasons: readonly KnowledgeInvalidationReason[];
}>;

export type KnowledgeSummaryEntry = Readonly<{
  cardId: string;
  reasons: readonly KnowledgeInvalidationReason[];
}>;

export type KnowledgeSectionEntry = Readonly<{
  scope: KnowledgeScope;
  sectionId: string;
  reasons: readonly KnowledgeInvalidationReason[];
  refs: readonly KnowledgeSourceRef[];
}>;

export type KnowledgeReconcilePlan = Readonly<{
  invalidatedDiscussions: readonly KnowledgeInvalidatedDiscussion[];
  invalidatedConnections: readonly KnowledgeInvalidatedConnection[];
  cardsNeedingRevision: readonly KnowledgeCardRevisionEntry[];
  staleSummaries: readonly KnowledgeSummaryEntry[];
  purgedSummaries: readonly KnowledgeSummaryEntry[];
  staleSections: readonly KnowledgeSectionEntry[];
  purgedSections: readonly KnowledgeSectionEntry[];
  appendOnlyStreamKeys: readonly string[];
  changedStreamKeys: readonly string[];
  unchangedStreamKeys: readonly string[];
}>;

type PlanClassification = Readonly<{
  status: KnowledgeSourceClassification['status'];
  reason: KnowledgeSourceClassification['reason'] | 'unclassified';
}>;

const UNCLASSIFIED: PlanClassification = { status: 'unavailable', reason: 'unclassified' };

function statusRank(status: PlanClassification['status']): number {
  return status === 'unavailable' ? 2 : status === 'superseded' ? 1 : 0;
}

function reasonFor(
  prefix: 'source' | 'citation' | 'summary-source',
  classification: PlanClassification,
): KnowledgeInvalidationReason {
  if (classification.status === 'superseded') {
    return `${prefix}-superseded` as KnowledgeInvalidationReason;
  }
  if (classification.reason === 'unclassified') {
    return `${prefix}-unclassified` as KnowledgeInvalidationReason;
  }
  return `${prefix}-unavailable` as KnowledgeInvalidationReason;
}

function addReason(
  reasons: KnowledgeInvalidationReason[],
  reason: KnowledgeInvalidationReason,
): void {
  if (!reasons.includes(reason)) reasons.push(reason);
}

function copyScope(scope: KnowledgeScope): KnowledgeScope {
  return scope.kind === 'project' ? { kind: 'project' } : { kind: 'card', cardId: scope.cardId };
}

function requireArray(value: unknown, name: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`Knowledge reconcile ${name} are required.`);
  return value;
}

function checkpointKind(
  change: KnowledgeStreamCheckpointChange,
): 'append' | 'changed' | 'unchanged' {
  const previous = change.previousSourceVersions;
  const next = change.nextSourceVersions;
  const previousKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);
  if (
    previousKeys.length === nextKeys.length &&
    previousKeys.every((key) => next[key] === previous[key])
  ) {
    return 'unchanged';
  }
  if (
    previousKeys.every((key) => next[key] === previous[key]) &&
    nextKeys.length > previousKeys.length
  ) {
    return 'append';
  }
  return 'changed';
}

export function buildKnowledgeReconcilePlan(
  input: KnowledgeReconcilePlanInput,
): KnowledgeReconcilePlan {
  if (!input || typeof input !== 'object')
    throw new Error('Knowledge reconcile input is required.');
  const cards = requireArray(input.cards, 'cards') as readonly KnowledgeCard[];
  const connections = requireArray(
    input.connections,
    'connections',
  ) as readonly KnowledgeConnection[];
  const notes = requireArray(input.notes, 'notes') as readonly KnowledgeNote[];
  const classifiedRefs = requireArray(
    input.classifiedRefs,
    'classifiedRefs',
  ) as readonly KnowledgeClassifiedSourceRef[];
  const checkpointChanges = requireArray(
    input.checkpointChanges,
    'checkpointChanges',
  ) as readonly KnowledgeStreamCheckpointChange[];
  if (
    input.materialClassifications !== undefined &&
    (typeof input.materialClassifications !== 'object' ||
      input.materialClassifications === null ||
      Array.isArray(input.materialClassifications))
  ) {
    throw new Error('Knowledge reconcile material classifications are invalid.');
  }
  const materialClassifications = input.materialClassifications ?? {};

  const cardById = new Map<string, KnowledgeCard>();
  for (const card of cards) {
    if (!card || typeof card.id !== 'string' || cardById.has(card.id)) {
      throw new Error('Knowledge reconcile cards must have unique IDs.');
    }
    cardById.set(card.id, card);
  }
  const connectionById = new Map<string, KnowledgeConnection>();
  for (const connection of connections) {
    if (!connection || typeof connection.id !== 'string' || connectionById.has(connection.id)) {
      throw new Error('Knowledge reconcile connections must have unique IDs.');
    }
    connectionById.set(connection.id, connection);
  }

  const byRefKey = new Map<string, PlanClassification>();
  for (const classified of classifiedRefs) {
    if (!classified || typeof classified !== 'object' || !classified.ref) {
      throw new Error('Knowledge reconcile classified ref is invalid.');
    }
    const key = knowledgeSourceRefKey(classified.ref);
    const existing = byRefKey.get(key);
    if (!existing || statusRank(classified.status) > statusRank(existing.status)) {
      byRefKey.set(key, classified);
    }
  }

  const classify = (ref: KnowledgeSourceRef): PlanClassification => {
    const key = knowledgeSourceRefKey(ref);
    const fromReader = byRefKey.get(key);
    if (fromReader) return fromReader;
    if (ref.kind === 'passage') {
      const fromMaterial = materialClassifications[key];
      if (fromMaterial) return fromMaterial;
    }
    return UNCLASSIFIED;
  };

  const invalidatedDiscussions: KnowledgeInvalidatedDiscussion[] = [];
  const cardsNeedingRevision: KnowledgeCardRevisionEntry[] = [];
  const cardState = new Map<string, { superseded: boolean; unavailable: boolean }>();
  for (const card of cards) {
    const reasons: KnowledgeInvalidationReason[] = [];
    let superseded = false;
    let unavailable = false;
    card.discussions.forEach((discussion, discussionIndex) => {
      const refs: KnowledgeSourceRef[] = [];
      const seen = new Set<string>();
      const discussionReasons: KnowledgeInvalidationReason[] = [];
      for (const ref of discussion.sources) {
        const classification = classify(ref);
        if (classification.status === 'current') continue;
        const key = knowledgeSourceRefKey(ref);
        if (!seen.has(key)) {
          seen.add(key);
          refs.push(ref);
        }
        addReason(discussionReasons, reasonFor('source', classification));
        if (classification.status === 'superseded') superseded = true;
        else unavailable = true;
      }
      if (refs.length > 0) {
        invalidatedDiscussions.push({
          cardId: card.id,
          discussionIndex,
          reasons: discussionReasons,
          refs,
        });
        for (const reason of discussionReasons) addReason(reasons, reason);
      }
    });
    if (reasons.length > 0) cardsNeedingRevision.push({ cardId: card.id, reasons });
    cardState.set(card.id, { superseded, unavailable });
  }

  const invalidatedConnections: KnowledgeInvalidatedConnection[] = [];
  const connectionState = new Map<string, { superseded: boolean; unavailable: boolean }>();
  for (const connection of connections) {
    const refs: KnowledgeSourceRef[] = [];
    const seen = new Set<string>();
    const reasons: KnowledgeInvalidationReason[] = [];
    let superseded = false;
    let unavailable = false;
    for (const ref of [...connection.fromSources, ...connection.toSources]) {
      const classification = classify(ref);
      if (classification.status === 'current') continue;
      const key = knowledgeSourceRefKey(ref);
      if (!seen.has(key)) {
        seen.add(key);
        refs.push(ref);
      }
      addReason(reasons, reasonFor('source', classification));
      if (classification.status === 'superseded') superseded = true;
      else unavailable = true;
    }
    if (refs.length > 0)
      invalidatedConnections.push({ connectionId: connection.id, reasons, refs });
    connectionState.set(connection.id, { superseded, unavailable });
  }

  const staleSummaries: KnowledgeSummaryEntry[] = [];
  const purgedSummaries: KnowledgeSummaryEntry[] = [];
  for (const card of cards) {
    if (!card.summary) continue;
    const state = cardState.get(card.id) ?? { superseded: false, unavailable: false };
    const reasons: KnowledgeInvalidationReason[] = [];
    let purged = state.unavailable;
    let stale = state.superseded;
    if (state.unavailable) addReason(reasons, 'discussion-unavailable');
    if (state.superseded) addReason(reasons, 'discussion-superseded');
    for (const ref of card.summary.sources) {
      const classification = classify(ref);
      if (classification.status === 'current') continue;
      addReason(reasons, reasonFor('summary-source', classification));
      if (classification.status === 'superseded') stale = true;
      else purged = true;
    }
    if (purged) purgedSummaries.push({ cardId: card.id, reasons });
    else if (stale) staleSummaries.push({ cardId: card.id, reasons });
  }

  const staleSections: KnowledgeSectionEntry[] = [];
  const purgedSections: KnowledgeSectionEntry[] = [];
  for (const note of notes) {
    for (const section of note.sections) {
      const reasons: KnowledgeInvalidationReason[] = [];
      const refs: KnowledgeSourceRef[] = [];
      const seenRefs = new Set<string>();
      let purged = false;
      let stale = false;
      let missingDependency = false;
      let citationsAccessible = Object.keys(section.citations).length > 0;
      for (const ref of Object.values(section.citations)) {
        const classification = classify(ref);
        if (classification.status !== 'current') citationsAccessible = false;
        if (classification.status === 'current') continue;
        const key = knowledgeSourceRefKey(ref);
        if (!seenRefs.has(key)) {
          seenRefs.add(key);
          refs.push(ref);
        }
        addReason(reasons, reasonFor('citation', classification));
        if (classification.status === 'superseded') stale = true;
        else purged = true;
      }
      for (const cardId of Object.keys(section.cards)) {
        if (!cardById.has(cardId)) {
          addReason(reasons, 'dependency-missing');
          missingDependency = true;
          continue;
        }
        const state = cardState.get(cardId);
        if (!state) continue;
        if (state.unavailable) {
          addReason(reasons, 'card-unavailable');
          purged = true;
        } else if (state.superseded) {
          addReason(reasons, 'card-superseded');
          stale = true;
        }
      }
      for (const connectionId of Object.keys(section.connections)) {
        if (!connectionById.has(connectionId)) {
          addReason(reasons, 'dependency-missing');
          missingDependency = true;
          continue;
        }
        const state = connectionState.get(connectionId);
        if (!state) continue;
        if (state.unavailable) {
          addReason(reasons, 'connection-unavailable');
          purged = true;
        } else if (state.superseded) {
          addReason(reasons, 'connection-superseded');
          stale = true;
        }
      }
      // A dependency removed by an earlier sweep is stale, not
      // purged, when at least one citation remains and every
      // citation stays accessible. A later sweep must not purge
      // a publication kept for correction. With no accessible
      // citation, a missing dependency still purges the section.
      if (missingDependency && !purged && !stale && citationsAccessible) stale = true;
      if (missingDependency && !purged && !stale) purged = true;
      if (purged)
        purgedSections.push({ scope: copyScope(note.scope), sectionId: section.id, reasons, refs });
      else if (stale)
        staleSections.push({ scope: copyScope(note.scope), sectionId: section.id, reasons, refs });
    }
  }

  const appendOnlyStreamKeys: string[] = [];
  const changedStreamKeys: string[] = [];
  const unchangedStreamKeys: string[] = [];
  for (const change of checkpointChanges) {
    const kind = checkpointKind(change);
    if (kind === 'append') appendOnlyStreamKeys.push(change.streamKey);
    else if (kind === 'changed') changedStreamKeys.push(change.streamKey);
    else unchangedStreamKeys.push(change.streamKey);
  }

  return {
    invalidatedDiscussions,
    invalidatedConnections,
    cardsNeedingRevision,
    staleSummaries,
    purgedSummaries,
    staleSections,
    purgedSections,
    appendOnlyStreamKeys,
    changedStreamKeys,
    unchangedStreamKeys,
  };
}
