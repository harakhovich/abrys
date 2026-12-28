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

/**
 * Pure application of one Knowledge V1 graph patch.
 *
 * This module writes no storage. It calls no provider.
 * The caller supplies the current project arrays, the
 * bounded set of IDs the run may mention, preallocated
 * permanent IDs in model creation order, and a pure
 * source resolver. Core owns ID allocation. Core owns
 * the seen IDs scope. A failure returns no partial
 * result. Inputs are never mutated.
 */

export type KnowledgeSourceResolver = (
  selection: KnowledgeSourceSelection,
) => KnowledgeSourceRef | null;

export type KnowledgeApplyPatchInput = Readonly<{
  patch: KnowledgeGraphPatch;
  currentCards: readonly KnowledgeCard[];
  currentConnections: readonly KnowledgeConnection[];
  seenIds: ReadonlySet<string>;
  newCardIds: readonly string[];
  newConnectionIds: readonly string[];
  resolveSource: KnowledgeSourceResolver;
}>;

export type KnowledgeApplyPatchResult =
  | Readonly<{
      status: 'ok';
      changedCards: readonly KnowledgeCard[];
      changedConnections: readonly KnowledgeConnection[];
    }>
  | Readonly<{ status: 'invalid-output'; error: KnowledgeError }>;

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

type MutableCard = {
  id: string;
  parentId: string | null;
  title: string;
  description: string;
  aliases: string[];
  discussions: KnowledgeDiscussion[];
  revision: number;
  summary?: KnowledgeCard['summary'];
};

type MutableConnection = {
  id: string;
  fromId: string;
  toId: string;
  directed: boolean;
  label: string;
  explanation: string;
  origin: KnowledgeConnection['origin'];
  fromSources: KnowledgeSourceRef[];
  toSources: KnowledgeSourceRef[];
  revision: number;
};

function isNonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function copySourceRef(ref: KnowledgeSourceRef): KnowledgeSourceRef {
  if (ref.kind === 'message') {
    return {
      kind: 'message',
      chatId: ref.chatId,
      threadId: ref.threadId,
      messageId: ref.messageId,
      version: ref.version,
      ...(ref.span ? { span: { start: ref.span.start, end: ref.span.end } } : {}),
    };
  }
  return {
    kind: 'passage',
    materialId: ref.materialId,
    version: ref.version,
    page: ref.page,
    span: { start: ref.span.start, end: ref.span.end },
  };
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

function baseSourceKey(ref: KnowledgeSourceRef): string {
  if (ref.kind === 'message') {
    return JSON.stringify(['message', ref.chatId, ref.threadId, ref.messageId, ref.version]);
  }
  return JSON.stringify(['passage', ref.materialId, ref.version, ref.page]);
}

function copyDiscussion(discussion: KnowledgeDiscussion): KnowledgeDiscussion {
  return {
    summary: discussion.summary,
    sources: discussion.sources.map(copySourceRef),
  };
}

function copyCard(card: KnowledgeCard): MutableCard {
  const copied: MutableCard = {
    id: card.id,
    parentId: card.parentId,
    title: card.title,
    description: card.description,
    aliases: [...card.aliases],
    discussions: card.discussions.map(copyDiscussion),
    revision: card.revision,
  };
  if (card.summary) {
    copied.summary = {
      markdown: card.summary.markdown,
      openQuestions: [...card.summary.openQuestions],
      generatedFromRevision: card.summary.generatedFromRevision,
      sources: card.summary.sources.map(copySourceRef),
    };
  }
  return copied;
}

function copyConnection(connection: KnowledgeConnection): MutableConnection {
  return {
    id: connection.id,
    fromId: connection.fromId,
    toId: connection.toId,
    directed: connection.directed,
    label: connection.label,
    explanation: connection.explanation,
    origin: connection.origin,
    fromSources: connection.fromSources.map(copySourceRef),
    toSources: connection.toSources.map(copySourceRef),
    revision: connection.revision,
  };
}

function isValidRevision(revision: unknown): revision is number {
  return typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 1;
}

function canBump(revision: unknown): revision is number {
  return isValidRevision(revision) && Number.isSafeInteger(revision + 1);
}

function mergeDiscussion(
  existing: readonly KnowledgeDiscussion[],
  incomingSources: readonly KnowledgeSourceRef[],
  incomingSummary: string,
): KnowledgeDiscussion[] {
  const incomingBases = new Set(incomingSources.map(baseSourceKey));
  const overlapping = existing
    .map((discussion, index) =>
      discussion.sources.some((source) => incomingBases.has(baseSourceKey(source))) ? index : -1,
    )
    .filter((index) => index >= 0);
  if (overlapping.length === 0) {
    return [
      ...existing.map(copyDiscussion),
      { summary: incomingSummary, sources: incomingSources.map(copySourceRef) },
    ];
  }
  const seenExact = new Set<string>();
  const mergedSources: KnowledgeSourceRef[] = [];
  const addSource = (source: KnowledgeSourceRef) => {
    const key = exactSourceKey(source);
    if (!seenExact.has(key)) {
      seenExact.add(key);
      mergedSources.push(copySourceRef(source));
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
      result.push(copyDiscussion(discussion));
    }
  });
  return result;
}

function normalizeLabel(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, ' ');
}

function connectionKey(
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

export function applyKnowledgePatch(input: KnowledgeApplyPatchInput): KnowledgeApplyPatchResult {
  try {
    if (typeof input !== 'object' || input === null) return invalid();
    const patch = input.patch;
    const currentCards = input.currentCards;
    const currentConnections = input.currentConnections;
    const seenIds = input.seenIds;
    const newCardIds = input.newCardIds;
    const newConnectionIds = input.newConnectionIds;
    const resolveSource = input.resolveSource;
    if (typeof patch !== 'object' || patch === null) return invalid();
    if (
      !Array.isArray(patch.createCards) ||
      !Array.isArray(patch.updateCards) ||
      !Array.isArray(patch.createConnections) ||
      !Array.isArray(patch.updateConnections)
    ) {
      return invalid();
    }
    if (!Array.isArray(currentCards) || !Array.isArray(currentConnections)) return invalid();
    if (!(seenIds instanceof Set)) return invalid();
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

    const resolveSelections = (
      selections: readonly KnowledgeSourceSelection[],
    ): KnowledgeSourceRef[] | null => {
      if (!Array.isArray(selections)) return null;
      const seenExact = new Set<string>();
      const resolved: KnowledgeSourceRef[] = [];
      for (const selection of selections) {
        if (!isNonBlank(selection?.handle)) return null;
        let ref: KnowledgeSourceRef | null;
        try {
          ref = resolveSource(selection);
        } catch {
          return null;
        }
        if (!ref || !isWellFormedSourceRef(ref)) return null;
        const copied = copySourceRef(ref);
        const key = exactSourceKey(copied);
        if (!seenExact.has(key)) {
          seenExact.add(key);
          resolved.push(copied);
        }
      }
      return resolved;
    };

    const resolveEndpoint = (endpoint: KnowledgePatchEndpoint): string | null => {
      if (!isNonBlank(endpoint?.id)) return null;
      if (endpoint.kind === 'existing') {
        return seenIds.has(endpoint.id) && currentCardById.has(endpoint.id) ? endpoint.id : null;
      }
      if (endpoint.kind === 'temporary') {
        return temporaryCardId.has(endpoint.id) ? temporaryCardId.get(endpoint.id)! : null;
      }
      return null;
    };

    // Update IDs must be unique, seen, and present.
    const updateCardIds = new Set<string>();
    for (const update of patch.updateCards) {
      if (!isNonBlank(update?.id) || updateCardIds.has(update.id)) return invalid();
      if (!seenIds.has(update.id) || !currentCardById.has(update.id)) return invalid();
      updateCardIds.add(update.id);
    }
    const updateConnectionIds = new Set<string>();
    for (const update of patch.updateConnections) {
      if (!isNonBlank(update?.id) || updateConnectionIds.has(update.id)) {
        return invalid();
      }
      if (!seenIds.has(update.id) || !currentConnectionById.has(update.id)) return invalid();
      updateConnectionIds.add(update.id);
    }
    if ([...updateCardIds].some((id) => updateConnectionIds.has(id))) return invalid();

    // Temporary IDs must be unique and must not name a permanent ID.
    const temporaryIds = new Set<string>();
    for (const create of patch.createCards) {
      if (!isNonBlank(create?.tempId) || temporaryIds.has(create.tempId)) {
        return invalid();
      }
      if (
        currentCardById.has(create.tempId) ||
        currentConnectionById.has(create.tempId) ||
        seenIds.has(create.tempId) ||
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
        if (currentCardById.has(id) || currentConnectionById.has(id) || seenIds.has(id) || temporaryIds.has(id)) {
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

    const finalCards = new Map<string, KnowledgeCard>();
    for (const card of currentCards) finalCards.set(card.id, copyCard(card));

    const createdCards: KnowledgeCard[] = [];
    for (const [index, create] of patch.createCards.entries()) {
      let parentId: string | null = null;
      if (create.parent !== null) {
        const resolvedParent = resolveEndpoint(create.parent);
        if (resolvedParent === null) return invalid();
        parentId = resolvedParent;
      }
      if (!create.discussion) return invalid();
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
      finalCards.set(card.id, copyCard(card));
    }

    const changedUpdatedCards: KnowledgeCard[] = [];
    for (const update of patch.updateCards) {
      const current = currentCardById.get(update.id)!;
      const next = copyCard(current);
      let substantive = false;
      if (update.title !== undefined && update.title !== current.title) next.title = update.title;
      if (update.aliases !== undefined && !sameJson(update.aliases, current.aliases)) {
        next.aliases = [...update.aliases];
      }
      if (update.description !== undefined && update.description !== current.description) {
        next.description = update.description;
        substantive = true;
      }
      if (update.discussion !== undefined) {
        const sources = resolveSelections(update.discussion.sources);
        if (!sources || sources.length === 0) return invalid();
        const merged = mergeDiscussion(current.discussions, sources, update.discussion.summary);
        if (!sameJson(merged, current.discussions)) {
          next.discussions = merged;
          substantive = true;
        }
      }
      if (sameJson(next, current)) continue;
      if (!isValidRevision(current.revision)) return invalid();
      if (substantive) {
        if (!canBump(current.revision)) return invalid();
        next.revision = current.revision + 1;
      }
      changedUpdatedCards.push(next);
      finalCards.set(next.id, copyCard(next));
    }

    // A parent cycle reachable from a created card is invalid.
    for (const created of createdCards) {
      const path = new Set<string>();
      let cursor: KnowledgeCard | undefined = created;
      while (cursor) {
        if (path.has(cursor.id)) return invalid();
        path.add(cursor.id);
        if (cursor.parentId === null) break;
        cursor = finalCards.get(cursor.parentId);
      }
    }

    const finalConnections = new Map<string, KnowledgeConnection>();
    for (const connection of currentConnections) finalConnections.set(connection.id, copyConnection(connection));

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
      finalConnections.set(connection.id, copyConnection(connection));
    }

    const changedUpdatedConnections: KnowledgeConnection[] = [];
    const labelOrDirectedChanged = new Set<string>();
    const inferenceChecks: KnowledgeConnection[] = [];
    for (const update of patch.updateConnections) {
      const current = currentConnectionById.get(update.id)!;
      const next = copyConnection(current);
      let keyChanged = false;
      if (update.label !== undefined && update.label !== current.label) {
        next.label = update.label;
        keyChanged = true;
      }
      if (update.explanation !== undefined && update.explanation !== current.explanation) {
        next.explanation = update.explanation;
      }
      if (update.directed !== undefined && update.directed !== current.directed) {
        next.directed = update.directed;
        keyChanged = true;
      }
      if (update.fromSources !== undefined) {
        const sources = resolveSelections(update.fromSources);
        if (!sources) return invalid();
        if (!sameJson(sources, current.fromSources)) next.fromSources = sources;
      }
      if (update.toSources !== undefined) {
        const sources = resolveSelections(update.toSources);
        if (!sources) return invalid();
        if (!sameJson(sources, current.toSources)) next.toSources = sources;
      }
      if (sameJson(next, current)) continue;
      if (!isValidRevision(current.revision)) return invalid();
      if (!canBump(current.revision)) return invalid();
      next.revision = current.revision + 1;
      if (keyChanged) labelOrDirectedChanged.add(next.id);
      if (
        current.origin === 'inference' &&
        (update.fromSources !== undefined || update.toSources !== undefined)
      ) {
        inferenceChecks.push(next);
      }
      changedUpdatedConnections.push(next);
      finalConnections.set(next.id, copyConnection(next));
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

    const hasProof = (cardId: string, sideSources: readonly KnowledgeSourceRef[]): boolean => {
      const card = finalCards.get(cardId);
      if (!card || sideSources.length === 0) return false;
      const bases = new Set(sideSources.map(baseSourceKey));
      return card.discussions.some((discussion) =>
        discussion.sources.some((source) => bases.has(baseSourceKey(source))),
      );
    };
    const checkInference = (connection: KnowledgeConnection): boolean => {
      if (connection.origin !== 'inference') return true;
      if (connection.fromSources.length === 0 || connection.toSources.length === 0) return false;
      return hasProof(connection.fromId, connection.fromSources) && hasProof(connection.toId, connection.toSources);
    };
    for (const connection of createdConnections) {
      if (!checkInference(connection)) return invalid();
    }
    for (const connection of inferenceChecks) {
      if (!checkInference(connection)) return invalid();
    }

    return {
      status: 'ok',
      changedCards: orderChangedCards([...createdCards, ...changedUpdatedCards]),
      changedConnections: [...createdConnections, ...changedUpdatedConnections],
    };
  } catch {
    return invalid();
  }
}
