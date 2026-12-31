import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeDiscussion,
  KnowledgeError,
  KnowledgeGraphPatch,
  KnowledgePatchEndpoint,
  KnowledgeSourceRef,
  KnowledgeSourceSelection,
} from './types';
import { parseKnowledgeGraphPatch } from './validation';

/**
 * Pure application of one Knowledge V1 graph patch.
 *
 * This module writes no storage. It calls no provider.
 * The caller supplies the current project arrays, the
 * bounded set of IDs the run may mention, preallocated
 * permanent IDs in model creation order, and a pure
 * source resolver. Core owns ID allocation. Core owns
 * the presented graph IDs scope. A failure returns no partial
 * result. Inputs are never mutated.
 *
 * The patch arrives as unknown data. parseKnowledgeGraphPatch
 * is the sole runtime shape check for the patch. Domain
 * rules in this module run only on a parsed patch.
 */

export type KnowledgeSourceResolver = (
  selection: KnowledgeSourceSelection,
) => KnowledgeSourceRef | null;

export type KnowledgeApplyPatchInput = Readonly<{
  patch: unknown;
  currentCards: readonly KnowledgeCard[];
  currentConnections: readonly KnowledgeConnection[];
  presentedGraphIds: ReadonlySet<string>;
  newCardIds: readonly string[];
  newConnectionIds: readonly string[];
  resolveSource: KnowledgeSourceResolver;
}>;

export type KnowledgeApplyPatchResult =
  | Readonly<{
      status: 'ok';
      changedCards: readonly KnowledgeCard[];
      changedConnections: readonly KnowledgeConnection[];
      retiredConnectionIds?: readonly string[];
    }>
  | Readonly<{ status: 'invalid-output'; error: KnowledgeError }>;

type MutableCard = { -readonly [Key in keyof KnowledgeCard]: KnowledgeCard[Key] };
type MutableConnection = { -readonly [Key in keyof KnowledgeConnection]: KnowledgeConnection[Key] };

function invalid(): KnowledgeApplyPatchResult {
  return {
    status: 'invalid-output',
    error: {
      code: 'invalid-output',
      message: 'Invalid knowledge graph patch.',
      retryable: true,
    },
  };
}

function isNonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidRevision(revision: unknown): revision is number {
  return typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 1;
}

function canBump(revision: unknown): revision is number {
  return isValidRevision(revision) && Number.isSafeInteger(revision + 1);
}

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function exactSourceKey(ref: KnowledgeSourceRef): string {
  if (ref.kind === 'message') {
    return JSON.stringify([
      'message',
      ref.chatId,
      ref.threadId,
      ref.messageId,
      ref.version,
      ref.span ? [ref.span.start, ref.span.end] : null,
    ]);
  }
  return JSON.stringify([
    'passage',
    ref.materialId,
    ref.version,
    ref.page,
    [ref.span.start, ref.span.end],
  ]);
}

function sameSourceArray(
  left: readonly KnowledgeSourceRef[],
  right: readonly KnowledgeSourceRef[],
): boolean {
  return (
    left.length === right.length &&
    left.every((ref, index) => exactSourceKey(ref) === exactSourceKey(right[index]!))
  );
}

function sameDiscussionArray(
  left: readonly KnowledgeDiscussion[],
  right: readonly KnowledgeDiscussion[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (discussion, index) =>
        discussion.summary === right[index]!.summary &&
        sameSourceArray(discussion.sources, right[index]!.sources),
    )
  );
}

/** The locator of a source. It excludes the span. */
function sameLocator(left: KnowledgeSourceRef, right: KnowledgeSourceRef): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'message' && right.kind === 'message') {
    return (
      left.chatId === right.chatId &&
      left.threadId === right.threadId &&
      left.messageId === right.messageId &&
      left.version === right.version
    );
  }
  if (left.kind === 'passage' && right.kind === 'passage') {
    return left.materialId === right.materialId && left.version === right.version && left.page === right.page;
  }
  return false;
}

/** The span of a source. A message without a span names the full message. */
function sourceBounds(ref: KnowledgeSourceRef): { start: number; end: number } {
  if (ref.kind === 'passage') return ref.span;
  return ref.span ?? { start: 0, end: Number.POSITIVE_INFINITY };
}

function isContained(source: KnowledgeSourceRef, authorized: KnowledgeSourceRef): boolean {
  if (!sameLocator(source, authorized)) return false;
  const sourceSpan = sourceBounds(source);
  const authorizedSpan = sourceBounds(authorized);
  return sourceSpan.start >= authorizedSpan.start && sourceSpan.end <= authorizedSpan.end;
}

function spansOverlap(left: KnowledgeSourceRef, right: KnowledgeSourceRef): boolean {
  if (!sameLocator(left, right)) return false;
  const leftSpan = sourceBounds(left);
  const rightSpan = sourceBounds(right);
  return leftSpan.start < rightSpan.end && rightSpan.start < leftSpan.end;
}

function isWellFormedSpan(value: unknown): value is { start: number; end: number } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const span = value as Record<string, unknown>;
  return (
    typeof span.start === 'number' &&
    typeof span.end === 'number' &&
    Number.isSafeInteger(span.start) &&
    Number.isSafeInteger(span.end) &&
    span.start >= 0 &&
    span.end > span.start
  );
}

function isWellFormedSourceRef(value: unknown): value is KnowledgeSourceRef {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.kind === 'message') {
    return (
      (record.chatId === null || isNonBlank(record.chatId)) &&
      isNonBlank(record.threadId) &&
      isNonBlank(record.messageId) &&
      isNonBlank(record.version) &&
      (record.span === undefined || isWellFormedSpan(record.span))
    );
  }
  if (record.kind === 'passage') {
    return (
      isNonBlank(record.materialId) &&
      isNonBlank(record.version) &&
      typeof record.page === 'number' &&
      Number.isSafeInteger(record.page) &&
      record.page >= 1 &&
      isWellFormedSpan(record.span)
    );
  }
  return false;
}

function mergeDiscussion(
  existing: readonly KnowledgeDiscussion[],
  incomingSources: readonly KnowledgeSourceRef[],
  incomingSummary: string,
): KnowledgeDiscussion[] {
  const overlapping: number[] = [];
  existing.forEach((discussion, index) => {
    if (discussion.sources.some((source) => incomingSources.some((incoming) => spansOverlap(source, incoming)))) {
      overlapping.push(index);
    }
  });
  if (overlapping.length === 0) {
    return [...existing, { summary: incomingSummary, sources: [...incomingSources] }];
  }
  const seenExact = new Set<string>();
  const mergedSources: KnowledgeSourceRef[] = [];
  const addSource = (source: KnowledgeSourceRef) => {
    const key = exactSourceKey(source);
    if (!seenExact.has(key)) {
      seenExact.add(key);
      mergedSources.push(source);
    }
  };
  for (const index of overlapping) {
    for (const source of existing[index]!.sources) addSource(source);
  }
  for (const source of incomingSources) addSource(source);
  const merged: KnowledgeDiscussion = { summary: incomingSummary, sources: mergedSources };
  const overlappingSet = new Set(overlapping);
  const first = overlapping[0]!;
  const result: KnowledgeDiscussion[] = [];
  existing.forEach((discussion, index) => {
    if (index === first) {
      result.push(merged);
    } else if (!overlappingSet.has(index)) {
      result.push(discussion);
    }
  });
  return result;
}

function normalizeLabel(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function connectionKey(
  connection: Pick<KnowledgeConnection, 'fromId' | 'toId' | 'directed' | 'label' | 'origin'>,
): string {
  const endpoints = connection.directed
    ? [connection.fromId, connection.toId]
    : [connection.fromId, connection.toId].sort();
  return JSON.stringify([endpoints, connection.directed, normalizeLabel(connection.label), connection.origin]);
}

function orderChangedCards(changed: readonly KnowledgeCard[]): KnowledgeCard[] {
  const remaining = [...changed];
  const ordered: KnowledgeCard[] = [];
  while (remaining.length > 0) {
    const index = remaining.findIndex(
      (card) => card.parentId === null || !remaining.some((other) => other.id === card.parentId),
    );
    if (index < 0) {
      ordered.push(...remaining);
      break;
    }
    ordered.push(remaining.splice(index, 1)[0]!);
  }
  return ordered;
}

/** Every source on one side must be contained in a discussion source of the endpoint card. */
function sideProven(
  cards: ReadonlyMap<string, KnowledgeCard>,
  cardId: string,
  sideSources: readonly KnowledgeSourceRef[],
): boolean {
  const card = cards.get(cardId);
  if (!card) return false;
  return sideSources.every((source) =>
    card.discussions.some((discussion) => discussion.sources.some((authorized) => isContained(source, authorized))),
  );
}

function hasInferenceProof(
  cards: ReadonlyMap<string, KnowledgeCard>,
  connection: KnowledgeConnection,
): boolean {
  if (connection.fromSources.length === 0 || connection.toSources.length === 0) return false;
  return (
    sideProven(cards, connection.fromId, connection.fromSources) &&
    sideProven(cards, connection.toId, connection.toSources)
  );
}

export function applyKnowledgePatch(input: KnowledgeApplyPatchInput): KnowledgeApplyPatchResult {
  if (typeof input !== 'object' || input === null) return invalid();
  const parsed = parseKnowledgeGraphPatch(input.patch);
  if (parsed.status !== 'ok') return invalid();
  const patch: KnowledgeGraphPatch = parsed.patch;
  const currentCards = input.currentCards;
  const currentConnections = input.currentConnections;
  const presentedGraphIds = input.presentedGraphIds;
  const newCardIds = input.newCardIds;
  const newConnectionIds = input.newConnectionIds;
  const resolveSource = input.resolveSource;
  if (!Array.isArray(currentCards) || !Array.isArray(currentConnections)) return invalid();
  if (!(presentedGraphIds instanceof Set)) return invalid();
  if (!Array.isArray(newCardIds) || !Array.isArray(newConnectionIds)) return invalid();
  if (typeof resolveSource !== 'function') return invalid();

  const currentCardById = new Map<string, KnowledgeCard>();
  for (const card of currentCards) {
    if (!isNonBlank(card?.id) || currentCardById.has(card.id)) return invalid();
    currentCardById.set(card.id, card);
  }
  const currentConnectionById = new Map<string, KnowledgeConnection>();
  for (const connection of currentConnections) {
    if (!isNonBlank(connection?.id) || currentConnectionById.has(connection.id)) {
      return invalid();
    }
    currentConnectionById.set(connection.id, connection);
  }

  // Update IDs must be unique, seen, and present.
  const updateCardIds = new Set<string>();
  for (const update of patch.updateCards) {
    if (updateCardIds.has(update.id)) return invalid();
    if (!presentedGraphIds.has(update.id) || !currentCardById.has(update.id)) return invalid();
    updateCardIds.add(update.id);
  }
  const updateConnectionIds = new Set<string>();
  for (const update of patch.updateConnections) {
    if (updateConnectionIds.has(update.id)) return invalid();
    if (!presentedGraphIds.has(update.id) || !currentConnectionById.has(update.id)) return invalid();
    updateConnectionIds.add(update.id);
  }
  if ([...updateCardIds].some((id) => updateConnectionIds.has(id))) return invalid();

  // Temporary IDs must be unique and must not name a permanent ID.
  const temporaryIds = new Set<string>();
  for (const create of patch.createCards) {
    if (temporaryIds.has(create.tempId)) return invalid();
    if (
      currentCardById.has(create.tempId) ||
      currentConnectionById.has(create.tempId) ||
      presentedGraphIds.has(create.tempId) ||
      updateCardIds.has(create.tempId)
    ) {
      return invalid();
    }
    temporaryIds.add(create.tempId);
  }

  // Preallocated permanent IDs are consumed in model creation order.
  if (newCardIds.length < patch.createCards.length) return invalid();
  if (newConnectionIds.length < patch.createConnections.length) return invalid();
  const usedCardIds = newCardIds.slice(0, patch.createCards.length);
  const usedConnectionIds = newConnectionIds.slice(0, patch.createConnections.length);
  const checkAllocated = (ids: readonly unknown[]): boolean => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (!isNonBlank(id) || seen.has(id)) return false;
      if (currentCardById.has(id) || currentConnectionById.has(id) || presentedGraphIds.has(id) || temporaryIds.has(id)) {
        return false;
      }
      seen.add(id);
    }
    return true;
  };
  if (!checkAllocated(usedCardIds) || !checkAllocated(usedConnectionIds)) return invalid();
  if (usedCardIds.some((id) => usedConnectionIds.includes(id))) return invalid();

  const temporaryCardId = new Map<string, string>();
  patch.createCards.forEach((create, index) => {
    temporaryCardId.set(create.tempId, usedCardIds[index]!);
  });

  const resolveSelections = (
    selections: readonly KnowledgeSourceSelection[],
  ): KnowledgeSourceRef[] | null => {
    const seenExact = new Set<string>();
    const resolved: KnowledgeSourceRef[] = [];
    for (const selection of selections) {
      let ref: KnowledgeSourceRef | null;
      try {
        ref = resolveSource(selection);
      } catch {
        return null;
      }
      if (!ref || !isWellFormedSourceRef(ref)) return null;
      const key = exactSourceKey(ref);
      if (!seenExact.has(key)) {
        seenExact.add(key);
        resolved.push(ref);
      }
    }
    return resolved;
  };

  const resolveEndpoint = (endpoint: KnowledgePatchEndpoint): string | null => {
    if (endpoint.kind === 'existing') {
      return presentedGraphIds.has(endpoint.id) && currentCardById.has(endpoint.id) ? endpoint.id : null;
    }
    if (endpoint.kind === 'temporary') {
      return temporaryCardId.has(endpoint.id) ? temporaryCardId.get(endpoint.id)! : null;
    }
    return null;
  };

  // Unchanged cards keep their stored object. Only changed cards get a new object.
  const finalCards = new Map<string, KnowledgeCard>();
  for (const card of currentCards) finalCards.set(card.id, card);

  const createdCards: KnowledgeCard[] = [];
  for (const [index, create] of patch.createCards.entries()) {
    let parentId: string | null = null;
    if (create.parent !== null) {
      const resolvedParent = resolveEndpoint(create.parent);
      if (resolvedParent === null) return invalid();
      parentId = resolvedParent;
    }
    const sources = resolveSelections(create.discussion.sources);
    if (!sources || sources.length === 0) return invalid();
    const card: KnowledgeCard = {
      id: usedCardIds[index]!,
      parentId,
      title: create.title,
      description: create.description,
      aliases: [...create.aliases],
      discussions: [{ summary: create.discussion.summary, sources }],
      revision: 1,
    };
    createdCards.push(card);
    finalCards.set(card.id, card);
  }

  const changedUpdatedCards: KnowledgeCard[] = [];
  for (const update of patch.updateCards) {
    const current = currentCardById.get(update.id)!;
    let newTitle: string | null = null;
    let newAliases: string[] | null = null;
    let newDescription: string | null = null;
    let newDiscussions: KnowledgeDiscussion[] | null = null;
    let substantive = false;
    if (update.title !== undefined && update.title !== current.title) newTitle = update.title;
    if (update.aliases !== undefined && !sameStringArray(update.aliases, current.aliases)) {
      newAliases = [...update.aliases];
    }
    if (update.description !== undefined && update.description !== current.description) {
      newDescription = update.description;
      substantive = true;
    }
    if (update.discussion !== undefined) {
      const sources = resolveSelections(update.discussion.sources);
      if (!sources || sources.length === 0) return invalid();
      const merged = mergeDiscussion(current.discussions, sources, update.discussion.summary);
      if (!sameDiscussionArray(merged, current.discussions)) {
        newDiscussions = merged;
        substantive = true;
      }
    }
    if (newTitle === null && newAliases === null && newDescription === null && newDiscussions === null) {
      continue;
    }
    if (!isValidRevision(current.revision)) return invalid();
    const next: MutableCard = { ...current };
    if (newTitle !== null) next.title = newTitle;
    if (newAliases !== null) next.aliases = newAliases;
    if (newDescription !== null) next.description = newDescription;
    if (newDiscussions !== null) next.discussions = newDiscussions;
    if (substantive) {
      if (!canBump(current.revision)) return invalid();
      next.revision = current.revision + 1;
    }
    changedUpdatedCards.push(next);
    finalCards.set(next.id, next);
  }

  // A parent cycle reachable from a created card is invalid.
  // A non-null parent that is not in the final graph is invalid.
  for (const created of createdCards) {
    const path = new Set<string>();
    let cursor: KnowledgeCard = created;
    while (true) {
      if (path.has(cursor.id)) return invalid();
      path.add(cursor.id);
      if (cursor.parentId === null) break;
      const parent = finalCards.get(cursor.parentId);
      if (!parent) return invalid();
      cursor = parent;
    }
  }

  const retired = new Set<string>();
  for (const item of patch.retireConnections ?? []) {
    if (retired.has(item.id) || updateConnectionIds.has(item.id) || !presentedGraphIds.has(item.id) ||
      !currentConnectionById.has(item.id) || !resolveSelections(item.sources)?.length) return invalid();
    retired.add(item.id);
  }

  // Unchanged connections keep their stored object. Only changed connections get a new object.
  const finalConnections = new Map<string, KnowledgeConnection>();
  for (const connection of currentConnections) {
    if (!retired.has(connection.id)) finalConnections.set(connection.id, connection);
  }

  const createdConnections: KnowledgeConnection[] = [];
  for (const [index, create] of patch.createConnections.entries()) {
    const fromId = resolveEndpoint(create.from);
    const toId = resolveEndpoint(create.to);
    if (fromId === null || toId === null || fromId === toId) return invalid();
    const fromSources = resolveSelections(create.fromSources);
    const toSources = resolveSelections(create.toSources);
    if (!fromSources || !toSources) return invalid();
    const connection: KnowledgeConnection = {
      id: usedConnectionIds[index]!,
      fromId,
      toId,
      directed: create.directed,
      label: create.label,
      explanation: create.explanation,
      origin: create.origin,
      fromSources,
      toSources,
      revision: 1,
    };
    createdConnections.push(connection);
    finalConnections.set(connection.id, connection);
  }

  const changedUpdatedConnections: KnowledgeConnection[] = [];
  const labelOrDirectedChanged = new Set<string>();
  for (const update of patch.updateConnections) {
    const current = currentConnectionById.get(update.id)!;
    let newLabel: string | null = null;
    let newExplanation: string | null = null;
    let newDirected: boolean | null = null;
    let newFromSources: KnowledgeSourceRef[] | null = null;
    let newToSources: KnowledgeSourceRef[] | null = null;
    let keyChanged = false;
    if (update.label !== undefined && update.label !== current.label) {
      newLabel = update.label;
      keyChanged = true;
    }
    if (update.explanation !== undefined && update.explanation !== current.explanation) {
      newExplanation = update.explanation;
    }
    if (update.directed !== undefined && update.directed !== current.directed) {
      newDirected = update.directed;
      keyChanged = true;
    }
    if (update.fromSources !== undefined) {
      const sources = resolveSelections(update.fromSources);
      if (!sources) return invalid();
      if (!sameSourceArray(sources, current.fromSources)) newFromSources = sources;
    }
    if (update.toSources !== undefined) {
      const sources = resolveSelections(update.toSources);
      if (!sources) return invalid();
      if (!sameSourceArray(sources, current.toSources)) newToSources = sources;
    }
    if (
      newLabel === null &&
      newExplanation === null &&
      newDirected === null &&
      newFromSources === null &&
      newToSources === null
    ) {
      continue;
    }
    if (!isValidRevision(current.revision)) return invalid();
    if (!canBump(current.revision)) return invalid();
    const next: MutableConnection = { ...current };
    if (newLabel !== null) next.label = newLabel;
    if (newExplanation !== null) next.explanation = newExplanation;
    if (newDirected !== null) next.directed = newDirected;
    if (newFromSources !== null) next.fromSources = newFromSources;
    if (newToSources !== null) next.toSources = newToSources;
    next.revision = current.revision + 1;
    if (keyChanged) labelOrDirectedChanged.add(next.id);
    changedUpdatedConnections.push(next);
    finalConnections.set(next.id, next);
  }

  // Duplicate conceptual links share endpoints, direction,
  // normalized label, and origin. Undirected endpoints are unordered.
  const checkedConnectionIds = new Set<string>([
    ...createdConnections.map((connection) => connection.id),
    ...labelOrDirectedChanged,
  ]);
  const seenKeys = new Map<string, { id: string; checked: boolean }>();
  for (const connection of finalConnections.values()) {
    const key = connectionKey(connection);
    const previous = seenKeys.get(key);
    if (previous && previous.id !== connection.id) {
      if (previous.checked || checkedConnectionIds.has(connection.id)) return invalid();
    } else if (!previous) {
      seenKeys.set(key, { id: connection.id, checked: checkedConnectionIds.has(connection.id) });
    }
  }

  for (const connection of createdConnections) {
    if (connection.origin === 'inference') {
      if (!hasInferenceProof(finalCards, connection)) return invalid();
    } else if (connection.fromSources.length === 0 && connection.toSources.length === 0) {
      return invalid();
    }
  }
  for (const connection of changedUpdatedConnections) {
    if (connection.origin === 'inference' && !hasInferenceProof(finalCards, connection)) return invalid();
  }

  return {
    status: 'ok',
    changedCards: orderChangedCards([...createdCards, ...changedUpdatedCards]),
    changedConnections: [...createdConnections, ...changedUpdatedConnections],
    ...(retired.size ? { retiredConnectionIds: [...retired] } : {}),
  };
}
