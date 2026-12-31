import { classifyKnowledgeScopedMessageRefs } from './scopedSources';
import { listAuthorizedDocumentMessages } from './documentSources';
import type { SqlDriver } from '../db/sqlDriver';
import { buildKnowledgeReconcilePlan, type KnowledgeReconcilePlan } from './reconcile';
import { getKnowledgeGraphEvidenceVisibility, resolveKnowledgeScopedSource } from './scopedSources';
import {
  knowledgeSourceRefKey,
  type KnowledgeClassifiedSourceRef,
  type KnowledgeSourceClassification,
} from './sourceState';
import { listChatKnowledgeSources, type KnowledgeSource } from './sources';
import {
  deleteKnowledgeCard,
  deleteKnowledgeGraphEvidence,
  deleteKnowledgeConnection,
  deleteKnowledgeNote,
  deleteKnowledgeNoteEvidence,
  deleteKnowledgeSummaryEvidence,
  getKnowledgeGraphState,
  getKnowledgeNoteEvidence,
  getKnowledgeSummaryEvidence,
  listKnowledgeCards,
  listKnowledgeConnections,
  listKnowledgeMaterialScopeStates,
  listKnowledgeNotes,
  listKnowledgeStreamCheckpoints,
  writeKnowledgeCard,
  writeKnowledgeGraphState,
  writeKnowledgeNote,
  writeKnowledgeNoteEvidence,
  writeKnowledgeStreamCheckpoint,
  type KnowledgeEvidenceEntry,
} from './storage';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeNote,
  KnowledgeScope,
  KnowledgeSourceRef,
} from './types';

/**
 * Scoped transactional persistence for the T10a reconcile plan.
 *
 * One local SQLite transaction reads the project graph, notes,
 * and stream checkpoints, classifies saved message references
 * with the existing exact resolver, applies the plan, and
 * repairs checkpoints. No engine, provider, or callback runs
 * inside the transaction.
 *
 * Superseded work is kept for stale reporting. Its discussions
 * and unsupported connections are removed and affected card
 * revisions advance once. Lost access in any discussion
 * removes the whole card. Card title, description, and
 * aliases have no field-level provenance. A current
 * discussion cannot keep those fields safe. Removal purges
 * dependent connections and note sections or scopes.
 * Surviving direct children are reparented to the nearest
 * surviving ancestor. A summary-only loss drops only the
 * summary. The graph revision advances once when a
 * model-visible record changes. Checkpoint keys that do
 * not match current evidence are removed. Still-current
 * evidence from a removed card is requeued by removing
 * its keys. Unaffected checkpoints keep their revisions.
 *
 * Passage references classify through the stored material
 * policy. Generated summaries and note sections also
 * record evidence lineage for every source sent to the
 * model. A lineage ref that lost access purges its
 * summary or section even when no citation names it.
 * Purging a summary or deleting a card removes its
 * summary lineage. Purging sections rewrites note
 * lineage for the remaining sections, or removes it
 * when the note is deleted. Material stream checkpoints
 * are preserved as stored. The Map loop revalidates
 * passages against the current scoped policy.
 */

export type KnowledgeReconcileProjectInput = Readonly<{
  db: SqlDriver;
  projectId: string;
  signal?: AbortSignal;
}>;

export type KnowledgeReconcileProjectResult = Readonly<{
  plan: KnowledgeReconcilePlan;
  graphRevision: number;
  changed: boolean;
  graphChanged: boolean;
  repairedStreamKeys: readonly string[];
}>;

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function validateInput(input: KnowledgeReconcileProjectInput): void {
  if (!input || typeof input !== 'object') throw new Error('Knowledge reconcile input is required.');
  if (!input.db || typeof input.db.transaction !== 'function' || typeof input.db.select !== 'function') {
    throw new Error('Knowledge reconcile requires a database.');
  }
  if (typeof input.projectId !== 'string' || input.projectId.length === 0) {
    throw new Error('Project ID must not be empty.');
  }
}

function isMessageRef(ref: KnowledgeSourceRef): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> {
  return ref.kind === 'message';
}

function collectMessageRefs(
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
  notes: readonly KnowledgeNote[],
): KnowledgeSourceRef[] {
  const seen = new Set<string>();
  const refs: KnowledgeSourceRef[] = [];
  const add = (ref: KnowledgeSourceRef): void => {
    if (!isMessageRef(ref)) return;
    const key = knowledgeSourceRefKey(ref);
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };
  for (const card of cards) {
    for (const discussion of card.discussions) for (const ref of discussion.sources) add(ref);
    if (card.summary) for (const ref of card.summary.sources) add(ref);
  }
  for (const connection of connections) {
    for (const ref of connection.fromSources) add(ref);
    for (const ref of connection.toSources) add(ref);
  }
  for (const note of notes) {
    for (const section of note.sections) for (const ref of Object.values(section.citations)) add(ref);
  }
  return refs;
}

function classificationByKey(
  classifiedRefs: readonly KnowledgeClassifiedSourceRef[],
): Map<string, KnowledgeSourceClassification> {
  return new Map(classifiedRefs.map((entry) => [knowledgeSourceRefKey(entry.ref), entry]));
}

function isPassageRef(ref: KnowledgeSourceRef): ref is Extract<KnowledgeSourceRef, { kind: 'passage' }> {
  return ref.kind === 'passage';
}

function collectPassageRefs(
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
  notes: readonly KnowledgeNote[],
): KnowledgeSourceRef[] {
  const seen = new Set<string>();
  const refs: KnowledgeSourceRef[] = [];
  const add = (ref: KnowledgeSourceRef): void => {
    if (!isPassageRef(ref)) return;
    const key = knowledgeSourceRefKey(ref);
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };
  for (const card of cards) {
    for (const discussion of card.discussions) for (const ref of discussion.sources) add(ref);
    if (card.summary) for (const ref of card.summary.sources) add(ref);
  }
  for (const connection of connections) {
    for (const ref of connection.fromSources) add(ref);
    for (const ref of connection.toSources) add(ref);
  }
  for (const note of notes) {
    for (const section of note.sections) for (const ref of Object.values(section.citations)) add(ref);
  }
  return refs;
}

async function classifyPassageRefs(
  tx: SqlDriver,
  projectId: string,
  refs: readonly KnowledgeSourceRef[],
  signal: AbortSignal | undefined,
): Promise<Readonly<Record<string, KnowledgeSourceClassification>>> {
  const classifications: Record<string, KnowledgeSourceClassification> = {};
  for (const ref of refs) {
    throwIfAborted(signal);
    const resolved = await resolveKnowledgeScopedSource(tx, projectId, ref, { signal });
    throwIfAborted(signal);
    classifications[knowledgeSourceRefKey(ref)] = resolved
      && knowledgeSourceRefKey(resolved.ref) === knowledgeSourceRefKey(ref)
      ? { status: 'current', reason: 'current' }
      : { status: 'unavailable', reason: 'missing' };
  }
  return classifications;
}

function statusOf(
  ref: KnowledgeSourceRef,
  byKey: Map<string, KnowledgeSourceClassification>,
): KnowledgeSourceClassification['status'] {
  return byKey.get(knowledgeSourceRefKey(ref))?.status ?? 'unavailable';
}

function parseCheckpointKey(key: string): { sourceKey: string; span: { start: number; end: number } | null } | null {
  const parts = key.split(':');
  if (parts.length === 1) {
    return parts[0] ? { sourceKey: parts[0], span: null } : null;
  }
  if (parts.length === 3 && /^\d+$/.test(parts[1] ?? '') && /^\d+$/.test(parts[2] ?? '')) {
    const start = Number(parts[1]);
    const end = Number(parts[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return null;
    return { sourceKey: parts[0]!, span: { start, end } };
  }
  return null;
}

function isValidCheckpointKey(
  key: string,
  version: string,
  currentBySourceKey: ReadonlyMap<string, KnowledgeSource>,
): boolean {
  const parsed = parseCheckpointKey(key);
  if (!parsed) return false;
  const current = currentBySourceKey.get(parsed.sourceKey);
  if (!current || current.ref.version !== version) return false;
  if (!parsed.span) return true;
  return parsed.span.start >= 0 && parsed.span.end <= current.text.length;
}

function nearestSurvivingAncestor(
  card: KnowledgeCard,
  cardById: ReadonlyMap<string, KnowledgeCard>,
  deleted: ReadonlySet<string>,
): string | null {
  const visited = new Set<string>();
  let cursor = card.parentId;
  while (cursor !== null && deleted.has(cursor) && !visited.has(cursor)) {
    visited.add(cursor);
    cursor = cardById.get(cursor)?.parentId ?? null;
  }
  return cursor !== null && deleted.has(cursor) ? null : cursor;
}

function cardDepth(card: KnowledgeCard, cardById: ReadonlyMap<string, KnowledgeCard>): number {
  let depth = 0;
  const visited = new Set<string>();
  let cursor = card.parentId;
  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    depth += 1;
    cursor = cardById.get(cursor)?.parentId ?? null;
  }
  return depth;
}

function scopeKeyOf(scope: KnowledgeScope): string {
  return scope.kind === 'project' ? 'project' : `card/${scope.cardId}`;
}

export async function reconcileKnowledgeProject(
  input: KnowledgeReconcileProjectInput,
): Promise<KnowledgeReconcileProjectResult> {
  validateInput(input);
  throwIfAborted(input.signal);
  const { db, projectId, signal } = input;

  return db.transaction(async (tx) => {
    throwIfAborted(signal);
    const graph = await getKnowledgeGraphState(tx, projectId);
    const cards = await listKnowledgeCards(tx, projectId);
    const connections = await listKnowledgeConnections(tx, projectId);
    const notes = await listKnowledgeNotes(tx, projectId);
    const storedCheckpoints = await listKnowledgeStreamCheckpoints(tx, projectId);
    // Material streams use the material ID as the stream
    // key. Their checkpoints name authorized passage
    // versions, not chat sources. Keep them as stored.
    // The Map loop revalidates passages against the
    // current scoped policy on every snapshot and commit.
    const materialStreamKeys = new Set(
      (await listKnowledgeMaterialScopeStates(tx, projectId)).map((scope) => scope.materialId),
    );
    const currentSources = [
      ...await listChatKnowledgeSources(tx, projectId, { signal }),
      ...await listAuthorizedDocumentMessages(tx, projectId, { signal }),
    ];
    throwIfAborted(signal);

    const messageRefs = collectMessageRefs(cards, connections, notes);
    const classifiedRefs = await classifyKnowledgeScopedMessageRefs(tx, projectId, messageRefs, { signal });
    throwIfAborted(signal);
    const materialClassifications = await classifyPassageRefs(
      tx, projectId, collectPassageRefs(cards, connections, notes), signal,
    );
    throwIfAborted(signal);
    const byKey = classificationByKey(classifiedRefs);
    for (const [key, classification] of Object.entries(materialClassifications)) {
      byKey.set(key, classification);
    }

    // Evidence lineage may name sources no citation
    // names. Classify those refs too, then purge any
    // summary or section whose lineage lost access.
    const summaryEvidence = new Map<string, KnowledgeEvidenceEntry>();
    const noteEvidence = new Map<string, Readonly<Record<string, KnowledgeEvidenceEntry>>>();
    const lineageRefs: KnowledgeSourceRef[] = [];
    const lineageSeen = new Set<string>();
    const addLineageRef = (ref: KnowledgeSourceRef): void => {
      const key = knowledgeSourceRefKey(ref);
      if (lineageSeen.has(key)) return;
      lineageSeen.add(key);
      lineageRefs.push(ref);
    };
    for (const card of cards) {
      if (!card.summary) continue;
      const evidence = await getKnowledgeSummaryEvidence(tx, projectId, card.id);
      throwIfAborted(signal);
      if (!evidence) continue;
      summaryEvidence.set(card.id, { refs: evidence.refs, policyRevisions: evidence.policyRevisions });
      for (const ref of evidence.refs) addLineageRef(ref);
    }
    for (const note of notes) {
      const evidence = await getKnowledgeNoteEvidence(tx, projectId, note.scope);
      throwIfAborted(signal);
      if (!evidence) continue;
      noteEvidence.set(scopeKeyOf(note.scope), evidence.sections);
      for (const entry of Object.values(evidence.sections)) {
        for (const ref of entry.refs) addLineageRef(ref);
      }
    }
    if (lineageRefs.length > 0) {
      const lineageClassified = await classifyKnowledgeScopedMessageRefs(
        tx, projectId,
        lineageRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> => ref.kind === 'message'),
        { signal },
      );
      const lineagePassages = await classifyPassageRefs(
        tx, projectId,
        lineageRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'passage' }> => ref.kind === 'passage'),
        signal,
      );
      throwIfAborted(signal);
      for (const entry of lineageClassified) byKey.set(knowledgeSourceRefKey(entry.ref), entry);
      for (const [key, classification] of Object.entries(lineagePassages)) byKey.set(key, classification);
    }
    const lineagePurgedSummaryIds = new Set(
      [...summaryEvidence.entries()]
        .filter(([_cardId, entry]) => entry.refs.some((ref) => statusOf(ref, byKey) === 'unavailable'))
        .map(([cardId]) => cardId),
    );
    const lineagePurgedSections = new Map<string, Set<string>>();
    for (const [scopeKey, sections] of noteEvidence) {
      for (const [sectionId, entry] of Object.entries(sections)) {
        if (!entry.refs.some((ref) => statusOf(ref, byKey) === 'unavailable')) continue;
        let sectionIds = lineagePurgedSections.get(scopeKey);
        if (!sectionIds) {
          sectionIds = new Set<string>();
          lineagePurgedSections.set(scopeKey, sectionIds);
        }
        sectionIds.add(sectionId);
      }
    }

    const plan = buildKnowledgeReconcilePlan({
      cards,
      connections,
      notes,
      classifiedRefs,
      materialClassifications,
      checkpointChanges: [],
    });

    const cardById = new Map(cards.map((card) => [card.id, card]));
    const invalidatedIndexes = new Map<string, Set<number>>();
    for (const entry of plan.invalidatedDiscussions) {
      let indexes = invalidatedIndexes.get(entry.cardId);
      if (!indexes) {
        indexes = new Set<number>();
        invalidatedIndexes.set(entry.cardId, indexes);
      }
      indexes.add(entry.discussionIndex);
    }
    const purgedSummaryIds = new Set([
      ...plan.purgedSummaries.map((entry) => entry.cardId),
      ...lineagePurgedSummaryIds,
    ]);

    // Remove a card as a whole when any discussion reference
    // lost access or has no classification. Title, description,
    // and aliases have no field-level provenance. A current or
    // superseded discussion cannot prove those fields are safe.
    // Superseded-only cards stay. A summary-only loss does not
    // remove a card whose discussions stay current or superseded.
    const withheldEvidence = await getKnowledgeGraphEvidenceVisibility(tx, projectId, signal);
    const deletedCardIds = new Set<string>();
    for (const card of cards) {
      if (withheldEvidence.has(`card/${card.id}`)) deletedCardIds.add(card.id);
      for (const discussion of card.discussions) {
        if (discussion.sources.some((ref) => statusOf(ref, byKey) === 'unavailable')) {
          deletedCardIds.add(card.id);
          break;
        }
      }
    }

    const cardWrites = new Map<string, KnowledgeCard>();
    for (const card of cards) {
      if (deletedCardIds.has(card.id)) continue;
      const invalidated = invalidatedIndexes.get(card.id);
      const parentChanged = card.parentId !== null && deletedCardIds.has(card.parentId);
      const parentId = parentChanged ? nearestSurvivingAncestor(card, cardById, deletedCardIds) : card.parentId;
      if ((!invalidated || invalidated.size === 0) && !purgedSummaryIds.has(card.id) && !parentChanged) continue;
      const discussions = invalidated
        ? card.discussions.filter((_discussion, index) => !invalidated.has(index))
        : card.discussions;
      const next: KnowledgeCard = {
        id: card.id,
        parentId,
        title: card.title,
        description: card.description,
        aliases: [...card.aliases],
        discussions,
        revision: card.revision + 1,
        ...(purgedSummaryIds.has(card.id) ? {} : card.summary ? { summary: card.summary } : {}),
      };
      cardWrites.set(card.id, next);
    }

    const invalidatedConnectionIds = new Set(plan.invalidatedConnections.map((entry) => entry.connectionId));
    const connectionDeleteIds = new Set<string>();
    for (const connection of connections) {
      if (withheldEvidence.has(`connection/${connection.id}`)
        || invalidatedConnectionIds.has(connection.id)
        || deletedCardIds.has(connection.fromId)
        || deletedCardIds.has(connection.toId)) {
        connectionDeleteIds.add(connection.id);
      }
    }

    const purgedSections = new Map<string, Set<string>>();
    for (const entry of plan.purgedSections) {
      const scopeKey = scopeKeyOf(entry.scope);
      let sectionIds = purgedSections.get(scopeKey);
      if (!sectionIds) {
        sectionIds = new Set<string>();
        purgedSections.set(scopeKey, sectionIds);
      }
      sectionIds.add(entry.sectionId);
    }
    for (const [scopeKey, sectionIds] of lineagePurgedSections) {
      const existing = purgedSections.get(scopeKey);
      if (existing) {
        for (const sectionId of sectionIds) existing.add(sectionId);
      } else {
        purgedSections.set(scopeKey, new Set(sectionIds));
      }
    }
    const noteDeletes: KnowledgeScope[] = [];
    const noteWrites = new Map<string, KnowledgeNote>();
    for (const note of notes) {
      if (note.scope.kind === 'card' && deletedCardIds.has(note.scope.cardId)) {
        noteDeletes.push(note.scope);
        continue;
      }
      const sectionIds = purgedSections.get(scopeKeyOf(note.scope));
      if (!sectionIds || sectionIds.size === 0) continue;
      const remaining = note.sections.filter((section) => !sectionIds.has(section.id));
      if (remaining.length === 0) {
        noteDeletes.push(note.scope);
      } else {
        noteWrites.set(scopeKeyOf(note.scope), {
          ...note,
          sections: remaining,
          revision: note.revision + 1,
        });
      }
    }

    // Requeue still-current evidence from removed discussions.
    // A removed card loses its metadata too. Requeue every
    // still-current reference from it, not only references
    // that shared a discussion with a lost reference. A later
    // build can then rebuild the card from current evidence.
    const requeue = new Map<string, Set<string>>();
    const materialRequeue = new Set<string>();
    const addRequeue = (ref: KnowledgeSourceRef): void => {
      if (statusOf(ref, byKey) !== 'current') return;
      if (isPassageRef(ref)) {
        materialRequeue.add(ref.materialId);
        return;
      }
      let sourceKeys = requeue.get(ref.threadId);
      if (!sourceKeys) {
        sourceKeys = new Set<string>();
        requeue.set(ref.threadId, sourceKeys);
      }
      sourceKeys.add(ref.messageId);
    };
    for (const entry of plan.invalidatedDiscussions) {
      const card = cardById.get(entry.cardId);
      const discussion = card?.discussions[entry.discussionIndex];
      if (!discussion) continue;
      for (const ref of discussion.sources) addRequeue(ref);
    }
    for (const card of cards) {
      if (!deletedCardIds.has(card.id)) continue;
      for (const discussion of card.discussions) {
        for (const ref of discussion.sources) addRequeue(ref);
      }
      if (card.summary) {
        for (const ref of card.summary.sources) addRequeue(ref);
      }
    }

    const currentByStream = new Map<string, Map<string, KnowledgeSource>>();
    for (const source of currentSources) {
      let bySourceKey = currentByStream.get(source.streamKey);
      if (!bySourceKey) {
        bySourceKey = new Map<string, KnowledgeSource>();
        currentByStream.set(source.streamKey, bySourceKey);
      }
      if (!bySourceKey.has(source.sourceKey)) bySourceKey.set(source.sourceKey, source);
    }

    type CheckpointWrite = Readonly<{ streamKey: string; revision: number; sourceVersions: Record<string, string> }>;
    const checkpointWrites: CheckpointWrite[] = [];
    for (const stored of storedCheckpoints) {
      if (materialStreamKeys.has(stored.streamKey)) {
        if (materialRequeue.has(stored.streamKey) && Object.keys(stored.sourceVersions).length > 0) {
          checkpointWrites.push({ streamKey: stored.streamKey, revision: stored.revision + 1, sourceVersions: {} });
        }
        continue;
      }
      const currentBySourceKey = currentByStream.get(stored.streamKey) ?? new Map<string, KnowledgeSource>();
      const requeued = requeue.get(stored.streamKey);
      const nextSourceVersions: Record<string, string> = {};
      let changed = false;
      for (const [key, version] of Object.entries(stored.sourceVersions)) {
        const parsed = parseCheckpointKey(key);
        if (requeued?.has(parsed?.sourceKey ?? '')) {
          changed = true;
          continue;
        }
        if (!isValidCheckpointKey(key, version, currentBySourceKey)) {
          changed = true;
          continue;
        }
        nextSourceVersions[key] = version;
      }
      if (changed) {
        checkpointWrites.push({
          streamKey: stored.streamKey,
          revision: stored.revision + 1,
          sourceVersions: nextSourceVersions,
        });
      }
    }

    const graphChanged = cardWrites.size > 0 || deletedCardIds.size > 0
      || connectionDeleteIds.size > 0 || noteDeletes.length > 0 || noteWrites.size > 0;

    for (const next of cardWrites.values()) {
      await writeKnowledgeCard(tx, projectId, next);
    }
    for (const id of connectionDeleteIds) {
      await deleteKnowledgeConnection(tx, projectId, id);
      await deleteKnowledgeGraphEvidence(tx, projectId, 'connection', id);
    }
    const deletedCards = cards
      .filter((card) => deletedCardIds.has(card.id))
      .sort((left, right) => cardDepth(right, cardById) - cardDepth(left, cardById));
    for (const card of deletedCards) {
      await deleteKnowledgeCard(tx, projectId, card.id);
      await deleteKnowledgeGraphEvidence(tx, projectId, 'card', card.id);
    }
    for (const scope of noteDeletes) {
      await deleteKnowledgeNote(tx, projectId, scope);
    }
    for (const next of noteWrites.values()) {
      await writeKnowledgeNote(tx, projectId, next);
    }
    // Evidence lineage follows the derived object it
    // proves. Delete lineage for deleted cards and
    // purged summaries. Rewrite lineage for notes with
    // remaining sections, or delete it with the note.
    let evidenceChanged = false;
    const summaryEvidenceDeletes = new Set<string>([
      ...deletedCardIds,
      ...[...purgedSummaryIds].filter((cardId) => summaryEvidence.has(cardId)),
    ]);
    for (const cardId of summaryEvidenceDeletes) {
      await deleteKnowledgeSummaryEvidence(tx, projectId, cardId);
      evidenceChanged = true;
    }
    const deletedScopes = new Set(noteDeletes.map((scope) => scopeKeyOf(scope)));
    for (const note of notes) {
      const scopeKey = scopeKeyOf(note.scope);
      const previousSections = noteEvidence.get(scopeKey);
      if (!previousSections) continue;
      if (deletedScopes.has(scopeKey)) {
        await deleteKnowledgeNoteEvidence(tx, projectId, note.scope);
        evidenceChanged = true;
        continue;
      }
      const purged = purgedSections.get(scopeKey);
      if (!purged || purged.size === 0) continue;
      const remaining: Record<string, KnowledgeEvidenceEntry> = {};
      for (const [sectionId, entry] of Object.entries(previousSections)) {
        if (!purged.has(sectionId)) remaining[sectionId] = entry;
      }
      if (Object.keys(remaining).length === 0) {
        await deleteKnowledgeNoteEvidence(tx, projectId, note.scope);
      } else {
        await writeKnowledgeNoteEvidence(tx, projectId, note.scope, { sections: remaining });
      }
      evidenceChanged = true;
    }
    const graphRevision = graphChanged ? graph.revision + 1 : graph.revision;
    if (graphChanged) {
      await writeKnowledgeGraphState(tx, projectId, { revision: graphRevision });
    }
    for (const write of checkpointWrites) {
      await writeKnowledgeStreamCheckpoint(tx, projectId, write.streamKey, {
        revision: write.revision,
        sourceVersions: write.sourceVersions,
      });
    }

    return {
      plan,
      graphRevision,
      changed: graphChanged || checkpointWrites.length > 0 || evidenceChanged,
      graphChanged,
      repairedStreamKeys: checkpointWrites.map((write) => write.streamKey),
    };
  });
}
