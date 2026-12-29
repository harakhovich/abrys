import { expect, test } from 'bun:test';
import type {
  KnowledgeBuildChatContextInput,
  KnowledgeCardMetadata,
  KnowledgeCompactConnection,
  KnowledgeCompletionRequest,
  KnowledgeConnectionView,
  KnowledgeDiscussionView,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeOverviewCard,
  KnowledgeSourceExcerpt,
} from '@abrys/core';
import { buildChatContext } from '../src/buildChatContext';
import {
  buildChatContext as buildChatContextFromIndex,
  buildMap,
  generateNotes,
  generateSummary,
} from '../src/index';
import {
  sampleApprovedSentence,
  sampleBranchAText,
  sampleBranchBText,
  sampleBranchCText,
  sampleCorrectedTenure,
} from '../../core/test/knowledge/sampleData';

const cardPerformance: KnowledgeCardMetadata = {
  id: 'performance',
  parentId: null,
  title: 'Performance',
  description: 'Performance discussion for the junior engineer.',
  aliases: ['Performance review'],
  revision: 1,
};
const cardIntervention: KnowledgeCardMetadata = {
  id: 'intervention',
  parentId: null,
  title: 'Intervention timing',
  description: 'When the manager intervened.',
  aliases: [],
  revision: 1,
};
const cardFeatureFlag: KnowledgeCardMetadata = {
  id: 'feature-flag',
  parentId: 'performance',
  title: 'Feature flag',
  description: 'The missed feature flag.',
  aliases: ['Flag'],
  revision: 1,
};
const cardHardware: KnowledgeCardMetadata = {
  id: 'hardware',
  parentId: null,
  title: 'Hardware',
  description: 'Hardware used for the work.',
  aliases: [],
  revision: 1,
};
const cardLaptop: KnowledgeCardMetadata = {
  id: 'laptop',
  parentId: 'hardware',
  title: 'Laptop machine',
  description: 'The laptop machine used for local development.',
  aliases: [],
  revision: 1,
};
const cardServer: KnowledgeCardMetadata = {
  id: 'server',
  parentId: 'hardware',
  title: 'Server machine',
  description: 'The server machine used for deployment.',
  aliases: [],
  revision: 1,
};

const performanceDiscussions: KnowledgeDiscussionView[] = [
  {
    summary: 'The junior engineer had twelve months of tenure and missed the feature flag.',
    sourceHandles: ['a1'],
  },
  {
    summary: `The tenure was corrected to ${sampleCorrectedTenure}. ${sampleApprovedSentence}`,
    sourceHandles: ['b1'],
  },
];
const interventionDiscussions: KnowledgeDiscussionView[] = [
  { summary: 'The manager waited too long to intervene in the same incident.', sourceHandles: ['c1'] },
  { summary: 'The assistant suggested waiting before intervening.', sourceHandles: ['adv1'] },
];
const featureFlagDiscussions: KnowledgeDiscussionView[] = [
  { summary: 'The feature flag was missed in the same incident.', sourceHandles: ['a1'] },
];

const connIncident: KnowledgeConnectionView = {
  id: 'conn-incident',
  fromId: 'performance',
  toId: 'intervention',
  directed: false,
  label: 'One incident, two perspectives',
  explanation: 'One incident raises two interview questions.',
  origin: 'inference',
  fromSourceHandles: ['a1'],
  toSourceHandles: ['c1'],
  revision: 1,
};

const compactIncident: KnowledgeCompactConnection = {
  id: 'conn-incident',
  fromId: 'performance',
  toId: 'intervention',
  directed: false,
  label: 'One incident, two perspectives',
  explanation: 'One incident raises two interview questions.',
  origin: 'inference',
  revision: 1,
};
const compactFlag: KnowledgeCompactConnection = {
  id: 'conn-flag',
  fromId: 'performance',
  toId: 'feature-flag',
  directed: false,
  label: 'Missed flag',
  explanation: 'The missed flag belongs to the performance incident.',
  origin: 'discussion',
  revision: 1,
};

const overviewLaptop: KnowledgeOverviewCard = {
  id: 'laptop',
  parentId: 'hardware',
  title: 'Laptop machine',
  description: 'The laptop machine used for local development.',
  childCount: 0,
};
const overviewServer: KnowledgeOverviewCard = {
  id: 'server',
  parentId: 'hardware',
  title: 'Server machine',
  description: 'The server machine used for deployment.',
  childCount: 0,
};
const overviewFeatureFlag: KnowledgeOverviewCard = {
  id: 'feature-flag',
  parentId: 'performance',
  title: 'Feature flag',
  description: 'The missed feature flag.',
  childCount: 0,
};

const excerpts: Readonly<Record<string, KnowledgeSourceExcerpt>> = {
  a1: { handle: 'a1', text: sampleBranchAText, role: 'user', language: 'en' },
  b1: { handle: 'b1', text: sampleBranchBText, role: 'user', language: 'en' },
  c1: { handle: 'c1', text: sampleBranchCText, role: 'user', language: 'en' },
  adv1: {
    handle: 'adv1',
    text: 'I suggested waiting before intervening.',
    role: 'assistant',
    language: 'en',
  },
  h1: { handle: 'h1', text: 'The hardware setup is not specified in this excerpt.', role: 'user' },
};

type MakeCtxOptions = Readonly<{
  cards?: Readonly<Record<string, KnowledgeCardMetadata | null>>;
  discussions?: Readonly<Record<string, KnowledgeDiscussionView[]>>;
  connections?: Readonly<Record<string, KnowledgeConnectionView | null>>;
  compactConnections?: Readonly<Record<string, KnowledgeCompactConnection[]>>;
  children?: Readonly<Record<string, KnowledgeOverviewCard[]>>;
  sources?: Readonly<Record<string, KnowledgeSourceExcerpt | null>>;
  search?: Readonly<Record<string, KnowledgeOverviewCard[]>>;
  budgets?: Partial<KnowledgeEngineBudgets>;
  onCard?: (id: string) => void;
  onDiscussion?: (id: string) => void;
  onConnection?: (id: string) => void;
  onConnections?: (id: string) => void;
  onChildren?: (id: string) => void;
  onSource?: (handle: string) => void;
  onSearch?: (query: string) => void;
  onComplete?: (request: KnowledgeCompletionRequest) => void;
}>;

function makeCtx(options: MakeCtxOptions = {}) {
  const requests: KnowledgeCompletionRequest[] = [];
  const cardCalls: string[] = [];
  const discussionCalls: string[] = [];
  const connectionCalls: string[] = [];
  const connectionsCalls: string[] = [];
  const childrenCalls: string[] = [];
  const searchCalls: string[] = [];
  const sourceCalls: string[] = [];
  const cards: Readonly<Record<string, KnowledgeCardMetadata | null>> = {
    performance: cardPerformance,
    intervention: cardIntervention,
    'feature-flag': cardFeatureFlag,
    hardware: cardHardware,
    laptop: cardLaptop,
    server: cardServer,
    ...options.cards,
  };
  const discussions: Readonly<Record<string, KnowledgeDiscussionView[]>> = {
    performance: performanceDiscussions,
    intervention: interventionDiscussions,
    'feature-flag': featureFlagDiscussions,
    hardware: [{ summary: 'Hardware setup is discussed.', sourceHandles: ['h1'] }],
    ...options.discussions,
  };
  const connections: Readonly<Record<string, KnowledgeConnectionView | null>> = {
    'conn-incident': connIncident,
    ...options.connections,
  };
  const compactConnections: Readonly<Record<string, KnowledgeCompactConnection[]>> = {
    performance: [compactIncident, compactFlag],
    intervention: [compactIncident],
    ...options.compactConnections,
  };
  const children: Readonly<Record<string, KnowledgeOverviewCard[]>> = {
    performance: [overviewFeatureFlag],
    ...options.children,
  };
  const sources: Readonly<Record<string, KnowledgeSourceExcerpt | null>> = {
    ...excerpts,
    ...options.sources,
  };
  const searchResults: Readonly<Record<string, KnowledgeOverviewCard[]>> = {
    ...options.search,
  };
  const ctx: KnowledgeEngineContext = {
    reads: {
      overview: async () => ({ items: [], nextCursor: null }),
      card: async (id) => {
        cardCalls.push(id);
        options.onCard?.(id);
        return cards[id] ?? null;
      },
      children: async (id) => {
        childrenCalls.push(id);
        options.onChildren?.(id);
        return { items: [...(children[id] ?? [])], nextCursor: null };
      },
      connections: async (id) => {
        connectionsCalls.push(id);
        options.onConnections?.(id);
        return { items: [...(compactConnections[id] ?? [])], nextCursor: null };
      },
      connection: async (id) => {
        connectionCalls.push(id);
        options.onConnection?.(id);
        return connections[id] ?? null;
      },
      discussions: async (id) => {
        discussionCalls.push(id);
        options.onDiscussion?.(id);
        return { items: [...(discussions[id] ?? [])], nextCursor: null };
      },
      source: async (handle) => {
        sourceCalls.push(handle);
        options.onSource?.(handle);
        return sources[handle] ?? null;
      },
      search: async (query) => {
        searchCalls.push(query);
        options.onSearch?.(query);
        return { items: [...(searchResults[query] ?? [])], nextCursor: null };
      },
    },
    complete: async (request) => {
      requests.push(request);
      options.onComplete?.(request);
      throw new Error('No completion is expected for buildChatContext.');
    },
    budgets: {
      inputTokens: 10000,
      outputTokens: 512,
      maxReadCalls: 30,
      maxReadTextChars: 20000,
      ...options.budgets,
    },
  };
  return {
    ctx,
    requests,
    cardCalls,
    discussionCalls,
    connectionCalls,
    connectionsCalls,
    childrenCalls,
    searchCalls,
    sourceCalls,
  };
}

test('buildChatContext is exported from the package index with the other real functions', () => {
  const typed: KnowledgeEngine['buildChatContext'] = buildChatContext;
  expect(typed).toBe(buildChatContext);
  expect(buildChatContextFromIndex).toBe(buildChatContext);
  const realEngine = {
    buildMap,
    generateSummary,
    generateNotes,
    buildChatContext,
  } satisfies KnowledgeEngine;
  expect(realEngine.buildChatContext).toBe(buildChatContext);
});

test('buildChatContext uses original evidence without a summary', async () => {
  const input: KnowledgeBuildChatContextInput = {
    origin: { kind: 'card', cardId: 'performance' },
    question: 'Was the tenure twelve months?',
  };
  const before = JSON.stringify(input);
  const { ctx, requests, cardCalls, discussionCalls, sourceCalls } = makeCtx();
  const result = await buildChatContext(ctx, input);
  expect(JSON.stringify(input)).toBe(before);
  expect(requests).toHaveLength(0);
  expect(cardCalls[0]).toBe('performance');
  expect(discussionCalls).toContain('performance');
  expect(sourceCalls).toContain('a1');
  expect(sourceCalls).toContain('b1');
  expect(Object.keys(result)).toEqual(['context', 'sources']);
  expect(result.sources).toEqual([
    { handle: 'a1' },
    { handle: 'b1' },
    { handle: 'c1' },
    { handle: 'adv1' },
  ]);
  expect(result.context).toContain('Knowledge context (synthetic; not a user message)');
  expect(result.context).toContain('Origin: card performance — Performance');
  expect(result.context).toContain('No fresh summary was supplied.');
  expect(result.context).toContain(sampleBranchAText);
  expect(result.context).toContain(sampleBranchBText);
  expect(result.context).toContain(sampleBranchCText);
  expect(result.context).toContain('I suggested waiting before intervening.');
  expect(result.context).toContain('Discussion for card performance (Performance):');
  expect(result.context).toContain('Neighborhood:');
  expect(result.context).toContain('Intervention timing');
  expect(result.context).toContain('Feature flag');
  expect(result.context).toContain('Coverage: complete');
  expect(result.context).not.toContain('clarificationQuestion');
});

test('buildChatContext uses only fresh summaries supplied for the origin card', async () => {
  const { ctx, requests } = makeCtx();
  const result = await buildChatContext(ctx, {
    origin: { kind: 'card', cardId: 'performance' },
    question: 'Was the tenure twelve months?',
    freshSummaries: [
      { cardId: 'performance', markdown: 'Fresh performance summary.' },
      { cardId: 'intervention', markdown: 'Neighbor summary must not appear.' },
      { cardId: 'performance', markdown: 'Duplicate performance summary must not appear.' },
    ],
  });
  expect(requests).toHaveLength(0);
  expect(result.context).toContain('Fresh summary for card performance (Performance):');
  expect(result.context).toContain('Fresh performance summary.');
  expect(result.context).not.toContain('Neighbor summary must not appear.');
  expect(result.context).not.toContain('Duplicate performance summary must not appear.');
  expect(result.context).not.toContain('No fresh summary was supplied.');
  expect(result.sources).toContainEqual({ handle: 'a1' });
});

test('buildChatContext carries an edge origin with both endpoint perspectives', async () => {
  const { ctx, requests, cardCalls, connectionCalls, sourceCalls } = makeCtx();
  const result = await buildChatContext(ctx, {
    origin: { kind: 'connection', connectionId: 'conn-incident' },
    question: 'Why does the same incident matter to both answers?',
  });
  expect(requests).toHaveLength(0);
  expect(connectionCalls).toEqual(['conn-incident']);
  expect(cardCalls.slice(0, 2)).toEqual(['performance', 'intervention']);
  expect(sourceCalls).toContain('a1');
  expect(sourceCalls).toContain('c1');
  expect(result.sources).toContainEqual({ handle: 'a1' });
  expect(result.sources).toContainEqual({ handle: 'c1' });
  expect(result.context).toContain('Origin: connection conn-incident — One incident, two perspectives');
  expect(result.context).toContain('Label: One incident, two perspectives');
  expect(result.context).toContain('Origin: inference');
  expect(result.context).toContain('AI inference');
  expect(result.context).toContain('From endpoint: performance — Performance');
  expect(result.context).toContain('To endpoint: intervention — Intervention timing');
  expect(result.context).toContain(
    'connection conn-incident from endpoint: performance — Performance',
  );
  expect(result.context).toContain(
    'connection conn-incident to endpoint: intervention — Intervention timing',
  );
  expect(result.context).toContain(sampleBranchAText);
  expect(result.context).toContain(sampleBranchCText);
  expect(result.context).toContain('Discussion for card intervention (Intervention timing):');
});

test('buildChatContext asks a specific clarification for two machines', async () => {
  const { ctx, requests, searchCalls } = makeCtx({
    search: { machine: [overviewLaptop, overviewServer] },
  });
  const result = await buildChatContext(ctx, {
    origin: { kind: 'card', cardId: 'hardware' },
    question: 'Which machine should I use?',
  });
  expect(requests).toHaveLength(0);
  expect(searchCalls).toEqual(['machine']);
  expect(result.clarificationQuestion).toBe('Which one do you mean: Laptop machine or Server machine?');
  expect(result.context).toContain('Ambiguity: The evidence shows two plausible referents');
  expect(result.context).toContain('Which one do you mean: Laptop machine or Server machine?');
  expect(result.context).toContain('Do not guess which referent the user means.');
  expect(result.sources).toEqual([{ handle: 'h1' }]);
});

test('buildChatContext does not ask clarification when the question names one machine', async () => {
  const { ctx, requests } = makeCtx({
    search: {
      laptop: [overviewLaptop],
      machine: [overviewLaptop, overviewServer],
    },
  });
  const result = await buildChatContext(ctx, {
    origin: { kind: 'card', cardId: 'hardware' },
    question: 'What is the Laptop machine used for?',
  });
  expect(requests).toHaveLength(0);
  expect('clarificationQuestion' in result).toBe(false);
  expect(result.context).not.toContain('Ambiguity:');
});

test('buildChatContext omits unresolvable sources and marks coverage incomplete', async () => {
  const { ctx, requests } = makeCtx({
    sources: { a1: null, b1: null },
  });
  const result = await buildChatContext(ctx, {
    origin: { kind: 'card', cardId: 'performance' },
    question: 'Was the tenure twelve months?',
  });
  expect(requests).toHaveLength(0);
  expect(result.context).toContain('Coverage: incomplete');
  expect(result.context).not.toContain(sampleBranchAText);
  expect(result.context).not.toContain(sampleBranchBText);
  expect(result.context).toContain(sampleBranchCText);
  expect(result.sources).not.toContainEqual({ handle: 'a1' });
  expect(result.sources).not.toContainEqual({ handle: 'b1' });
  expect(result.sources).toContainEqual({ handle: 'c1' });
});

test('buildChatContext fails when no source is resolvable or the origin is missing', async () => {
  const allMissing = makeCtx({
    sources: { a1: null, b1: null, c1: null, adv1: null },
  });
  await expect(
    buildChatContext(allMissing.ctx, {
      origin: { kind: 'card', cardId: 'performance' },
      question: 'Was the tenure twelve months?',
    }),
  ).rejects.toThrow('Knowledge chat context source is unavailable.');
  expect(allMissing.requests).toHaveLength(0);

  const missingOrigin = makeCtx({ cards: { performance: null } });
  await expect(
    buildChatContext(missingOrigin.ctx, {
      origin: { kind: 'card', cardId: 'performance' },
      question: 'Was the tenure twelve months?',
    }),
  ).rejects.toThrow('Knowledge chat context origin is unavailable.');
  expect(missingOrigin.requests).toHaveLength(0);
});

test('buildChatContext stops source reads at the read call budget', async () => {
  const { ctx, requests, sourceCalls } = makeCtx({
    budgets: { maxReadCalls: 13 },
  });
  const result = await buildChatContext(ctx, {
    origin: { kind: 'card', cardId: 'performance' },
    question: 'Was the tenure twelve months?',
  });
  expect(requests).toHaveLength(0);
  expect(sourceCalls).toEqual(['a1', 'b1']);
  expect(result.sources).toEqual([{ handle: 'a1' }, { handle: 'b1' }]);
  expect(result.context).toContain(sampleBranchAText);
  expect(result.context).toContain(sampleBranchBText);
  expect(result.context).not.toContain(sampleBranchCText);
  expect(result.context).toContain('Coverage: incomplete');
});

test('buildChatContext does not cut an excerpt that exceeds the read text budget', async () => {
  const { ctx, requests, sourceCalls } = makeCtx({
    cards: {
      solo: {
        id: 'solo',
        parentId: null,
        title: 'Solo',
        description: 'Solo topic.',
        aliases: [],
        revision: 1,
      },
    },
    discussions: {
      solo: [{ summary: 'Short.', sourceHandles: ['small', 'big'] }],
    },
    sources: {
      small: { handle: 'small', text: 'Small evidence.', role: 'user' },
      big: { handle: 'big', text: 'Big evidence text that is longer than the budget allows.', role: 'user' },
    },
    budgets: { maxReadTextChars: 'Short.'.length + 'Small evidence.'.length },
  });
  const result = await buildChatContext(ctx, {
    origin: { kind: 'card', cardId: 'solo' },
    question: 'Solo topic?',
  });
  expect(requests).toHaveLength(0);
  expect(sourceCalls).toEqual(['small', 'big']);
  expect(result.sources).toEqual([{ handle: 'small' }]);
  expect(result.context).toContain('Small evidence.');
  expect(result.context).not.toContain('Big evidence text');
  expect(result.context).toContain('Coverage: incomplete');
});

test('buildChatContext refuses a total token budget that cannot hold the context', async () => {
  const { ctx, requests } = makeCtx({ budgets: { inputTokens: 10 } });
  await expect(
    buildChatContext(ctx, {
      origin: { kind: 'card', cardId: 'performance' },
      question: 'Was the tenure twelve months?',
    }),
  ).rejects.toThrow('Knowledge chat context input exceeds token budget.');
  expect(requests).toHaveLength(0);
});

test('buildChatContext aborts before a read when the signal is already aborted', async () => {
  const { ctx, requests, cardCalls } = makeCtx();
  const controller = new AbortController();
  controller.abort();
  await expect(
    buildChatContext({ ...ctx, signal: controller.signal }, {
      origin: { kind: 'card', cardId: 'performance' },
      question: 'Was the tenure twelve months?',
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(cardCalls).toHaveLength(0);
  expect(requests).toHaveLength(0);
});

test('buildChatContext aborts after a source read that aborts the signal', async () => {
  const controller = new AbortController();
  const { ctx, requests, sourceCalls } = makeCtx({
    onSource: () => controller.abort(),
  });
  await expect(
    buildChatContext({ ...ctx, signal: controller.signal }, {
      origin: { kind: 'card', cardId: 'performance' },
      question: 'Was the tenure twelve months?',
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(sourceCalls).toHaveLength(1);
  expect(requests).toHaveLength(0);
});
