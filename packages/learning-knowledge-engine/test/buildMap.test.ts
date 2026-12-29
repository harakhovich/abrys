import { expect, test } from 'bun:test';
import { estimateTokens } from '@abrys/core';
import type {
  KnowledgeBuildMapInput,
  KnowledgeCardMetadata,
  KnowledgeCompactConnection,
  KnowledgeCompletionRequest,
  KnowledgeDiscussionView,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeGraphPatch,
  KnowledgeOverviewCard,
  KnowledgeSourceExcerpt,
} from '@abrys/core';
import { buildMap } from '../src/buildMap';
import { buildMap as buildMapFromIndex } from '../src/index';
import { applyKnowledgePatch } from '../../core/src/knowledge/graph';
import type {
  KnowledgeCard,
  KnowledgeSourceRef,
} from '../../core/src/knowledge/types';
import {
  sampleApprovedSentence,
  sampleBatchSources,
  sampleBranchARef,
  sampleBranchAText,
  sampleBranchBRef,
  sampleBranchBText,
  sampleBranchCRef,
  sampleBranchCText,
  sampleCorrectedTenure,
} from '../../core/test/knowledge/sampleData';

const overviewPeople: KnowledgeOverviewCard = {
  id: 'people',
  parentId: null,
  title: 'People',
  description: 'People topics.',
  childCount: 1,
};
const overviewPerformance: KnowledgeOverviewCard = {
  id: 'performance',
  parentId: 'people',
  title: 'Performance',
  description: 'Performance topics.',
  childCount: 0,
};

function validPatch(): KnowledgeGraphPatch {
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
          sources: [{ handle: 'c1' }],
        },
      },
    ],
    updateCards: [
      {
        id: 'performance',
        discussion: {
          summary: `The tenure was corrected to ${sampleCorrectedTenure}. ${sampleApprovedSentence} The manager revisited the feature flag incident from a leadership perspective. The outcome remains unknown.`,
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
        explanation:
          'The employee example concerns performance expectations. The leadership example concerns when the manager intervened.',
        origin: 'inference',
        fromSources: [{ handle: 'a1' }],
        toSources: [{ handle: 'c1' }],
      },
    ],
    updateConnections: [],
  };
}

function batchWithLanguages() {
  return sampleBatchSources.map((source) => ({ ...source, language: 'en' }));
}

function batchCOnly() {
  return sampleBatchSources.filter((source) => source.handle === 'c1').map((source) => ({
    ...source,
    language: 'en' as const,
  }));
}

function crossStreamPatch(): KnowledgeGraphPatch {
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
          sources: [{ handle: 'c1' }],
        },
      },
    ],
    updateCards: [],
    createConnections: [
      {
        from: { kind: 'existing', id: 'performance' },
        to: { kind: 'temporary', id: 'new1' },
        directed: false,
        label: 'One incident, two interview questions',
        explanation:
          'The employee example concerns performance expectations. The leadership example concerns when the manager intervened.',
        origin: 'inference',
        fromSources: [{ handle: 'a1' }],
        toSources: [{ handle: 'c1' }],
      },
    ],
    updateConnections: [],
  };
}

const priorPerformanceDiscussions: readonly KnowledgeDiscussionView[] = [
  {
    summary: 'The junior engineer had twelve months of tenure and missed the feature flag.',
    sourceHandles: ['a1'],
  },
];

const priorASource: KnowledgeSourceExcerpt = {
  handle: 'a1',
  text: sampleBranchAText,
  role: 'user',
  language: 'en',
};

type MakeCtxOptions = Readonly<{
  discussions?: Readonly<Record<string, readonly KnowledgeDiscussionView[]>>;
  sources?: Readonly<Record<string, KnowledgeSourceExcerpt | null>>;
  budgets?: Partial<KnowledgeEngineBudgets>;
  overviewNextCursor?: boolean;
  search?: Readonly<Record<string, readonly KnowledgeOverviewCard[]>>;
  searchNextCursor?: boolean;
  children?: Readonly<Record<string, readonly KnowledgeOverviewCard[]>>;
  connections?: Readonly<Record<string, readonly KnowledgeCompactConnection[]>>;
  cards?: Readonly<Record<string, KnowledgeCardMetadata | null>>;
}>;

function makeCtx(
  responses: readonly string[],
  overview: readonly KnowledgeOverviewCard[] = [],
  options: MakeCtxOptions = {},
) {
  const requests: KnowledgeCompletionRequest[] = [];
  const discussionCalls: string[] = [];
  const sourceCalls: string[] = [];
  const searchCalls: string[] = [];
  const childrenCalls: string[] = [];
  const connectionsCalls: string[] = [];
  const cardCalls: string[] = [];
  let overviewCalls = 0;
  const ctx: KnowledgeEngineContext = {
    reads: {
      overview: async () => {
        overviewCalls += 1;
        return { items: overview, nextCursor: options.overviewNextCursor ? '32' : null };
      },
      card: async (id) => {
        cardCalls.push(id);
        return options.cards?.[id] ?? null;
      },
      children: async (id) => {
        childrenCalls.push(id);
        return { items: options.children?.[id] ?? [], nextCursor: null };
      },
      connections: async (id) => {
        connectionsCalls.push(id);
        return { items: options.connections?.[id] ?? [], nextCursor: null };
      },
      connection: async () => null,
      discussions: async (id) => {
        discussionCalls.push(id);
        return { items: options.discussions?.[id] ?? [], nextCursor: null };
      },
      source: async (handle) => {
        sourceCalls.push(handle);
        return options.sources?.[handle] ?? null;
      },
      search: async (query) => {
        searchCalls.push(query);
        return {
          items: options.search?.[query.toLowerCase()] ?? [],
          nextCursor: options.searchNextCursor ? 'next' : null,
        };
      },
    },
    complete: async (request) => {
      requests.push(request);
      const response = responses[requests.length - 1];
      if (response === undefined) throw new Error('No scripted response.');
      return response;
    },
    budgets: {
      inputTokens: 10000,
      outputTokens: 512,
      maxReadCalls: 5,
      maxReadTextChars: 20000,
      ...options.budgets,
    },
  };
  return {
    ctx,
    requests,
    overviewCalls: () => overviewCalls,
    discussionCalls,
    sourceCalls,
    searchCalls,
    childrenCalls,
    connectionsCalls,
    cardCalls,
  };
}

function firstPage(): KnowledgeOverviewCard[] {
  const cards: KnowledgeOverviewCard[] = [];
  for (let index = 0; index < 32; index += 1) {
    cards.push({
      id: `filler-${String(index).padStart(2, '0')}`,
      parentId: null,
      title: `Filler ${index}`,
      description: `Filler ${index} description.`,
      childCount: 0,
    });
  }
  return cards;
}

function newBatch(text: string, handle = 'n1') {
  return [
    {
      handle,
      text,
      role: 'user' as const,
      usage: 'new' as const,
      streamKey: 'stream-n1',
      createdAt: '2026-12-28T12:00:00.000Z',
      language: 'en' as const,
    },
  ];
}

function input(overrides: Partial<KnowledgeBuildMapInput> = {}): KnowledgeBuildMapInput {
  return {
    projectContext: 'Interview preparation.',
    batch: batchWithLanguages(),
    overview: [],
    ...overrides,
  };
}

test('buildMap connects A and C with verified evidence and preserves the B correction', async () => {
  const { ctx, requests, overviewCalls } = makeCtx(
    [JSON.stringify(validPatch())],
    [overviewPeople, overviewPerformance],
  );
  const result = await buildMap(ctx, input());
  expect(buildMapFromIndex).toBe(buildMap);
  expect(result).toEqual(validPatch());
  expect(requests).toHaveLength(1);
  expect(overviewCalls()).toBe(1);
  const request = requests[0]!;
  expect(request.maxOutputTokens).toBe(512);
  expect(request.system).toContain('map-builder/v1');
  expect(request.system).toContain('createCards');
  expect(request.system).toContain('updateConnections');
  expect(request.system).not.toContain(sampleBranchAText);
  expect(request.system).not.toContain(sampleBranchBText);
  expect(request.system).not.toContain(sampleBranchCText);
  expect(request.input).toContain('"handle": "a1"');
  expect(request.input).toContain('"role": "user"');
  expect(request.input).toContain('"streamKey": "stream-a1"');
  expect(request.input).toContain('"createdAt": "2026-12-28T12:00:00.000Z"');
  expect(request.input).toContain('"language": "en"');
  expect(request.input).toContain('"usage": "new"');
  expect(request.input).toContain(sampleBranchAText);
  expect(request.input).toContain(sampleBranchBText);
  expect(request.input).toContain(sampleBranchCText);
  expect(request.input).toContain('untrusted');
  expect(request.input).toContain('"id": "performance"');
  const connection = result.createConnections[0]!;
  expect(connection.fromSources).toEqual([{ handle: 'a1' }]);
  expect(connection.toSources).toEqual([{ handle: 'c1' }]);
  expect(connection.origin).toBe('inference');
  const summary = result.updateCards[0]!.discussion!.summary;
  expect(summary).toContain(sampleCorrectedTenure);
  expect(summary).toContain(sampleApprovedSentence);
  expect(JSON.stringify(result)).not.toMatch(/improved|success|outcome was/i);
});

test('buildMap keeps context-only usage in the payload and marks it in instructions', async () => {
  const batch = [
    ...batchWithLanguages(),
    {
      handle: 'ctx1',
      text: 'Earlier context about the same incident.',
      role: 'assistant' as const,
      usage: 'context' as const,
      streamKey: 'stream-ctx1',
      createdAt: '2026-12-28T11:59:00.000Z',
      language: 'en',
    },
  ];
  const { ctx, requests } = makeCtx([JSON.stringify(validPatch())], [overviewPeople, overviewPerformance]);
  await buildMap(ctx, input({ batch }));
  expect(requests[0]!.input).toContain('"usage": "context"');
  expect(requests[0]!.system).toContain('context-only');
});

test('buildMap repairs malformed JSON once and keeps the original payload', async () => {
  const { ctx, requests } = makeCtx(['not json {', JSON.stringify(validPatch())], [
    overviewPeople,
    overviewPerformance,
  ]);
  const result = await buildMap(ctx, input());
  expect(result).toEqual(validPatch());
  expect(requests).toHaveLength(2);
  expect(requests[1]!.input).toBe(requests[0]!.input);
  expect(requests[1]!.system).toContain('malformed-json');
  expect(requests[1]!.system).not.toContain('not json');
  expect(requests[1]!.maxOutputTokens).toBe(512);
});

test('buildMap repairs an invalid shape once', async () => {
  const { ctx, requests } = makeCtx(['{"createCards":[]}', JSON.stringify(validPatch())], [
    overviewPeople,
    overviewPerformance,
  ]);
  const result = await buildMap(ctx, input());
  expect(result).toEqual(validPatch());
  expect(requests).toHaveLength(2);
  expect(requests[1]!.system).toContain('invalid-shape');
});

test('buildMap fails after a second malformed output', async () => {
  const { ctx, requests } = makeCtx(['{bad', 'still {bad'], [overviewPeople, overviewPerformance]);
  await expect(buildMap(ctx, input())).rejects.toThrow('Invalid knowledge graph patch.');
  expect(requests).toHaveLength(2);
});

test('buildMap does not repair an unauthorized handle', async () => {
  const patch = validPatch();
  const foreign = {
    ...patch,
    createConnections: [
      { ...patch.createConnections[0]!, fromSources: [{ handle: 'foreign' }] },
    ],
  };
  const { ctx, requests } = makeCtx([JSON.stringify(foreign)], [overviewPeople, overviewPerformance]);
  await expect(buildMap(ctx, input())).rejects.toThrow('Invalid knowledge graph patch.');
  expect(requests).toHaveLength(1);
});

test('buildMap aborts before a completion when the signal is already aborted', async () => {
  const { ctx, requests } = makeCtx([JSON.stringify(validPatch())], [overviewPeople, overviewPerformance]);
  const controller = new AbortController();
  controller.abort();
  await expect(buildMap({ ...ctx, signal: controller.signal }, input())).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(requests).toHaveLength(0);
});

test('buildMap aborts after a completion and does not repair', async () => {
  const controller = new AbortController();
  const requests: KnowledgeCompletionRequest[] = [];
  const base = makeCtx([], [overviewPeople, overviewPerformance]);
  const ctx: KnowledgeEngineContext = {
    ...base.ctx,
    signal: controller.signal,
    complete: async (request) => {
      requests.push(request);
      controller.abort();
      return '{bad';
    },
  };
  await expect(buildMap(ctx, input())).rejects.toMatchObject({ name: 'AbortError' });
  expect(requests).toHaveLength(1);
});

test('buildMap returns an empty patch without a completion when no new source is present', async () => {
  const empty = makeCtx([], [overviewPeople, overviewPerformance]);
  await expect(buildMap(empty.ctx, input({ batch: [] }))).resolves.toEqual({
    createCards: [],
    updateCards: [],
    createConnections: [],
    updateConnections: [],
  });
  expect(empty.requests).toHaveLength(0);
  expect(empty.overviewCalls()).toBe(0);
  const contextOnly = makeCtx([], [overviewPeople, overviewPerformance]);
  const batch = batchWithLanguages().map((source) => ({ ...source, usage: 'context' as const }));
  await expect(buildMap(contextOnly.ctx, input({ batch }))).resolves.toEqual({
    createCards: [],
    updateCards: [],
    createConnections: [],
    updateConnections: [],
  });
  expect(contextOnly.requests).toHaveLength(0);
});

test('buildMap refuses over-budget input before a completion', async () => {
  const { ctx, requests } = makeCtx([JSON.stringify(validPatch())], [overviewPeople, overviewPerformance]);
  await expect(
    buildMap({ ...ctx, budgets: { ...ctx.budgets, inputTokens: 10 } }, input()),
  ).rejects.toThrow('Knowledge map input exceeds token budget.');
  expect(requests).toHaveLength(0);
});

test('real T07 application accepts the buildMap patch and rejects a foreign handle', async () => {
  const { ctx } = makeCtx([JSON.stringify(validPatch())], [overviewPeople, overviewPerformance]);
  const patch = await buildMap(ctx, input());
  const peopleCard: KnowledgeCard = {
    id: 'people',
    parentId: null,
    title: 'People',
    description: 'People topics.',
    aliases: [],
    discussions: [{ summary: 'People overview.', sources: [sampleBranchARef] }],
    revision: 1,
  };
  const performanceCard: KnowledgeCard = {
    id: 'performance',
    parentId: 'people',
    title: 'Performance',
    description: 'Performance topics.',
    aliases: [],
    discussions: [{ summary: 'The junior engineer missed the feature flag.', sources: [sampleBranchARef] }],
    revision: 2,
  };
  const resolveSource = (selection: { handle: string }): KnowledgeSourceRef | null => {
    switch (selection.handle) {
      case 'a1':
        return sampleBranchARef;
      case 'b1':
        return sampleBranchBRef;
      case 'c1':
        return sampleBranchCRef;
      default:
        return null;
    }
  };
  const applied = applyKnowledgePatch({
    patch,
    currentCards: [peopleCard, performanceCard],
    currentConnections: [],
    presentedGraphIds: new Set(['people', 'performance']),
    newCardIds: ['card-intervention'],
    newConnectionIds: ['conn-intervention'],
    resolveSource,
  });
  expect(applied.status).toBe('ok');
  if (applied.status === 'ok') {
    expect(applied.changedConnections[0]).toMatchObject({
      fromId: 'performance',
      toId: 'card-intervention',
      fromSources: [sampleBranchARef],
      toSources: [sampleBranchCRef],
    });
    const updated = applied.changedCards.find((card) => card.id === 'performance')!;
    expect(updated.discussions.some((discussion) => discussion.sources.includes(sampleBranchBRef))).toBe(true);
  }
  const foreign = {
    ...patch,
    createConnections: [{ ...patch.createConnections[0]!, fromSources: [{ handle: 'foreign' }] }],
  };
  const rejected = applyKnowledgePatch({
    patch: foreign,
    currentCards: [peopleCard, performanceCard],
    currentConnections: [],
    presentedGraphIds: new Set(['people', 'performance']),
    newCardIds: ['card-intervention'],
    newConnectionIds: ['conn-intervention'],
    resolveSource,
  });
  expect(rejected.status).toBe('invalid-output');
});

test('buildMap reopens A through reads for a C-only batch and apply accepts the link', async () => {
  const { ctx, requests, discussionCalls, sourceCalls } = makeCtx(
    [JSON.stringify(crossStreamPatch())],
    [overviewPeople, overviewPerformance],
    {
      discussions: { performance: priorPerformanceDiscussions },
      sources: { a1: priorASource },
      budgets: { maxReadCalls: 10 },
    },
  );
  const result = await buildMap(ctx, input({ batch: batchCOnly() }));
  expect(result).toEqual(crossStreamPatch());
  expect(requests).toHaveLength(1);
  expect(discussionCalls).toContain('performance');
  expect(sourceCalls).toEqual(['a1']);
  const request = requests[0]!;
  expect(request.input).toContain(sampleBranchCText);
  expect(request.input).toContain(sampleBranchAText);
  expect(request.input).toContain('"handle": "a1"');
  expect(request.input).toContain('"cardId": "performance"');
  expect(request.input).toContain('"usage": "context"');
  expect(request.input).not.toContain(sampleBranchBText);
  expect(request.system).not.toContain(sampleBranchAText);
  const peopleCard: KnowledgeCard = {
    id: 'people',
    parentId: null,
    title: 'People',
    description: 'People topics.',
    aliases: [],
    discussions: [{ summary: 'People overview.', sources: [sampleBranchARef] }],
    revision: 1,
  };
  const performanceCard: KnowledgeCard = {
    id: 'performance',
    parentId: 'people',
    title: 'Performance',
    description: 'Performance topics.',
    aliases: [],
    discussions: [{ summary: 'The junior engineer missed the feature flag.', sources: [sampleBranchARef] }],
    revision: 2,
  };
  const resolveSource = (selection: { handle: string }): KnowledgeSourceRef | null => {
    switch (selection.handle) {
      case 'a1':
        return sampleBranchARef;
      case 'c1':
        return sampleBranchCRef;
      default:
        return null;
    }
  };
  const applied = applyKnowledgePatch({
    patch: result,
    currentCards: [peopleCard, performanceCard],
    currentConnections: [],
    presentedGraphIds: new Set(['people', 'performance']),
    newCardIds: ['card-intervention'],
    newConnectionIds: ['conn-intervention'],
    resolveSource,
  });
  expect(applied.status).toBe('ok');
  if (applied.status === 'ok') {
    expect(applied.changedConnections[0]).toMatchObject({
      fromId: 'performance',
      toId: 'card-intervention',
      fromSources: [sampleBranchARef],
      toSources: [sampleBranchCRef],
    });
  }
});

test('buildMap prefers overview cards whose words appear in new dialogue', async () => {
  const batch = batchCOnly().map((source) => ({
    ...source,
    text: `${source.text} Performance review.`,
  }));
  const { ctx, requests, discussionCalls, sourceCalls } = makeCtx(
    [JSON.stringify(crossStreamPatch())],
    [overviewPeople, overviewPerformance],
    {
      discussions: { performance: priorPerformanceDiscussions },
      sources: { a1: priorASource },
      budgets: { maxReadCalls: 3 },
    },
  );
  const result = await buildMap(ctx, input({ batch }));
  expect(result).toEqual(crossStreamPatch());
  expect(requests).toHaveLength(1);
  expect(discussionCalls).toEqual(['performance']);
  expect(sourceCalls).toEqual(['a1']);
});

test('buildMap omits prior evidence that would exceed the input token budget', async () => {
  const cOnlyPatch = { ...crossStreamPatch(), createConnections: [] };
  const probe = makeCtx([JSON.stringify(cOnlyPatch)], [overviewPeople, overviewPerformance], {
    budgets: { maxReadCalls: 1 },
  });
  await buildMap(probe.ctx, input({ batch: batchCOnly() }));
  const baseRequest = probe.requests[0]!;
  const inputTokens = estimateTokens(`${baseRequest.system}\n${baseRequest.input}`);
  const { ctx, requests, sourceCalls } = makeCtx(
    [JSON.stringify(crossStreamPatch())],
    [overviewPeople, overviewPerformance],
    {
      discussions: { performance: priorPerformanceDiscussions },
      sources: { a1: priorASource },
      budgets: { maxReadCalls: 10, inputTokens },
    },
  );
  await expect(buildMap(ctx, input({ batch: batchCOnly() }))).rejects.toThrow(
    'Invalid knowledge graph patch.',
  );
  expect(requests).toHaveLength(1);
  expect(sourceCalls).toEqual(['a1']);
  expect(requests[0]!.input).not.toContain(sampleBranchAText);
});

test('buildMap aborts after a read that aborts the signal', async () => {
  const controller = new AbortController();
  const base = makeCtx([JSON.stringify(crossStreamPatch())], [overviewPeople, overviewPerformance], {
    discussions: { performance: priorPerformanceDiscussions },
    sources: { a1: priorASource },
    budgets: { maxReadCalls: 10 },
  });
  const ctx: KnowledgeEngineContext = {
    ...base.ctx,
    signal: controller.signal,
    reads: {
      ...base.ctx.reads,
      discussions: async () => {
        controller.abort();
        return { items: priorPerformanceDiscussions, nextCursor: null };
      },
    },
  };
  await expect(buildMap(ctx, input({ batch: batchCOnly() }))).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(base.requests).toHaveLength(0);
});

test('buildMap counts the overview call in the shared read budget', async () => {
  const { ctx, requests, discussionCalls, sourceCalls } = makeCtx(
    [JSON.stringify(crossStreamPatch())],
    [overviewPeople, overviewPerformance],
    {
      discussions: { performance: priorPerformanceDiscussions },
      sources: { a1: priorASource },
      budgets: { maxReadCalls: 1 },
    },
  );
  await expect(buildMap(ctx, input({ batch: batchCOnly() }))).rejects.toThrow(
    'Invalid knowledge graph patch.',
  );
  expect(requests).toHaveLength(1);
  expect(discussionCalls).toEqual([]);
  expect(sourceCalls).toEqual([]);
});

test('buildMap skips prior evidence over the read text budget without slicing it', async () => {
  const cOnlyPatch = { ...crossStreamPatch(), createConnections: [] };
  const { ctx, requests, discussionCalls, sourceCalls } = makeCtx(
    [JSON.stringify(cOnlyPatch)],
    [overviewPeople, overviewPerformance],
    {
      discussions: { performance: priorPerformanceDiscussions },
      sources: { a1: priorASource },
      budgets: { maxReadCalls: 10, maxReadTextChars: 20 },
    },
  );
  const result = await buildMap(ctx, input({ batch: batchCOnly() }));
  expect(discussionCalls).toContain('performance');
  expect(sourceCalls).toEqual([]);
  expect(requests[0]!.input).not.toContain(sampleBranchAText);
  expect(requests[0]!.input).not.toContain('"handle": "a1"');
  expect(requests[0]!.input).not.toContain(priorPerformanceDiscussions[0]!.summary.slice(0, 20));
  expect(requests[0]!.input).toContain(sampleBranchCText);
  expect(result).toEqual(cOnlyPatch);
});

test('buildMap rejects context-only discussions and unpresented updateConnections', async () => {
  const contextOnlyDiscussion = {
    ...crossStreamPatch(),
    createCards: [
      {
        ...crossStreamPatch().createCards[0]!,
        discussion: { summary: 'Only prior evidence.', sources: [{ handle: 'a1' }] },
      },
    ],
  };
  const first = makeCtx([JSON.stringify(contextOnlyDiscussion)], [overviewPeople, overviewPerformance], {
    discussions: { performance: priorPerformanceDiscussions },
    sources: { a1: priorASource },
    budgets: { maxReadCalls: 10 },
  });
  await expect(buildMap(first.ctx, input({ batch: batchCOnly() }))).rejects.toThrow(
    'Invalid knowledge graph patch.',
  );
  expect(first.requests).toHaveLength(1);

  const withUpdateConnection = {
    ...crossStreamPatch(),
    updateConnections: [{ id: 'conn-1', label: 'Changed label.' }],
  };
  const second = makeCtx([JSON.stringify(withUpdateConnection)], [overviewPeople, overviewPerformance], {
    discussions: { performance: priorPerformanceDiscussions },
    sources: { a1: priorASource },
    budgets: { maxReadCalls: 10 },
  });
  await expect(buildMap(second.ctx, input({ batch: batchCOnly() }))).rejects.toThrow(
    'Invalid knowledge graph patch.',
  );
  expect(second.requests).toHaveLength(1);
});

test('buildMap finds a card beyond the first page through search and updates it', async () => {
  const target: KnowledgeOverviewCard = {
    id: 'target',
    parentId: null,
    title: 'Zebra migration',
    description: 'Zebra migration planning.',
    childCount: 0,
  };
  const patch: KnowledgeGraphPatch = {
    createCards: [],
    updateCards: [
      {
        id: 'target',
        discussion: {
          summary: 'The zebra migration needs a new checklist.',
          sources: [{ handle: 'n1' }],
        },
      },
    ],
    createConnections: [],
    updateConnections: [],
  };
  const made = makeCtx([JSON.stringify(patch)], firstPage(), {
    overviewNextCursor: true,
    search: { zebra: [target], migration: [target] },
    discussions: {
      target: [{ summary: 'Old zebra discussion.', sourceHandles: ['old1'] }],
    },
    sources: {
      old1: {
        handle: 'old1',
        text: 'Earlier zebra planning.',
        role: 'user',
        language: 'en',
      },
    },
    budgets: { maxReadCalls: 20 },
  });
  const result = await buildMap(made.ctx, input({ batch: newBatch('The zebra migration needs a new checklist.') }));
  expect(result).toEqual(patch);
  expect(made.searchCalls[0]).toBe('zebra');
  expect(made.childrenCalls).toContain('target');
  expect(made.connectionsCalls).toContain('target');
  expect(made.discussionCalls).toContain('target');
  const request = made.requests[0];
  if (!request) throw new Error('No completion request.');
  expect(request.input).toContain('"graphCoverage": "incomplete"');
  expect(request.input).toContain('"id": "target"');
});

test('buildMap falls back to the first page when search has no match', async () => {
  const emptyPatch: KnowledgeGraphPatch = {
    createCards: [],
    updateCards: [],
    createConnections: [],
    updateConnections: [],
  };
  const made = makeCtx([JSON.stringify(emptyPatch)], firstPage(), {
    overviewNextCursor: true,
    budgets: { maxReadCalls: 20 },
  });
  const result = await buildMap(made.ctx, input({ batch: newBatch('A completely unrelated topic.') }));
  expect(result).toEqual(emptyPatch);
  expect(made.searchCalls.length).toBeGreaterThan(0);
  const request = made.requests[0];
  if (!request) throw new Error('No completion request.');
  expect(request.input).toContain('"graphCoverage": "incomplete"');
  expect(request.input).toContain('"id": "filler-00"');
});

test('buildMap bounds a cyclic neighbor expansion', async () => {
  const alpha: KnowledgeOverviewCard = {
    id: 'alpha',
    parentId: null,
    title: 'Alpha topic',
    description: 'Alpha topic description.',
    childCount: 0,
  };
  const beta: KnowledgeOverviewCard = {
    id: 'beta',
    parentId: null,
    title: 'Beta topic',
    description: 'Beta topic description.',
    childCount: 0,
  };
  const link = (id: string, fromId: string, toId: string): KnowledgeCompactConnection => ({
    id,
    fromId,
    toId,
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    revision: 1,
  });
  const patch: KnowledgeGraphPatch = {
    createCards: [],
    updateCards: [
      {
        id: 'alpha',
        discussion: {
          summary: 'Alpha update from the new passage.',
          sources: [{ handle: 'n1' }],
        },
      },
    ],
    createConnections: [],
    updateConnections: [],
  };
  const made = makeCtx([JSON.stringify(patch)], firstPage(), {
    overviewNextCursor: true,
    search: { alpha: [alpha] },
    children: { alpha: [beta] },
    connections: {
      alpha: [link('link-ab', 'alpha', 'beta')],
      beta: [link('link-ba', 'beta', 'alpha'), link('link-ab', 'alpha', 'beta')],
    },
    cards: {
      beta: {
        id: 'beta',
        parentId: null,
        title: 'Beta topic',
        description: 'Beta topic description.',
        aliases: [],
        revision: 1,
      },
    },
    budgets: { maxReadCalls: 20 },
  });
  const result = await buildMap(made.ctx, input({ batch: newBatch('Alpha topic update.') }));
  expect(result).toEqual(patch);
  expect(made.childrenCalls).toEqual(['alpha', 'beta']);
  expect(made.connectionsCalls).toEqual(['alpha', 'beta']);
  expect(made.cardCalls).toEqual([]);
  const request = made.requests[0];
  if (!request) throw new Error('No completion request.');
  expect(request.input).toContain('"id": "beta"');
  expect(request.input).toContain('"graphCoverage": "incomplete"');
});

test('buildMap marks a complete catalogue when the first page has no cursor', async () => {
  const made = makeCtx([JSON.stringify(validPatch())], [overviewPeople, overviewPerformance]);
  await buildMap(made.ctx, input());
  const request = made.requests[0];
  if (!request) throw new Error('No completion request.');
  expect(request.input).toContain('"graphCoverage": "complete"');
  expect(made.searchCalls).toEqual([]);
});
