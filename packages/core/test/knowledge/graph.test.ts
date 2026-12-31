import { expect, test } from 'bun:test';
import { parseKnowledgeGraphPatch } from '../../src/index';
import { applyKnowledgePatch, type KnowledgeApplyPatchInput } from '../../src/knowledge/graph';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeGraphPatch,
  KnowledgeSourceRef,
} from '../../src/knowledge/types';

const refA: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'version-a',
  span: { start: 0, end: 42 },
};
const refB: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-b',
  threadId: 'thread-b',
  messageId: 'message-b-1',
  version: 'version-b',
};
const refC: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-c',
  threadId: 'thread-c',
  messageId: 'message-c-1',
  version: 'version-c',
};
const refANarrow: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'version-a',
  span: { start: 0, end: 10 },
};
const refADisjoint: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'version-a',
  span: { start: 50, end: 60 },
};
const refAFull: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'version-a',
};
const refBNarrow: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-b',
  threadId: 'thread-b',
  messageId: 'message-b-1',
  version: 'version-b',
  span: { start: 0, end: 5 },
};
const refAOtherVersion: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'version-a2',
  span: { start: 0, end: 10 },
};
const passageRef: KnowledgeSourceRef = {
  kind: 'passage',
  materialId: 'mat-1',
  version: 'v1',
  page: 1,
  span: { start: 0, end: 20 },
};
const passageDisjoint: KnowledgeSourceRef = {
  kind: 'passage',
  materialId: 'mat-1',
  version: 'v1',
  page: 1,
  span: { start: 30, end: 40 },
};
const passageOverlap: KnowledgeSourceRef = {
  kind: 'passage',
  materialId: 'mat-1',
  version: 'v1',
  page: 1,
  span: { start: 10, end: 25 },
};
const passageOtherPage: KnowledgeSourceRef = {
  kind: 'passage',
  materialId: 'mat-1',
  version: 'v1',
  page: 2,
  span: { start: 0, end: 10 },
};
const passageOtherVersion: KnowledgeSourceRef = {
  kind: 'passage',
  materialId: 'mat-1',
  version: 'v2',
  page: 1,
  span: { start: 0, end: 10 },
};

function resolveSource(selection: { handle: string }): KnowledgeSourceRef | null {
  switch (selection.handle) {
    case 'a1':
      return refA;
    case 'b1':
      return refB;
    case 'c1':
      return refC;
    case 'a-narrow':
      return refANarrow;
    case 'a-disjoint':
      return refADisjoint;
    case 'a-full':
      return refAFull;
    case 'b-narrow':
      return refBNarrow;
    case 'a-other-version':
      return refAOtherVersion;
    case 'p1':
      return passageRef;
    case 'p-disjoint':
      return passageDisjoint;
    case 'p-overlap':
      return passageOverlap;
    case 'p-other-page':
      return passageOtherPage;
    case 'p-other-version':
      return passageOtherVersion;
    default:
      return null;
  }
}

function peopleCard(overrides: Partial<KnowledgeCard> = {}): KnowledgeCard {
  return {
    id: 'people',
    parentId: null,
    title: 'People',
    description: 'People topics.',
    aliases: [],
    discussions: [{ summary: 'People overview.', sources: [refA] }],
    revision: 1,
    ...overrides,
  };
}

function performanceCard(overrides: Partial<KnowledgeCard> = {}): KnowledgeCard {
  return {
    id: 'performance',
    parentId: 'people',
    title: 'Performance',
    description: 'Performance topics.',
    aliases: ['performance issues'],
    discussions: [{ summary: 'The junior engineer missed the feature flag.', sources: [refA] }],
    revision: 2,
    summary: {
      markdown: '# Performance',
      openQuestions: [],
      generatedFromRevision: 2,
      sources: [refA],
    },
    ...overrides,
  };
}

function emptyPatch(): KnowledgeGraphPatch {
  return { createCards: [], updateCards: [], createConnections: [], updateConnections: [] };
}

function apply(overrides: Partial<KnowledgeApplyPatchInput> = {}) {
  const input: KnowledgeApplyPatchInput = {
    patch: emptyPatch(),
    currentCards: [peopleCard(), performanceCard()],
    currentConnections: [],
    presentedGraphIds: new Set(['people', 'performance']),
    newCardIds: [],
    newConnectionIds: [],
    resolveSource,
    ...overrides,
  };
  return applyKnowledgePatch(input);
}

function expectInvalid(result: ReturnType<typeof apply>) {
  expect(result.status).toBe('invalid-output');
  if (result.status === 'invalid-output') {
    expect(result.error.code).toBe('invalid-output');
    expect(result).not.toHaveProperty('changedCards');
    expect(result).not.toHaveProperty('changedConnections');
  }
}

function workedPatch(): KnowledgeGraphPatch {
  return {
    createCards: [
      {
        tempId: 'new1',
        parent: { kind: 'existing', id: 'people' },
        title: 'Timing of managerial intervention',
        description: 'When the manager intervened in a performance issue.',
        aliases: [],
        discussion: {
          summary: 'The manager considered the intervention late. The outcome remains unknown.',
          sources: [{ handle: 'b1' }],
        },
      },
    ],
    updateCards: [
      {
        id: 'performance',
        discussion: {
          summary: 'The manager revisited the feature flag incident from a leadership perspective.',
          sources: [{ handle: 'b1' }],
        },
      },
    ],
    createConnections: [
      {
        from: { kind: 'existing', id: 'performance' },
        to: { kind: 'temporary', id: 'new1' },
        directed: false,
        label: 'One incident, two interview questions',
        explanation: 'The employee example concerns expectations. The leadership example concerns when the manager intervened.',
        origin: 'inference',
        fromSources: [{ handle: 'a1' }],
        toSources: [{ handle: 'b1' }],
      },
    ],
    updateConnections: [],
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

test('parseKnowledgeGraphPatch accepts the A/C worked patch shape', () => {
  const patch = workedPatch();
  expect(parseKnowledgeGraphPatch(patch)).toEqual({ status: 'ok', patch });
});

test('parseKnowledgeGraphPatch rejects forbidden fields, empty updates, and caps without raw payload', () => {
  const invalidValues: unknown[] = [
    { ...workedPatch(), deleteCards: [] },
    { ...workedPatch(), createCards: [{ ...workedPatch().createCards[0], id: 'permanent-id' }] },
    { ...workedPatch(), createCards: [{ ...workedPatch().createCards[0], parentId: 'people' }] },
    { ...workedPatch(), updateCards: [{ id: 'performance', parentId: 'people' }] },
    { ...workedPatch(), updateConnections: [{ id: 'link', origin: 'inference' }] },
    { ...workedPatch(), updateConnections: [{ id: 'link', fromId: 'people' }] },
    { ...workedPatch(), updateCards: [{ id: 'performance' }] },
    { ...workedPatch(), updateConnections: [{ id: 'link' }] },
    { ...workedPatch(), createCards: [{ ...workedPatch().createCards[0], title: '   ' }] },
    { ...workedPatch(), createCards: [{ ...workedPatch().createCards[0], title: 'x'.repeat(161) }] },
    { ...workedPatch(), createCards: [{ ...workedPatch().createCards[0], description: 'x'.repeat(4001) }] },
    { ...workedPatch(), createCards: [{ ...workedPatch().createCards[0], aliases: [''] }] },
    { ...workedPatch(), createCards: [{ ...workedPatch().createCards[0], parent: { kind: 'other', id: 'people' } }] },
    { ...workedPatch(), createCards: Array.from({ length: 33 }, () => workedPatch().createCards[0]) },
    {
      ...workedPatch(),
      createCards: [
        { ...workedPatch().createCards[0], discussion: { summary: 'S', sources: Array.from({ length: 17 }, () => ({ handle: 'a1' })) } },
      ],
    },
    { ...workedPatch(), createConnections: [{ ...workedPatch().createConnections[0], label: 'x'.repeat(161) }] },
    { ...workedPatch(), createCards: [{ ...workedPatch().createCards[0], discussion: { summary: 'S', sources: [{ handle: 'a1', quote: ' ' }] } }] },
  ];
  for (const value of invalidValues) {
    const result = parseKnowledgeGraphPatch(value);
    expect(result.status).toBe('invalid-output');
  }
  const secret = parseKnowledgeGraphPatch({ ...workedPatch(), extra: 'SECRET_RAW_PAYLOAD' });
  expect(JSON.stringify(secret)).not.toContain('SECRET_RAW_PAYLOAD');
});

test('applyKnowledgePatch applies the A/C worked patch with fixed IDs', () => {
  const result = apply({
    patch: workedPatch(),
    newCardIds: ['card-intervention'],
    newConnectionIds: ['conn-intervention'],
  });
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') return;
  expect(result.changedCards.map((card) => card.id)).toContain('card-intervention');
  const created = result.changedCards.find((card) => card.id === 'card-intervention')!;
  expect(created).toMatchObject({
    parentId: 'people',
    title: 'Timing of managerial intervention',
    revision: 1,
    discussions: [{ summary: expect.any(String), sources: [refB] }],
  });
  expect(created.summary).toBeUndefined();
  const updated = result.changedCards.find((card) => card.id === 'performance')!;
  expect(updated.revision).toBe(3);
  expect(updated.summary).toEqual(performanceCard().summary);
  expect(updated.discussions).toEqual([
    { summary: 'The junior engineer missed the feature flag.', sources: [refA] },
    {
      summary: 'The manager revisited the feature flag incident from a leadership perspective.',
      sources: [refB],
    },
  ]);
  expect(result.changedConnections).toEqual([
    {
      id: 'conn-intervention',
      fromId: 'performance',
      toId: 'card-intervention',
      directed: false,
      label: 'One incident, two interview questions',
      explanation: 'The employee example concerns expectations. The leadership example concerns when the manager intervened.',
      origin: 'inference',
      fromSources: [refA],
      toSources: [refB],
      revision: 1,
    },
  ]);
});

test('applyKnowledgePatch returns changed cards parents before children and allocates in model order', () => {
  const patch: KnowledgeGraphPatch = {
    ...emptyPatch(),
    createCards: [
      {
        tempId: 'child',
        parent: { kind: 'temporary', id: 'root' },
        title: 'Child',
        description: 'Child card.',
        aliases: [],
        discussion: { summary: 'Child account.', sources: [{ handle: 'b1' }] },
      },
      {
        tempId: 'root',
        parent: { kind: 'existing', id: 'people' },
        title: 'Root',
        description: 'Root card.',
        aliases: [],
        discussion: { summary: 'Root account.', sources: [{ handle: 'a1' }] },
      },
    ],
  };
  const result = apply({ patch, newCardIds: ['child-id', 'root-id'] });
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') return;
  expect(result.changedCards.map((card) => card.id)).toEqual(['root-id', 'child-id']);
  expect(result.changedCards[1]?.parentId).toBe('root-id');
});

test('applyKnowledgePatch returns empty results for empty and replayed patches', () => {
  expect(apply()).toEqual({ status: 'ok', changedCards: [], changedConnections: [] });
  const first = apply({
    patch: workedPatch(),
    newCardIds: ['card-intervention'],
    newConnectionIds: ['conn-intervention'],
  });
  expect(first.status).toBe('ok');
  if (first.status !== 'ok') return;
  const replayCards = [peopleCard(), ...first.changedCards.filter((card) => card.id === 'performance'), first.changedCards.find((card) => card.id === 'card-intervention')!];
  const replay = apply({
    patch: { ...emptyPatch(), updateCards: workedPatch().updateCards },
    currentCards: replayCards,
    currentConnections: first.changedConnections,
    presentedGraphIds: new Set(['people', 'performance', 'card-intervention', 'conn-intervention']),
  });
  expect(replay).toEqual({ status: 'ok', changedCards: [], changedConnections: [] });
});

test('applyKnowledgePatch does not mutate frozen inputs', () => {
  const patch = deepFreeze(workedPatch());
  const currentCards = deepFreeze([peopleCard(), performanceCard()]);
  const before = JSON.stringify({ patch, currentCards });
  const result = apply({
    patch,
    currentCards,
    newCardIds: deepFreeze(['card-intervention']),
    newConnectionIds: deepFreeze(['conn-intervention']),
  });
  expect(result.status).toBe('ok');
  expect(JSON.stringify({ patch, currentCards })).toBe(before);
});

test('applyKnowledgePatch rejects unknown, foreign, and stale source handles', () => {
  expectInvalid(
    apply({
      patch: { ...emptyPatch(), createCards: [{ ...workedPatch().createCards[0]!, discussion: { summary: 'S', sources: [{ handle: 'unknown' }] } }] },
      newCardIds: ['new-card'],
    }),
  );
  expectInvalid(
    apply({
      patch: { ...emptyPatch(), createCards: [{ ...workedPatch().createCards[0]!, discussion: { summary: 'S', sources: [{ handle: 'other-run:s1' }] } }] },
      newCardIds: ['new-card'],
    }),
  );
  const foreign = peopleCard({ id: 'foreign', title: 'Foreign' });
  expectInvalid(
    apply({
      patch: { ...emptyPatch(), updateCards: [{ id: 'foreign', title: 'Changed' }] },
      currentCards: [peopleCard(), performanceCard(), foreign],
      presentedGraphIds: new Set(['people', 'performance']),
    }),
  );
});

test('applyKnowledgePatch rejects duplicate temporary, permanent, and update IDs', () => {
  const create = workedPatch().createCards[0]!;
  expectInvalid(apply({ patch: { ...emptyPatch(), createCards: [create, create] }, newCardIds: ['one', 'two'] }));
  expectInvalid(
    apply({
      patch: { ...emptyPatch(), updateCards: [{ id: 'performance', title: 'A' }, { id: 'performance', title: 'B' }] },
    }),
  );
  expectInvalid(
    apply({
      patch: { ...emptyPatch(), createCards: [create, { ...create, tempId: 'other' }] },
      newCardIds: ['dup', 'dup'],
    }),
  );
  expectInvalid(
    apply({
      patch: { ...emptyPatch(), createCards: [create] },
      newCardIds: ['people'],
    }),
  );
});

test('applyKnowledgePatch rejects missing parents, endpoints, and updates', () => {
  const create = workedPatch().createCards[0]!;
  expectInvalid(apply({ patch: { ...emptyPatch(), createCards: [{ ...create, parent: { kind: 'temporary', id: 'missing' } }] }, newCardIds: ['new-card'] }));
  expectInvalid(
    apply({
      patch: { ...emptyPatch(), createConnections: [{ ...workedPatch().createConnections[0]!, to: { kind: 'temporary', id: 'missing' } }] },
      newConnectionIds: ['link'],
    }),
  );
  expectInvalid(apply({ patch: { ...emptyPatch(), updateCards: [{ id: 'missing', title: 'X' }] } }));
  expectInvalid(
    apply({
      patch: { ...emptyPatch(), createConnections: [{ ...workedPatch().createConnections[0]!, from: { kind: 'existing', id: 'missing' } }] },
      newConnectionIds: ['link'],
    }),
  );
});

test('applyKnowledgePatch rejects hierarchy cycles and self-links', () => {
  const make = (tempId: string, parentId: string) => ({
    tempId,
    parent: { kind: 'temporary' as const, id: parentId },
    title: tempId,
    description: `${tempId} card.`,
    aliases: [],
    discussion: { summary: 'Account.', sources: [{ handle: 'a1' as const }] },
  });
  expectInvalid(
    apply({ patch: { ...emptyPatch(), createCards: [make('one', 'two'), make('two', 'one')] }, newCardIds: ['one-id', 'two-id'] }),
  );
  expectInvalid(apply({ patch: { ...emptyPatch(), createCards: [make('one', 'one')] }, newCardIds: ['one-id'] }));
  expectInvalid(
    apply({
      patch: {
        ...emptyPatch(),
        createConnections: [
          { ...workedPatch().createConnections[0]!, from: { kind: 'existing', id: 'performance' }, to: { kind: 'existing', id: 'performance' } },
        ],
      },
      newConnectionIds: ['link'],
    }),
  );
});

test('applyKnowledgePatch allows a valid conceptual cycle', () => {
  const alpha = peopleCard({ id: 'alpha', title: 'Alpha', discussions: [{ summary: 'Alpha account.', sources: [refA] }] });
  const beta = peopleCard({ id: 'beta', title: 'Beta', parentId: null, discussions: [{ summary: 'Beta account.', sources: [refB] }] });
  const result = apply({
    patch: {
      ...emptyPatch(),
      createConnections: [
        {
          from: { kind: 'existing', id: 'alpha' },
          to: { kind: 'existing', id: 'beta' },
          directed: true,
          label: 'Alpha to beta',
          explanation: 'First direction.',
          origin: 'inference',
          fromSources: [{ handle: 'a1' }],
          toSources: [{ handle: 'b1' }],
        },
        {
          from: { kind: 'existing', id: 'beta' },
          to: { kind: 'existing', id: 'alpha' },
          directed: true,
          label: 'Beta to alpha',
          explanation: 'Second direction.',
          origin: 'inference',
          fromSources: [{ handle: 'b1' }],
          toSources: [{ handle: 'a1' }],
        },
      ],
    },
    currentCards: [alpha, beta],
    presentedGraphIds: new Set(['alpha', 'beta']),
    newConnectionIds: ['link-ab', 'link-ba'],
  });
  expect(result.status).toBe('ok');
  if (result.status === 'ok') expect(result.changedConnections).toHaveLength(2);
});

test('applyKnowledgePatch requires per-endpoint inference proof and accepts a narrower span', () => {
  expectInvalid(
    apply({
      patch: {
        ...workedPatch(),
        createConnections: [{ ...workedPatch().createConnections[0]!, toSources: [{ handle: 'c1' }] }],
      },
      newCardIds: ['card-intervention'],
      newConnectionIds: ['conn-intervention'],
    }),
  );
  expectInvalid(
    apply({
      patch: {
        ...workedPatch(),
        createConnections: [{ ...workedPatch().createConnections[0]!, fromSources: [] }],
      },
      newCardIds: ['card-intervention'],
      newConnectionIds: ['conn-intervention'],
    }),
  );
  const narrow = apply({
    patch: {
      ...workedPatch(),
      createConnections: [{ ...workedPatch().createConnections[0]!, fromSources: [{ handle: 'a-narrow' }] }],
    },
    newCardIds: ['card-intervention'],
    newConnectionIds: ['conn-intervention'],
  });
  expect(narrow.status).toBe('ok');
  if (narrow.status === 'ok') expect(narrow.changedConnections[0]?.fromSources).toEqual([refANarrow]);
});

test('applyKnowledgePatch rejects duplicate conceptual links by normalized label', () => {
  const existing: KnowledgeConnection = {
    id: 'existing-link',
    fromId: 'performance',
    toId: 'people',
    directed: false,
    label: 'One incident',
    explanation: 'Existing link.',
    origin: 'inference',
    fromSources: [refA],
    toSources: [refB],
    revision: 1,
  };
  expectInvalid(
    apply({
      patch: {
        ...emptyPatch(),
        createConnections: [
          {
            from: { kind: 'existing', id: 'people' },
            to: { kind: 'existing', id: 'performance' },
            directed: false,
            label: '  ONE   incident ',
            explanation: 'Duplicate link.',
            origin: 'inference',
            fromSources: [{ handle: 'b1' }],
            toSources: [{ handle: 'a1' }],
          },
        ],
      },
      currentConnections: [existing],
      presentedGraphIds: new Set(['people', 'performance', 'existing-link']),
      newConnectionIds: ['duplicate-link'],
    }),
  );
});

test('applyKnowledgePatch bumps substantive card and connection revisions only', () => {
  const described = apply({ patch: { ...emptyPatch(), updateCards: [{ id: 'performance', description: 'New description.' }] } });
  expect(described.status).toBe('ok');
  if (described.status === 'ok') expect(described.changedCards[0]?.revision).toBe(3);

  const renamed = apply({ patch: { ...emptyPatch(), updateCards: [{ id: 'performance', title: 'Performance renamed' }] } });
  expect(renamed.status).toBe('ok');
  if (renamed.status === 'ok') {
    expect(renamed.changedCards).toHaveLength(1);
    expect(renamed.changedCards[0]?.id).toBe('performance');
    expect(renamed.changedCards[0]?.revision).toBe(2);
  }

  const aliased = apply({ patch: { ...emptyPatch(), updateCards: [{ id: 'performance', aliases: ['other'] }] } });
  expect(aliased.status).toBe('ok');
  if (aliased.status === 'ok') expect(aliased.changedCards[0]?.revision).toBe(2);

  const existing: KnowledgeConnection = {
    id: 'link',
    fromId: 'performance',
    toId: 'people',
    directed: false,
    label: 'Link',
    explanation: 'Link explanation.',
    origin: 'discussion',
    fromSources: [refA],
    toSources: [refA],
    revision: 2,
  };
  const relabelled = apply({
    patch: { ...emptyPatch(), updateConnections: [{ id: 'link', label: 'New label' }] },
    currentConnections: [existing],
    presentedGraphIds: new Set(['people', 'performance', 'link']),
  });
  expect(relabelled.status).toBe('ok');
  if (relabelled.status === 'ok') expect(relabelled.changedConnections[0]?.revision).toBe(3);

  expectInvalid(
    apply({
      patch: { ...emptyPatch(), updateCards: [{ id: 'performance', description: 'Changed.' }] },
      currentCards: [peopleCard(), performanceCard({ revision: Number.MAX_SAFE_INTEGER })],
    }),
  );
});

test('applyKnowledgePatch merges overlapping discussions and preserves disjoint accounts', () => {
  const current = performanceCard({
    discussions: [
      { summary: 'Old performance account.', sources: [refA] },
      { summary: 'Unrelated account.', sources: [refC] },
    ],
  });
  const result = apply({
    patch: {
      ...emptyPatch(),
      updateCards: [
        {
          id: 'performance',
          discussion: { summary: 'Revised performance account.', sources: [{ handle: 'a1' }, { handle: 'b1' }] },
        },
      ],
    },
    currentCards: [peopleCard(), current],
  });
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') return;
  expect(result.changedCards[0]?.revision).toBe(3);
  expect(result.changedCards[0]?.discussions).toEqual([
    { summary: 'Revised performance account.', sources: [refA, refB] },
    { summary: 'Unrelated account.', sources: [refC] },
  ]);
});

test('applyKnowledgePatch deduplicates exact source locators', () => {
  const result = apply({
    patch: {
      ...emptyPatch(),
      createCards: [
        {
          ...workedPatch().createCards[0]!,
          discussion: { summary: 'Account.', sources: [{ handle: 'a1' }, { handle: 'a1' }] },
        },
      ],
    },
    newCardIds: ['new-card'],
  });
  expect(result.status).toBe('ok');
  if (result.status === 'ok') expect(result.changedCards[0]?.discussions[0]?.sources).toEqual([refA]);
});

test('applyKnowledgePatch validates inference proof for updated connection sources', () => {
  const peopleWithB = peopleCard({ discussions: [{ summary: 'People account.', sources: [refB] }] });
  const existing: KnowledgeConnection = {
    id: 'link',
    fromId: 'performance',
    toId: 'people',
    directed: false,
    label: 'Link',
    explanation: 'Link explanation.',
    origin: 'inference',
    fromSources: [refA],
    toSources: [refB],
    revision: 1,
  };
  const base = {
    currentCards: [peopleWithB, performanceCard()],
    currentConnections: [existing],
    presentedGraphIds: new Set(['people', 'performance', 'link']),
  };
  expectInvalid(
    apply({
      ...base,
      patch: { ...emptyPatch(), updateConnections: [{ id: 'link', fromSources: [{ handle: 'c1' }] }] },
    }),
  );
  const narrow = apply({
    ...base,
    patch: { ...emptyPatch(), updateConnections: [{ id: 'link', fromSources: [{ handle: 'a-narrow' }] }] },
  });
  expect(narrow.status).toBe('ok');
  if (narrow.status === 'ok') expect(narrow.changedConnections[0]?.revision).toBe(2);
});

test('applyKnowledgePatch rejects a forbidden parentId field on an otherwise-valid update', () => {
  expectInvalid(
    apply({
      patch: {
        ...workedPatch(),
        updateCards: [{ id: 'performance', title: 'Performance', parentId: 'people' }],
      },
      newCardIds: ['card-intervention'],
      newConnectionIds: ['conn-intervention'],
    }),
  );
});

test('applyKnowledgePatch returns no change for SQL-style DTO key order', () => {
  // decodeCardRow / decodeConnectionRow put revision last, after payload fields.
  const sqlStylePerformance: KnowledgeCard = {
    id: 'performance',
    parentId: 'people',
    title: 'Performance',
    description: 'Performance topics.',
    aliases: ['performance issues'],
    discussions: [{ summary: 'The junior engineer missed the feature flag.', sources: [refA] }],
    summary: {
      markdown: '# Performance',
      openQuestions: [],
      generatedFromRevision: 2,
      sources: [refA],
    },
    revision: 2,
  };
  const cardResult = apply({
    patch: {
      ...emptyPatch(),
      updateCards: [
        {
          id: 'performance',
          title: 'Performance',
          description: 'Performance topics.',
          aliases: ['performance issues'],
          discussion: { summary: 'The junior engineer missed the feature flag.', sources: [{ handle: 'a1' }] },
        },
      ],
    },
    currentCards: [peopleCard(), sqlStylePerformance],
  });
  expect(cardResult).toEqual({ status: 'ok', changedCards: [], changedConnections: [] });

  const sqlStyleLink: KnowledgeConnection = {
    id: 'link',
    fromId: 'performance',
    toId: 'people',
    directed: false,
    label: 'Link',
    explanation: 'Link explanation.',
    origin: 'discussion',
    fromSources: [refA],
    toSources: [refB],
    revision: 2,
  };
  const connectionResult = apply({
    patch: {
      ...emptyPatch(),
      updateConnections: [{ id: 'link', label: 'Link', explanation: 'Link explanation.' }],
    },
    currentConnections: [sqlStyleLink],
    presentedGraphIds: new Set(['people', 'performance', 'link']),
  });
  expect(connectionResult).toEqual({ status: 'ok', changedCards: [], changedConnections: [] });
});

test('applyKnowledgePatch inference proof requires span containment on the same locator and version', () => {
  // A disjoint span on the same message is not proof.
  expectInvalid(
    apply({
      patch: {
        ...workedPatch(),
        createConnections: [{ ...workedPatch().createConnections[0]!, fromSources: [{ handle: 'a-disjoint' }] }],
      },
      newCardIds: ['card-intervention'],
      newConnectionIds: ['conn-intervention'],
    }),
  );
  // Every source on a side must be proven, not only one of them.
  expectInvalid(
    apply({
      patch: {
        ...workedPatch(),
        createConnections: [
          { ...workedPatch().createConnections[0]!, fromSources: [{ handle: 'a-narrow' }, { handle: 'c1' }] },
        ],
      },
      newCardIds: ['card-intervention'],
      newConnectionIds: ['conn-intervention'],
    }),
  );
  // A full-message source is not contained in a partial authorized span.
  expectInvalid(
    apply({
      patch: {
        ...workedPatch(),
        createConnections: [{ ...workedPatch().createConnections[0]!, fromSources: [{ handle: 'a-full' }] }],
      },
      newCardIds: ['card-intervention'],
      newConnectionIds: ['conn-intervention'],
    }),
  );
  // A full-message authorized source contains a narrow source.
  const fullAuthorized = apply({
    patch: {
      ...workedPatch(),
      createConnections: [{ ...workedPatch().createConnections[0]!, toSources: [{ handle: 'b-narrow' }] }],
    },
    newCardIds: ['card-intervention'],
    newConnectionIds: ['conn-intervention'],
  });
  expect(fullAuthorized.status).toBe('ok');
  if (fullAuthorized.status === 'ok') expect(fullAuthorized.changedConnections[0]?.toSources).toEqual([refBNarrow]);

  const alpha = peopleCard({ id: 'alpha', title: 'Alpha', discussions: [{ summary: 'Alpha passage.', sources: [passageRef] }] });
  const beta = peopleCard({ id: 'beta', title: 'Beta', parentId: null, discussions: [{ summary: 'Beta account.', sources: [refB] }] });
  const passageBase = { currentCards: [alpha, beta], presentedGraphIds: new Set(['alpha', 'beta']), newConnectionIds: ['link'] };
  const passageCreate = (fromHandle: string) => ({
    from: { kind: 'existing' as const, id: 'alpha' },
    to: { kind: 'existing' as const, id: 'beta' },
    directed: false,
    label: 'Passage link',
    explanation: 'Passage evidence.',
    origin: 'inference' as const,
    fromSources: [{ handle: fromHandle }],
    toSources: [{ handle: 'b1' }],
  });
  // A disjoint span on the same page is not proof.
  expectInvalid(apply({ ...passageBase, patch: { ...emptyPatch(), createConnections: [passageCreate('p-disjoint')] } }));
  // A partially overlapping span that extends past the authorized span is not contained.
  expectInvalid(apply({ ...passageBase, patch: { ...emptyPatch(), createConnections: [passageCreate('p-overlap')] } }));
  // A different page or version is a different locator.
  expectInvalid(apply({ ...passageBase, patch: { ...emptyPatch(), createConnections: [passageCreate('p-other-page')] } }));
  expectInvalid(apply({ ...passageBase, patch: { ...emptyPatch(), createConnections: [passageCreate('p-other-version')] } }));
  const exact = apply({ ...passageBase, patch: { ...emptyPatch(), createConnections: [passageCreate('p1')] } });
  expect(exact.status).toBe('ok');
});

test('applyKnowledgePatch checks inference proof for every changed inferred connection', () => {
  const peopleWithB = peopleCard({ discussions: [{ summary: 'People account.', sources: [refB] }] });
  const base = {
    currentCards: [peopleWithB, performanceCard()],
    presentedGraphIds: new Set(['people', 'performance', 'link']),
  };
  const unproven: KnowledgeConnection = {
    id: 'link',
    fromId: 'performance',
    toId: 'people',
    directed: false,
    label: 'Link',
    explanation: 'Link explanation.',
    origin: 'inference',
    fromSources: [refC],
    toSources: [refB],
    revision: 1,
  };
  // A label-only update still changes the connection, so proof is rechecked.
  expectInvalid(
    apply({ ...base, currentConnections: [unproven], patch: { ...emptyPatch(), updateConnections: [{ id: 'link', label: 'New label' }] } }),
  );
  const proven: KnowledgeConnection = { ...unproven, fromSources: [refA] };
  const relabelled = apply({
    ...base,
    currentConnections: [proven],
    patch: { ...emptyPatch(), updateConnections: [{ id: 'link', label: 'New label' }] },
  });
  expect(relabelled.status).toBe('ok');
  if (relabelled.status === 'ok') expect(relabelled.changedConnections[0]?.revision).toBe(2);
});

test('applyKnowledgePatch requires evidence on at least one side for non-inferred creates', () => {
  const create = (fromSources: { handle: string }[], toSources: { handle: string }[]) => ({
    from: { kind: 'existing' as const, id: 'performance' },
    to: { kind: 'existing' as const, id: 'people' },
    directed: false,
    label: 'Evidence link',
    explanation: 'Evidence.',
    origin: 'discussion' as const,
    fromSources,
    toSources,
  });
  expectInvalid(
    apply({ patch: { ...emptyPatch(), createConnections: [create([], [])] }, newConnectionIds: ['link'] }),
  );
  const oneSide = apply({
    patch: { ...emptyPatch(), createConnections: [create([{ handle: 'a1' }], [])] },
    newConnectionIds: ['link'],
  });
  expect(oneSide.status).toBe('ok');
});

test('applyKnowledgePatch merges discussions only on overlapping spans of the same locator', () => {
  const withDiscussions = (sources: KnowledgeSourceRef[], summary = 'Old account.') =>
    performanceCard({ discussions: [{ summary, sources }] });
  const update = (handle: string) => ({
    id: 'performance',
    discussion: { summary: 'Revised account.', sources: [{ handle }] },
  });

  // Disjoint spans on the same message stay separate accounts.
  const disjoint = apply({
    patch: { ...emptyPatch(), updateCards: [update('a-disjoint')] },
    currentCards: [peopleCard(), withDiscussions([refA])],
  });
  expect(disjoint.status).toBe('ok');
  if (disjoint.status === 'ok') {
    expect(disjoint.changedCards[0]?.discussions).toEqual([
      { summary: 'Old account.', sources: [refA] },
      { summary: 'Revised account.', sources: [refADisjoint] },
    ]);
  }
  // Disjoint spans on the same passage page stay separate accounts.
  const disjointPage = apply({
    patch: { ...emptyPatch(), updateCards: [update('p-disjoint')] },
    currentCards: [peopleCard(), withDiscussions([passageRef])],
  });
  expect(disjointPage.status).toBe('ok');
  if (disjointPage.status === 'ok') expect(disjointPage.changedCards[0]?.discussions).toHaveLength(2);
  // Overlapping passage spans merge.
  const overlapping = apply({
    patch: { ...emptyPatch(), updateCards: [update('p-overlap')] },
    currentCards: [peopleCard(), withDiscussions([passageRef])],
  });
  expect(overlapping.status).toBe('ok');
  if (overlapping.status === 'ok') {
    expect(overlapping.changedCards[0]?.discussions).toEqual([
      { summary: 'Revised account.', sources: [passageRef, passageOverlap] },
    ]);
  }
  // A full-message incoming source overlaps a spanned existing source.
  const fullMessage = apply({
    patch: { ...emptyPatch(), updateCards: [update('a-full')] },
    currentCards: [peopleCard(), withDiscussions([refANarrow])],
  });
  expect(fullMessage.status).toBe('ok');
  if (fullMessage.status === 'ok') {
    expect(fullMessage.changedCards[0]?.discussions).toEqual([
      { summary: 'Revised account.', sources: [refANarrow, refAFull] },
    ]);
  }
});

test('applyKnowledgePatch does not merge discussions across versions or pages', () => {
  const withDiscussions = (sources: KnowledgeSourceRef[]) =>
    performanceCard({ discussions: [{ summary: 'Old account.', sources }] });
  const update = (handle: string) => ({
    id: 'performance',
    discussion: { summary: 'Revised account.', sources: [{ handle }] },
  });
  const otherVersion = apply({
    patch: { ...emptyPatch(), updateCards: [update('a-other-version')] },
    currentCards: [peopleCard(), withDiscussions([refA])],
  });
  expect(otherVersion.status).toBe('ok');
  if (otherVersion.status === 'ok') expect(otherVersion.changedCards[0]?.discussions).toHaveLength(2);
  const otherPage = apply({
    patch: { ...emptyPatch(), updateCards: [update('p-other-page')] },
    currentCards: [peopleCard(), withDiscussions([passageRef])],
  });
  expect(otherPage.status).toBe('ok');
  if (otherPage.status === 'ok') expect(otherPage.changedCards[0]?.discussions).toHaveLength(2);
  const otherPassageVersion = apply({
    patch: { ...emptyPatch(), updateCards: [update('p-other-version')] },
    currentCards: [peopleCard(), withDiscussions([passageRef])],
  });
  expect(otherPassageVersion.status).toBe('ok');
  if (otherPassageVersion.status === 'ok') expect(otherPassageVersion.changedCards[0]?.discussions).toHaveLength(2);
});

for (const origin of ['discussion', 'material', 'inference'] as const) {
  test(`connection updates preserve required evidence for ${origin}`, () => {
    const connection: KnowledgeConnection = {
      id: 'link', fromId: 'performance', toId: 'people', directed: true,
      label: 'Link', explanation: 'Link explanation.', origin,
      fromSources: [refA], toSources: [refB], revision: 1,
    };
    const base = {
      currentCards: [performanceCard(), peopleCard({ discussions: [{ summary: 'People account.', sources: [refB] }] })],
      currentConnections: [connection],
      presentedGraphIds: new Set(['performance', 'people', 'link']),
    };
    expectInvalid(apply({
      ...base,
      patch: { ...emptyPatch(), updateConnections: [{ id: 'link', fromSources: [], toSources: [] }] },
    }));
    const partial = apply({
      ...base,
      patch: { ...emptyPatch(), updateConnections: [{ id: 'link', fromSources: [] }] },
    });
    if (origin === 'inference') expectInvalid(partial);
    else expect(partial.status).toBe('ok');
  });
}
