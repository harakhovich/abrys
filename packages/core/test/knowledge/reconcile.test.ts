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

function checkpoint(
  streamKey: string,
  previousSourceVersions: Record<string, string>,
  nextSourceVersions: Record<string, string>,
): KnowledgeStreamCheckpointChange {
  return { streamKey, previousSourceVersions, nextSourceVersions };
}

function plan(
  input: Partial<KnowledgeReconcilePlanInput> &
    Pick<KnowledgeReconcilePlanInput, 'cards' | 'connections' | 'classifiedRefs'>,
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
  expect(result.changedStreamKeys).toEqual(['thread-1']);
});

test('a regenerated assistant is superseded and invalidates its connection only', () => {
  const oldAssistant = messageRef('a1', 'v1');
  const question = messageRef('q1');
  const result = plan({
    cards: [card('card-a', [question], { summary: true }), card('card-b', [question])],
    connections: [connection('edge-1', 'card-a', 'card-b', [oldAssistant], [question])],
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
});

test('a deleted source invalidates its discussion', () => {
  const deletedRef = messageRef('gone', 'v1');
  const result = plan({
    cards: [card('card-a', [deletedRef], { summary: true })],
    connections: [],
    classifiedRefs: [classified(deletedRef, 'unavailable', 'deleted')],
  });

  expect(result.invalidatedDiscussions).toEqual([
    { cardId: 'card-a', discussionIndex: 0, reasons: ['source-unavailable'], refs: [deletedRef] },
  ]);
});

test('a moved source invalidates its discussion', () => {
  const movedRef = messageRef('moved', 'v1');
  const result = plan({
    cards: [card('card-a', [movedRef], { summary: true })],
    connections: [],
    classifiedRefs: [classified(movedRef, 'unavailable', 'missing')],
  });
  expect(result.invalidatedDiscussions).toHaveLength(1);
});

test('ordinary append and unrelated streams invalidate nothing', () => {
  const currentRef = messageRef('m1');
  const result = plan({
    cards: [card('card-a', [currentRef], { summary: true }), card('card-b', [currentRef])],
    connections: [],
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
    appendOnlyStreamKeys: ['thread-1', 'thread-3'],
    changedStreamKeys: [],
    unchangedStreamKeys: ['thread-2'],
  });
});

test('a checkpoint removal is changed even when no stored ref is affected', () => {
  const result = plan({
    cards: [],
    connections: [],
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
    classifiedRefs: [] as readonly KnowledgeClassifiedSourceRef[],
  };

  const unclassified = plan(base);
  expect(unclassified.invalidatedDiscussions[0]?.reasons).toEqual(['source-unclassified']);

  const superseded = plan({
    ...base,
    materialClassifications: {
      [knowledgeSourceRefKey(passage)]: { status: 'superseded', reason: 'version-changed' },
    },
  });
  expect(superseded.invalidatedDiscussions).toHaveLength(1);
  expect(unclassified.invalidatedDiscussions).toHaveLength(1);

  const current = plan({
    ...base,
    materialClassifications: {
      [knowledgeSourceRefKey(passage)]: { status: 'current', reason: 'current' },
    },
  });
  expect(current.invalidatedDiscussions).toEqual([]);

  const unavailable = plan({
    ...base,
    materialClassifications: {
      [knowledgeSourceRefKey(passage)]: { status: 'unavailable', reason: 'missing' },
    },
  });
  expect(unavailable.invalidatedDiscussions).toHaveLength(1);
});

test('an unclassified message ref is conservative', () => {
  const unknownRef = messageRef('unknown');
  const result = plan({
    cards: [card('card-a', [unknownRef])],
    connections: [],
    classifiedRefs: [],
  });
  expect(result.invalidatedDiscussions[0]?.reasons).toEqual(['source-unclassified']);
});

test('duplicate classified refs use the worst status', () => {
  const ref = messageRef('m1');
  const result = plan({
    cards: [card('card-a', [ref])],
    connections: [],
    classifiedRefs: [
      classified(ref, 'current', 'current'),
      classified(ref, 'unavailable', 'deleted'),
    ],
  });
  expect(result.invalidatedDiscussions[0]?.reasons).toEqual(['source-unavailable']);
});

test('empty input returns an empty plan and frozen inputs are not mutated', () => {
  expect(plan({ cards: [], connections: [], classifiedRefs: [] })).toEqual({
    invalidatedDiscussions: [],
    invalidatedConnections: [],
    cardsNeedingRevision: [],
    appendOnlyStreamKeys: [],
    changedStreamKeys: [],
    unchangedStreamKeys: [],
  });

  const ref = messageRef('m1');
  const input = {
    cards: [card('card-a', [ref], { summary: true })],
    connections: [],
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
  buildKnowledgeReconcilePlan(input);
  expect(JSON.stringify(input)).toBe(before);
});
