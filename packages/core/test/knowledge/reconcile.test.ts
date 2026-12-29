import { expect, test } from 'bun:test';
import {
  buildKnowledgeReconcilePlan,
  type KnowledgeReconcilePlanInput,
  type KnowledgeStreamCheckpointChange,
} from '../../src/knowledge/reconcile';
import {
  knowledgeSourceRefKey,
  type KnowledgeClassifiedSourceRef,
  type KnowledgeSourceStateReason,
  type KnowledgeSourceStateStatus,
} from '../../src/knowledge/sourceState';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeNote,
  KnowledgeSourceRef,
} from '../../src/knowledge/types';

function messageRef(
  messageId: string,
  version = 'v1',
): Extract<KnowledgeSourceRef, { kind: 'message' }> {
  return { kind: 'message', chatId: 'chat-1', threadId: 'thread-1', messageId, version };
}

function passageRef(materialId = 'mat-1'): Extract<KnowledgeSourceRef, { kind: 'passage' }> {
  return { kind: 'passage', materialId, version: 'page-v1', page: 1, span: { start: 0, end: 10 } };
}

function classified(
  ref: KnowledgeSourceRef,
  status: KnowledgeSourceStateStatus,
  reason: KnowledgeSourceStateReason,
): KnowledgeClassifiedSourceRef {
  return { ref, status, reason };
}

function card(
  id: string,
  sources: readonly KnowledgeSourceRef[],
  options: { revision?: number; summary?: boolean } = {},
): KnowledgeCard {
  const revision = options.revision ?? 1;
  return {
    id,
    parentId: null,
    title: id,
    description: `${id} description.`,
    aliases: [],
    discussions: [{ summary: `${id} discussion.`, sources: [...sources] }],
    revision,
    ...(options.summary
      ? {
          summary: {
            markdown: `# ${id}`,
            openQuestions: [],
            generatedFromRevision: revision,
            sources: [...sources],
          },
        }
      : {}),
  };
}

function connection(
  id: string,
  fromId: string,
  toId: string,
  fromSources: readonly KnowledgeSourceRef[],
  toSources: readonly KnowledgeSourceRef[],
): KnowledgeConnection {
  return {
    id,
    fromId,
    toId,
    directed: false,
    label: `${fromId} to ${toId}`,
    explanation: 'One incident, two questions.',
    origin: 'inference',
    fromSources: [...fromSources],
    toSources: [...toSources],
    revision: 1,
  };
}

function note(
  sectionId: string,
  cards: Record<string, number>,
  connections: Record<string, number>,
  citations: Record<string, KnowledgeSourceRef> = {},
): KnowledgeNote {
  return {
    scope: { kind: 'project' },
    sections: [
      { id: sectionId, title: 'Section', markdown: 'Text.', cards, connections, citations },
    ],
    revision: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function checkpoint(
  streamKey: string,
  previousSourceVersions: Record<string, string>,
  nextSourceVersions: Record<string, string>,
): KnowledgeStreamCheckpointChange {
  return { streamKey, previousSourceVersions, nextSourceVersions };
}

function plan(
  input: Partial<KnowledgeReconcilePlanInput> &
    Pick<KnowledgeReconcilePlanInput, 'cards' | 'connections' | 'notes' | 'classifiedRefs'>,
) {
  return buildKnowledgeReconcilePlan({
    checkpointChanges: [],
    ...input,
  });
}

test('an edited old message behind progress is stale, not purged', () => {
  const oldRef = messageRef('m1', 'v1');
  const currentRef = messageRef('m2');
  const result = plan({
    cards: [card('card-a', [oldRef, currentRef], { revision: 2, summary: true })],
    connections: [],
    notes: [note('s1', { 'card-a': 2 }, {}, { c1: oldRef })],
    classifiedRefs: [
      classified(oldRef, 'superseded', 'version-changed'),
      classified(currentRef, 'current', 'current'),
    ],
    checkpointChanges: [checkpoint('thread-1', { m1: 'v1' }, { m1: 'v2' })],
  });

  expect(result.invalidatedDiscussions).toEqual([
    { cardId: 'card-a', discussionIndex: 0, reasons: ['source-superseded'], refs: [oldRef] },
  ]);
  expect(result.cardsNeedingRevision).toEqual([
    { cardId: 'card-a', reasons: ['source-superseded'] },
  ]);
  expect(result.staleSummaries).toEqual([
    { cardId: 'card-a', reasons: ['discussion-superseded', 'summary-source-superseded'] },
  ]);
  expect(result.purgedSummaries).toEqual([]);
  expect(result.staleSections).toEqual([
    {
      scope: { kind: 'project' },
      sectionId: 's1',
      reasons: ['citation-superseded', 'card-superseded'],
      refs: [oldRef],
    },
  ]);
  expect(result.purgedSections).toEqual([]);
  expect(result.changedStreamKeys).toEqual(['thread-1']);
});

test('a regenerated assistant is superseded and invalidates its connection only', () => {
  const oldAssistant = messageRef('a1', 'v1');
  const question = messageRef('q1');
  const result = plan({
    cards: [card('card-a', [question], { summary: true }), card('card-b', [question])],
    connections: [connection('edge-1', 'card-a', 'card-b', [oldAssistant], [question])],
    notes: [note('s1', {}, { 'edge-1': 1 })],
    classifiedRefs: [
      classified(oldAssistant, 'superseded', 'inactive-version'),
      classified(question, 'current', 'current'),
    ],
  });

  expect(result.invalidatedDiscussions).toEqual([]);
  expect(result.invalidatedConnections).toEqual([
    { connectionId: 'edge-1', reasons: ['source-superseded'], refs: [oldAssistant] },
  ]);
  expect(result.cardsNeedingRevision).toEqual([]);
  expect(result.staleSummaries).toEqual([]);
  expect(result.staleSections).toEqual([
    { scope: { kind: 'project' }, sectionId: 's1', reasons: ['connection-superseded'], refs: [] },
  ]);
  expect(result.purgedSections).toEqual([]);
});

test('a deleted source purges its summary and section', () => {
  const deletedRef = messageRef('gone', 'v1');
  const result = plan({
    cards: [card('card-a', [deletedRef], { summary: true })],
    connections: [],
    notes: [note('s1', { 'card-a': 1 }, {}, { c1: deletedRef })],
    classifiedRefs: [classified(deletedRef, 'unavailable', 'deleted')],
  });

  expect(result.invalidatedDiscussions).toEqual([
    { cardId: 'card-a', discussionIndex: 0, reasons: ['source-unavailable'], refs: [deletedRef] },
  ]);
  expect(result.staleSummaries).toEqual([]);
  expect(result.purgedSummaries).toEqual([
    { cardId: 'card-a', reasons: ['discussion-unavailable', 'summary-source-unavailable'] },
  ]);
  expect(result.staleSections).toEqual([]);
  expect(result.purgedSections).toEqual([
    {
      scope: { kind: 'project' },
      sectionId: 's1',
      reasons: ['citation-unavailable', 'card-unavailable'],
      refs: [deletedRef],
    },
  ]);
});

test('a moved source is unavailable and purges published content', () => {
  const movedRef = messageRef('moved', 'v1');
  const result = plan({
    cards: [card('card-a', [movedRef], { summary: true })],
    connections: [],
    notes: [note('s1', { 'card-a': 1 }, {})],
    classifiedRefs: [classified(movedRef, 'unavailable', 'missing')],
  });

  expect(result.purgedSummaries.map((entry) => entry.cardId)).toEqual(['card-a']);
  expect(result.purgedSections.map((entry) => entry.sectionId)).toEqual(['s1']);
  expect(result.staleSummaries).toEqual([]);
  expect(result.staleSections).toEqual([]);
});

test('ordinary append and unrelated streams invalidate nothing', () => {
  const currentRef = messageRef('m1');
  const result = plan({
    cards: [card('card-a', [currentRef], { summary: true }), card('card-b', [currentRef])],
    connections: [],
    notes: [note('s1', { 'card-a': 1, 'card-b': 1 }, {}, { c1: currentRef })],
    classifiedRefs: [classified(currentRef, 'current', 'current')],
    checkpointChanges: [
      checkpoint('thread-1', { m1: 'v1' }, { m1: 'v1', m2: 'v1' }),
      checkpoint('thread-2', { x1: 'v1' }, { x1: 'v1' }),
      checkpoint('thread-3', {}, { y1: 'v1' }),
    ],
  });

  expect(result).toEqual({
    invalidatedDiscussions: [],
    invalidatedConnections: [],
    cardsNeedingRevision: [],
    staleSummaries: [],
    purgedSummaries: [],
    staleSections: [],
    purgedSections: [],
    appendOnlyStreamKeys: ['thread-1', 'thread-3'],
    changedStreamKeys: [],
    unchangedStreamKeys: ['thread-2'],
  });
});

test('a checkpoint removal is changed even when no stored ref is affected', () => {
  const result = plan({
    cards: [],
    connections: [],
    notes: [],
    classifiedRefs: [],
    checkpointChanges: [checkpoint('thread-1', { m1: 'v1' }, {})],
  });
  expect(result.changedStreamKeys).toEqual(['thread-1']);
  expect(result.appendOnlyStreamKeys).toEqual([]);
});

test('material refs use only the caller classification map', () => {
  const passage = passageRef();
  const base = {
    cards: [card('card-a', [passage], { summary: true })],
    connections: [],
    notes: [note('s1', { 'card-a': 1 }, {}, { c1: passage })],
    classifiedRefs: [] as readonly KnowledgeClassifiedSourceRef[],
  };

  const unclassified = plan(base);
  expect(unclassified.invalidatedDiscussions[0]?.reasons).toEqual(['source-unclassified']);
  expect(unclassified.purgedSummaries.map((entry) => entry.cardId)).toEqual(['card-a']);
  expect(unclassified.purgedSections.map((entry) => entry.sectionId)).toEqual(['s1']);

  const superseded = plan({
    ...base,
    materialClassifications: {
      [knowledgeSourceRefKey(passage)]: { status: 'superseded', reason: 'version-changed' },
    },
  });
  expect(superseded.staleSummaries.map((entry) => entry.cardId)).toEqual(['card-a']);
  expect(superseded.staleSections.map((entry) => entry.sectionId)).toEqual(['s1']);
  expect(superseded.purgedSummaries).toEqual([]);
  expect(superseded.purgedSections).toEqual([]);

  const current = plan({
    ...base,
    materialClassifications: {
      [knowledgeSourceRefKey(passage)]: { status: 'current', reason: 'current' },
    },
  });
  expect(current.invalidatedDiscussions).toEqual([]);
  expect(current.staleSummaries).toEqual([]);

  const unavailable = plan({
    ...base,
    materialClassifications: {
      [knowledgeSourceRefKey(passage)]: { status: 'unavailable', reason: 'missing' },
    },
  });
  expect(unavailable.purgedSummaries.map((entry) => entry.cardId)).toEqual(['card-a']);
});

test('an unclassified message ref is conservative and a section with a missing dependency is purged', () => {
  const unknownRef = messageRef('unknown');
  const result = plan({
    cards: [card('card-a', [unknownRef])],
    connections: [],
    notes: [note('s1', { missing: 1 }, {})],
    classifiedRefs: [],
  });
  expect(result.invalidatedDiscussions[0]?.reasons).toEqual(['source-unclassified']);
  expect(result.purgedSections).toEqual([
    { scope: { kind: 'project' }, sectionId: 's1', reasons: ['dependency-missing'], refs: [] },
  ]);
});

test('duplicate classified refs use the worst status', () => {
  const ref = messageRef('m1');
  const result = plan({
    cards: [card('card-a', [ref])],
    connections: [],
    notes: [],
    classifiedRefs: [
      classified(ref, 'current', 'current'),
      classified(ref, 'unavailable', 'deleted'),
    ],
  });
  expect(result.invalidatedDiscussions[0]?.reasons).toEqual(['source-unavailable']);
});

test('a removed dependency with accessible citations is stale, not purged again', () => {
  const currentRef = messageRef('m1');
  const result = plan({
    cards: [],
    connections: [],
    notes: [note('s1', {}, { 'removed-edge': 1 }, { c1: currentRef })],
    classifiedRefs: [classified(currentRef, 'current', 'current')],
  });
  expect(result.staleSections).toEqual([
    {
      scope: { kind: 'project' },
      sectionId: 's1',
      reasons: ['dependency-missing'],
      refs: [],
    },
  ]);
  expect(result.purgedSections).toEqual([]);

  const purged = plan({
    cards: [],
    connections: [],
    notes: [note('s1', {}, { 'removed-edge': 1 })],
    classifiedRefs: [],
  });
  expect(purged.staleSections).toEqual([]);
  expect(purged.purgedSections.map((entry) => entry.sectionId)).toEqual(['s1']);
});

test('empty input returns an empty plan and frozen inputs are not mutated', () => {
  expect(plan({ cards: [], connections: [], notes: [], classifiedRefs: [] })).toEqual({
    invalidatedDiscussions: [],
    invalidatedConnections: [],
    cardsNeedingRevision: [],
    staleSummaries: [],
    purgedSummaries: [],
    staleSections: [],
    purgedSections: [],
    appendOnlyStreamKeys: [],
    changedStreamKeys: [],
    unchangedStreamKeys: [],
  });

  const ref = messageRef('m1');
  const input = {
    cards: [card('card-a', [ref], { summary: true })],
    connections: [],
    notes: [note('s1', { 'card-a': 1 }, {})],
    classifiedRefs: [classified(ref, 'superseded', 'version-changed')],
    checkpointChanges: [checkpoint('thread-1', { m1: 'v1' }, { m1: 'v2' })],
  };
  const before = JSON.stringify(input);
  const deepFreeze = (value: unknown): void => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
      Object.freeze(value);
    }
  };
  deepFreeze(input);
  const result = buildKnowledgeReconcilePlan(input);
  expect(result.staleSummaries.map((entry) => entry.cardId)).toEqual(['card-a']);
  expect(JSON.stringify(input)).toBe(before);
});
