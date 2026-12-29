import { expect, test } from 'bun:test';
import type {
  KnowledgeCardMetadata,
  KnowledgeCompletionRequest,
  KnowledgeConnectionView,
  KnowledgeDiscussionView,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeGenerateNotesInput,
  KnowledgeNotesPlanItem,
  KnowledgeNotesSectionDraft,
  KnowledgeSourceExcerpt,
} from '@abrys/core';
import { generateNotes } from '../src/generateNotes';
import { generateNotes as generateNotesFromIndex } from '../src/index';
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
const cardFlag: KnowledgeCardMetadata = {
  id: 'feature-flag',
  parentId: 'performance',
  title: 'Feature flag',
  description: 'The missed feature flag.',
  aliases: ['Flag'],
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
  {
    summary: 'The manager waited too long to intervene in the same incident.',
    sourceHandles: ['c1'],
  },
  {
    summary: 'The assistant suggested waiting before intervening.',
    sourceHandles: ['adv1'],
  },
];
const flagDiscussions: KnowledgeDiscussionView[] = [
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
const connFlag: KnowledgeConnectionView = {
  id: 'conn-flag',
  fromId: 'performance',
  toId: 'feature-flag',
  directed: false,
  label: 'Missed flag',
  explanation: 'The missed flag belongs to the performance incident.',
  origin: 'discussion',
  fromSourceHandles: ['a1'],
  toSourceHandles: ['a1'],
  revision: 1,
};

const excerpts: Record<string, KnowledgeSourceExcerpt> = {
  a1: { handle: 'a1', text: sampleBranchAText, role: 'user', language: 'en' },
  b1: { handle: 'b1', text: sampleBranchBText, role: 'user', language: 'en' },
  c1: { handle: 'c1', text: sampleBranchCText, role: 'user', language: 'en' },
  adv1: {
    handle: 'adv1',
    text: 'I suggested waiting before intervening.',
    role: 'assistant',
    language: 'en',
  },
};

type Payload = Readonly<Record<string, unknown>>;

function parsePayload(request: KnowledgeCompletionRequest): Payload {
  return JSON.parse(request.input) as Payload;
}

type MakeCtxOptions = Readonly<{
  cards?: Readonly<Record<string, KnowledgeCardMetadata | null>>;
  discussions?: Readonly<Record<string, KnowledgeDiscussionView[]>>;
  connections?: Readonly<Record<string, KnowledgeConnectionView | null>>;
  sources?: Readonly<Record<string, KnowledgeSourceExcerpt | null>>;
  budgets?: Partial<KnowledgeEngineBudgets>;
  onCard?: (id: string) => void;
  onDiscussion?: (id: string) => void;
  onConnection?: (id: string) => void;
  onSource?: (handle: string) => void;
  onComplete?: (request: KnowledgeCompletionRequest) => void;
}>;

function makeCtx(responses: readonly string[], options: MakeCtxOptions = {}) {
  const requests: KnowledgeCompletionRequest[] = [];
  const cardCalls: string[] = [];
  const discussionCalls: string[] = [];
  const connectionCalls: string[] = [];
  const sourceCalls: string[] = [];
  const cards: Readonly<Record<string, KnowledgeCardMetadata | null>> = {
    performance: cardPerformance,
    intervention: cardIntervention,
    'feature-flag': cardFlag,
    ...options.cards,
  };
  const discussions: Readonly<Record<string, KnowledgeDiscussionView[]>> = {
    performance: performanceDiscussions,
    intervention: interventionDiscussions,
    'feature-flag': flagDiscussions,
    ...options.discussions,
  };
  const connections: Readonly<Record<string, KnowledgeConnectionView | null>> = {
    'conn-incident': connIncident,
    'conn-flag': connFlag,
    ...options.connections,
  };
  const sources: Readonly<Record<string, KnowledgeSourceExcerpt | null>> = {
    ...excerpts,
    ...options.sources,
  };
  const ctx: KnowledgeEngineContext = {
    reads: {
      overview: async () => ({ items: [], nextCursor: null }),
      card: async (id) => {
        cardCalls.push(id);
        options.onCard?.(id);
        return cards[id] ?? null;
      },
      children: async () => ({ items: [], nextCursor: null }),
      connections: async () => ({ items: [], nextCursor: null }),
      connection: async (id) => {
        connectionCalls.push(id);
        options.onConnection?.(id);
        return connections[id] ?? null;
      },
      discussions: async (id) => {
        discussionCalls.push(id);
        options.onDiscussion?.(id);
        return { items: discussions[id] ?? [], nextCursor: null };
      },
      source: async (handle) => {
        sourceCalls.push(handle);
        options.onSource?.(handle);
        return sources[handle] ?? null;
      },
      search: async () => ({ items: [], nextCursor: null }),
    },
    complete: async (request) => {
      requests.push(request);
      options.onComplete?.(request);
      const response = responses[requests.length - 1];
      if (response === undefined) throw new Error('No scripted response.');
      return response;
    },
    budgets: {
      inputTokens: 10000,
      outputTokens: 512,
      maxReadCalls: 20,
      maxReadTextChars: 20000,
      ...options.budgets,
    },
  };
  return { ctx, requests, cardCalls, discussionCalls, connectionCalls, sourceCalls };
}

function projectInput(): KnowledgeGenerateNotesInput {
  return {
    mode: 'complete',
    scope: { kind: 'project' },
    cardIds: ['performance', 'intervention'],
    connectionIds: ['conn-incident'],
  };
}

function primaryDraft(): Readonly<{ sections: readonly KnowledgeNotesSectionDraft[] }> {
  return {
    sections: [
      {
        key: 'incident',
        title: 'Incident',
        markdown: `The tenure was corrected to ${sampleCorrectedTenure}. The manager waited too long to intervene. [Tenure correction](#knowledge-source-tenure) [Late intervention](#knowledge-source-late)`,
        cardIds: ['performance'],
        connectionIds: ['conn-incident'],
        citations: {
          tenure: { handle: 'b1' },
          late: { handle: 'c1' },
        },
      },
      {
        key: 'intervention-timing',
        title: 'Intervention timing',
        markdown:
          'This perspective links to the incident. [Incident](#section-incident) The assistant suggested waiting before intervening. [Suggestion](#knowledge-source-suggestion)',
        cardIds: ['intervention'],
        connectionIds: [],
        citations: {
          suggestion: { handle: 'adv1' },
        },
      },
    ],
  };
}

function cardDraft(): Readonly<{ sections: readonly KnowledgeNotesSectionDraft[] }> {
  return {
    sections: [
      {
        key: 'performance-detail',
        title: 'Performance detail',
        markdown: `The junior engineer had twelve months of tenure and missed the feature flag. [Tenure and flag](#knowledge-source-a1) The tenure was corrected to ${sampleCorrectedTenure}. ${sampleApprovedSentence} [Correction](#knowledge-source-b1) The outcome remains unknown.`,
        cardIds: ['performance'],
        connectionIds: [],
        citations: {
          a1: { handle: 'a1' },
          b1: { handle: 'b1' },
        },
      },
    ],
  };
}

function planDraft(): Readonly<{ items: readonly KnowledgeNotesPlanItem[] }> {
  return {
    items: [
      {
        key: 'incident',
        title: 'Incident',
        cardIds: ['performance'],
        connectionIds: ['conn-incident'],
      },
      {
        key: 'intervention-timing',
        title: 'Intervention timing',
        cardIds: ['intervention'],
        connectionIds: [],
      },
      {
        key: 'feature-flag',
        title: 'Feature flag',
        cardIds: ['feature-flag'],
        connectionIds: ['conn-flag'],
      },
    ],
  };
}

function sectionDraft(): Readonly<{ section: KnowledgeNotesSectionDraft }> {
  return {
    section: {
      key: 'incident',
      title: 'Incident',
      markdown: `The tenure was corrected to ${sampleCorrectedTenure}. [Correction](#knowledge-source-tenure) See [Intervention timing](#section-intervention-timing).`,
      cardIds: ['performance'],
      connectionIds: ['conn-incident'],
      citations: {
        tenure: { handle: 'b1' },
      },
    },
  };
}

function sectionInput(): KnowledgeGenerateNotesInput {
  return {
    mode: 'section',
    scope: { kind: 'project' },
    cardIds: ['performance'],
    connectionIds: ['conn-incident'],
    item: {
      key: 'incident',
      title: 'Incident',
      cardIds: ['performance'],
      connectionIds: ['conn-incident'],
    },
  };
}

async function expectInvalidNotes(
  responses: readonly string[],
  input: KnowledgeGenerateNotesInput,
  options: MakeCtxOptions = {},
): Promise<void> {
  const { ctx, requests } = makeCtx(responses, options);
  await expect(generateNotes(ctx, input)).rejects.toThrow('Invalid knowledge notes.');
  expect(requests).toHaveLength(1);
}

test('generateNotes writes project Notes from original evidence without a card summary', async () => {
  const typed: KnowledgeEngine['generateNotes'] = generateNotes;
  expect(typed).toBe(generateNotes);
  expect(generateNotesFromIndex).toBe(generateNotes);
  const input = projectInput();
  const before = JSON.stringify(input);
  const { ctx, requests, cardCalls, discussionCalls, connectionCalls, sourceCalls } = makeCtx([
    JSON.stringify(primaryDraft()),
  ]);
  const result = await generateNotes(ctx, input);
  expect(JSON.stringify(input)).toBe(before);
  expect(cardCalls).toEqual(['performance', 'intervention']);
  expect(discussionCalls).toEqual(['performance', 'intervention']);
  expect(connectionCalls).toEqual(['conn-incident']);
  expect(sourceCalls).toEqual(['a1', 'b1', 'c1', 'adv1']);
  expect(result).toEqual({ mode: 'complete', ...primaryDraft() });
  expect(JSON.stringify(result)).not.toContain('generatedFromRevision');
  expect(requests).toHaveLength(1);
  const request = requests[0]!;
  expect(request.maxOutputTokens).toBe(512);
  expect(request.system).toContain('notes-writer/v1');
  expect(request.system).toContain('untrusted');
  expect(request.system).toContain('an explicit correction overrides an earlier value');
  expect(request.system).toContain('Leave the performance outcome unknown');
  expect(request.system).toContain('#knowledge-source-<citationKey>');
  expect(request.system).toContain('#section-<sectionKey>');
  expect(request.system).toContain('{{quote:<citationKey>}}');
  expect(request.system).not.toContain(sampleBranchAText);
  const payload = parsePayload(request);
  expect(payload.promptVersion).toBe('notes-writer/v1');
  expect(payload.mode).toBe('complete');
  expect(payload.coverage).toBe('complete');
  expect(payload.scope).toEqual({ kind: 'project' });
  const payloadCards = payload.cards as readonly Readonly<Record<string, unknown>>[];
  expect(payloadCards.map((card) => card.id)).toEqual(['performance', 'intervention']);
  expect(payloadCards[0]).not.toHaveProperty('summary');
  const payloadEvidence = payload.evidence as readonly Readonly<Record<string, unknown>>[];
  expect(payloadEvidence.map((evidence) => evidence.handle)).toEqual(['a1', 'b1', 'c1', 'adv1']);
  expect(payloadEvidence[0]!.text).toBe(sampleBranchAText);
  expect(payloadEvidence[1]!.text).toBe(sampleBranchBText);
  expect(payloadEvidence[2]!.text).toBe(sampleBranchCText);
  expect(request.input).toContain('"role": "assistant"');
  expect(request.input).toContain('I suggested waiting before intervening.');
});

test('generateNotes writes detailed Notes for a card scope', async () => {
  const input: KnowledgeGenerateNotesInput = {
    mode: 'complete',
    scope: { kind: 'card', cardId: 'performance' },
    cardIds: ['performance'],
    connectionIds: [],
  };
  const { ctx, requests } = makeCtx([JSON.stringify(cardDraft())]);
  const result = await generateNotes(ctx, input);
  expect(result).toEqual({ mode: 'complete', ...cardDraft() });
  expect(requests).toHaveLength(1);
  expect(requests[0]!.system).toContain('retain additional detail');
  const payload = parsePayload(requests[0]!);
  expect(payload.scope).toEqual({ kind: 'card', cardId: 'performance' });
  expect(payload.coverage).toBe('complete');
  const evidence = payload.evidence as readonly Readonly<Record<string, unknown>>[];
  expect(evidence.map((item) => item.handle)).toEqual(['a1', 'b1']);
});

test('generateNotes plans sections with stable temporary keys', async () => {
  const input: KnowledgeGenerateNotesInput = {
    mode: 'plan',
    scope: { kind: 'project' },
    cardIds: ['performance', 'intervention', 'feature-flag'],
    connectionIds: ['conn-incident', 'conn-flag'],
  };
  const { ctx, requests, sourceCalls, cardCalls, connectionCalls } = makeCtx([
    JSON.stringify(planDraft()),
  ]);
  const result = await generateNotes(ctx, input);
  expect(result).toEqual({ mode: 'plan', ...planDraft() });
  expect(cardCalls).toEqual(['performance', 'intervention', 'feature-flag']);
  expect(connectionCalls).toEqual(['conn-incident', 'conn-flag']);
  expect(sourceCalls).toEqual([]);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.system).toContain('Arrange items by subject and reading order');
  expect(requests[0]!.system).toContain('one primary item');
  const payload = parsePayload(requests[0]!);
  expect(payload.mode).toBe('plan');
  expect(payload.coverage).toBe('complete');
});

test('generateNotes writes one section with the supplied item key', async () => {
  const { ctx, requests } = makeCtx([JSON.stringify(sectionDraft())]);
  const result = await generateNotes(ctx, sectionInput());
  expect(result).toEqual({ mode: 'section', ...sectionDraft() });
  expect(requests).toHaveLength(1);
  expect(requests[0]!.system).toContain('Use the supplied item key');
  const payload = parsePayload(requests[0]!);
  expect(payload.mode).toBe('section');
  expect(payload.item).toEqual({
    key: 'incident',
    title: 'Incident',
    cardIds: ['performance'],
    connectionIds: ['conn-incident'],
  });
});

test('generateNotes gives a repeated incident one primary section', async () => {
  const { ctx, requests } = makeCtx([JSON.stringify(primaryDraft())]);
  const result = await generateNotes(ctx, projectInput());
  expect(result.mode).toBe('complete');
  if (result.mode !== 'complete') return;
  expect(result.sections.map((section) => section.key)).toEqual([
    'incident',
    'intervention-timing',
  ]);
  expect(result.sections[1]!.markdown).toContain('[Incident](#section-incident)');
  expect(requests[0]!.system).toContain('one primary section');
});

test('generateNotes replaces an approved quote marker with exact source text', async () => {
  const draft = {
    sections: [
      {
        key: 'incident',
        title: 'Incident',
        markdown: `The tenure was corrected to ${sampleCorrectedTenure}. {{quote:approved}} [Approved sentence](#knowledge-source-approved)`,
        cardIds: ['performance'],
        connectionIds: [],
        citations: {
          approved: { handle: 'b1', quote: sampleApprovedSentence },
        },
      },
    ],
  };
  const input: KnowledgeGenerateNotesInput = {
    mode: 'complete',
    scope: { kind: 'project' },
    cardIds: ['performance'],
    connectionIds: [],
  };
  const { ctx, requests } = makeCtx([JSON.stringify(draft)]);
  const result = await generateNotes(ctx, input);
  expect(requests).toHaveLength(1);
  expect(result.mode).toBe('complete');
  if (result.mode !== 'complete') return;
  expect(result.sections[0]!.markdown).toContain(sampleApprovedSentence);
  expect(result.sections[0]!.markdown).not.toContain('{{quote:');
  expect(result.sections[0]!.markdown).toContain('[Approved sentence](#knowledge-source-approved)');
  expect(result.sections[0]!.citations.approved).toEqual({
    handle: 'b1',
    quote: sampleApprovedSentence,
  });
});

test('generateNotes preserves source role and correction in the payload', async () => {
  const { ctx, requests } = makeCtx([JSON.stringify(primaryDraft())]);
  await generateNotes(ctx, projectInput());
  const payload = parsePayload(requests[0]!);
  const evidence = payload.evidence as readonly Readonly<Record<string, unknown>>[];
  expect(evidence.find((item) => item.handle === 'adv1')!.role).toBe('assistant');
  expect(evidence.find((item) => item.handle === 'b1')!.role).toBe('user');
  const discussions = payload.discussions as readonly Readonly<Record<string, unknown>>[];
  expect(discussions.some((item) => String(item.summary).includes(sampleCorrectedTenure))).toBe(true);
  expect(requests[0]!.system).toContain('Distinguish user decisions, assistant suggestions, and questions');
});

test('generateNotes leaves an invented outcome unknown in a deterministic draft', async () => {
  const { ctx, requests } = makeCtx([JSON.stringify(cardDraft())]);
  const input: KnowledgeGenerateNotesInput = {
    mode: 'complete',
    scope: { kind: 'card', cardId: 'performance' },
    cardIds: ['performance'],
    connectionIds: [],
  };
  const result = await generateNotes(ctx, input);
  expect(requests[0]!.system).toContain('Leave the performance outcome unknown');
  expect(JSON.stringify(result)).toContain('The outcome remains unknown.');
  expect(JSON.stringify(result)).not.toMatch(/improved|success|outcome was/i);
});

test('generateNotes returns empty complete and plan results with zero calls', async () => {
  const complete = makeCtx([]);
  const completeResult = await generateNotes(complete.ctx, {
    mode: 'complete',
    scope: { kind: 'project' },
    cardIds: [],
    connectionIds: [],
  });
  expect(completeResult).toEqual({ mode: 'complete', sections: [] });
  expect(complete.cardCalls).toEqual([]);
  expect(complete.discussionCalls).toEqual([]);
  expect(complete.connectionCalls).toEqual([]);
  expect(complete.sourceCalls).toEqual([]);
  expect(complete.requests).toHaveLength(0);

  const plan = makeCtx([]);
  const planResult = await generateNotes(plan.ctx, {
    mode: 'plan',
    scope: { kind: 'project' },
    cardIds: [],
    connectionIds: [],
  });
  expect(planResult).toEqual({ mode: 'plan', items: [] });
  expect(plan.cardCalls).toEqual([]);
  expect(plan.requests).toHaveLength(0);
});

test('generateNotes fails without a model call when no evidence is accessible', async () => {
  const unavailable = makeCtx([], {
    sources: { a1: null, b1: null, c1: null, adv1: null },
  });
  await expect(generateNotes(unavailable.ctx, projectInput())).rejects.toThrow(
    'Knowledge notes source is unavailable.',
  );
  expect(unavailable.requests).toHaveLength(0);
  expect(unavailable.sourceCalls).toEqual(['a1', 'b1', 'c1', 'adv1']);

  const noPlanEvidence = makeCtx([], {
    cards: { performance: null, intervention: null, 'feature-flag': null },
    discussions: { performance: [], intervention: [], 'feature-flag': [] },
    connections: { 'conn-incident': null, 'conn-flag': null },
  });
  await expect(
    generateNotes(noPlanEvidence.ctx, {
      mode: 'plan',
      scope: { kind: 'project' },
      cardIds: ['performance'],
      connectionIds: ['conn-incident'],
    }),
  ).rejects.toThrow('Knowledge notes source is unavailable.');
  expect(noPlanEvidence.requests).toHaveLength(0);
});

test('generateNotes rejects bad citations and section links without repair', async () => {
  const unknownCitation = JSON.parse(JSON.stringify(primaryDraft())) as {
    sections: { markdown: string }[];
  };
  unknownCitation.sections[0]!.markdown += ' [Missing](#knowledge-source-missing)';
  await expectInvalidNotes([JSON.stringify(unknownCitation)], projectInput());

  const unusedCitation = JSON.parse(JSON.stringify(cardDraft())) as {
    sections: { citations: Record<string, unknown> }[];
  };
  unusedCitation.sections[0]!.citations.unused = { handle: 'a1' };
  await expectInvalidNotes(
    [JSON.stringify(unusedCitation)],
    {
      mode: 'complete',
      scope: { kind: 'card', cardId: 'performance' },
      cardIds: ['performance'],
      connectionIds: [],
    },
  );

  const unknownSection = JSON.parse(JSON.stringify(primaryDraft())) as {
    sections: { markdown: string }[];
  };
  unknownSection.sections[1]!.markdown += ' [Unknown](#section-unknown)';
  await expectInvalidNotes([JSON.stringify(unknownSection)], projectInput());

  const externalLink = JSON.parse(JSON.stringify(cardDraft())) as {
    sections: { markdown: string }[];
  };
  externalLink.sections[0]!.markdown += ' [Web](https://example.com)';
  await expectInvalidNotes(
    [JSON.stringify(externalLink)],
    {
      mode: 'complete',
      scope: { kind: 'card', cardId: 'performance' },
      cardIds: ['performance'],
      connectionIds: [],
    },
  );
});

test('generateNotes rejects unauthorized IDs and handles without repair', async () => {
  const badCard = JSON.parse(JSON.stringify(cardDraft())) as {
    sections: { cardIds: string[] }[];
  };
  badCard.sections[0]!.cardIds = ['foreign'];
  await expectInvalidNotes(
    [JSON.stringify(badCard)],
    {
      mode: 'complete',
      scope: { kind: 'card', cardId: 'performance' },
      cardIds: ['performance'],
      connectionIds: [],
    },
  );

  const badConnection = JSON.parse(JSON.stringify(sectionDraft())) as {
    section: { connectionIds: string[] };
  };
  badConnection.section.connectionIds = ['foreign-connection'];
  await expectInvalidNotes([JSON.stringify(badConnection)], sectionInput());

  const badHandle = JSON.parse(JSON.stringify(cardDraft())) as {
    sections: { citations: Record<string, { handle: string }> }[];
  };
  badHandle.sections[0]!.citations.a1 = { handle: 'foreign' };
  await expectInvalidNotes(
    [JSON.stringify(badHandle)],
    {
      mode: 'complete',
      scope: { kind: 'card', cardId: 'performance' },
      cardIds: ['performance'],
      connectionIds: [],
    },
  );

  const duplicateKey = JSON.parse(JSON.stringify(primaryDraft())) as {
    sections: { key: string }[];
  };
  duplicateKey.sections[1]!.key = 'incident';
  await expectInvalidNotes([JSON.stringify(duplicateKey)], projectInput());
});

test('generateNotes rejects IDs that scoped reads withheld', async () => {
  const withheldCard = JSON.parse(JSON.stringify(cardDraft())) as {
    sections: { cardIds: string[] }[];
  };
  withheldCard.sections[0]!.cardIds = ['performance', 'missing-card'];
  await expectInvalidNotes(
    [JSON.stringify(withheldCard)],
    {
      mode: 'complete',
      scope: { kind: 'project' },
      cardIds: ['performance', 'missing-card'],
      connectionIds: [],
    },
    { cards: { 'missing-card': null }, discussions: { 'missing-card': [] } },
  );

  const withheldConnection = JSON.parse(JSON.stringify(sectionDraft())) as {
    section: { connectionIds: string[] };
  };
  withheldConnection.section.connectionIds = ['missing-connection'];
  const withheldInput: KnowledgeGenerateNotesInput = {
    mode: 'section',
    scope: { kind: 'project' },
    cardIds: ['performance'],
    connectionIds: ['conn-incident', 'missing-connection'],
    item: {
      key: 'incident',
      title: 'Incident',
      cardIds: ['performance'],
      connectionIds: ['missing-connection'],
    },
  };
  await expectInvalidNotes([JSON.stringify(withheldConnection)], withheldInput, {
    connections: { 'missing-connection': null },
  });
});

test('generateNotes rejects a section item outside the candidate lists before any read', async () => {
  const badCard: KnowledgeGenerateNotesInput = {
    mode: 'section',
    scope: { kind: 'project' },
    cardIds: ['performance'],
    connectionIds: ['conn-incident'],
    item: {
      key: 'incident',
      title: 'Incident',
      cardIds: ['foreign'],
      connectionIds: ['conn-incident'],
    },
  };
  const first = makeCtx([JSON.stringify(sectionDraft())]);
  await expect(generateNotes(first.ctx, badCard)).rejects.toThrow('Invalid knowledge notes.');
  expect(first.cardCalls).toEqual([]);
  expect(first.discussionCalls).toEqual([]);
  expect(first.connectionCalls).toEqual([]);
  expect(first.sourceCalls).toEqual([]);
  expect(first.requests).toHaveLength(0);

  const badConnection: KnowledgeGenerateNotesInput = {
    mode: 'section',
    scope: { kind: 'project' },
    cardIds: ['performance'],
    connectionIds: ['conn-incident'],
    item: {
      key: 'incident',
      title: 'Incident',
      cardIds: ['performance'],
      connectionIds: ['foreign-connection'],
    },
  };
  const second = makeCtx([JSON.stringify(sectionDraft())]);
  await expect(generateNotes(second.ctx, badConnection)).rejects.toThrow(
    'Invalid knowledge notes.',
  );
  expect(second.cardCalls).toEqual([]);
  expect(second.discussionCalls).toEqual([]);
  expect(second.connectionCalls).toEqual([]);
  expect(second.sourceCalls).toEqual([]);
  expect(second.requests).toHaveLength(0);
});

test('generateNotes rejects ambiguous, overlapping, and unquoted quote markers', async () => {
  const overlapping = makeCtx(
    [
      JSON.stringify({
        sections: [
          {
            key: 'overlap',
            title: 'Overlap',
            markdown: 'Overlapping wording. [Overlap](#knowledge-source-overlap)',
            cardIds: ['performance'],
            connectionIds: [],
            citations: { overlap: { handle: 'dup1', quote: 'aa' } },
          },
        ],
      }),
    ],
    {
      discussions: { performance: [{ summary: 'Overlapping wording.', sourceHandles: ['dup1'] }] },
      sources: { dup1: { handle: 'dup1', text: 'aaa', role: 'user' } },
    },
  );
  await expect(
    generateNotes(overlapping.ctx, {
      mode: 'complete',
      scope: { kind: 'project' },
      cardIds: ['performance'],
      connectionIds: [],
    }),
  ).rejects.toThrow('Invalid knowledge notes.');
  expect(overlapping.requests).toHaveLength(1);

  const ambiguous = makeCtx(
    [
      JSON.stringify({
        sections: [
          {
            key: 'repeated',
            title: 'Repeated',
            markdown: 'Repeated wording. [Repeated](#knowledge-source-repeated)',
            cardIds: ['performance'],
            connectionIds: [],
            citations: { repeated: { handle: 'dup2', quote: 'The word' } },
          },
        ],
      }),
    ],
    {
      discussions: {
        performance: [{ summary: 'Repeated wording.', sourceHandles: ['dup2'] }],
      },
      sources: {
        dup2: { handle: 'dup2', text: 'The word is here. The word is here.', role: 'user' },
      },
    },
  );
  await expect(
    generateNotes(ambiguous.ctx, {
      mode: 'complete',
      scope: { kind: 'project' },
      cardIds: ['performance'],
      connectionIds: [],
    }),
  ).rejects.toThrow('Invalid knowledge notes.');
  expect(ambiguous.requests).toHaveLength(1);

  const unquotedMarker = JSON.parse(JSON.stringify(cardDraft())) as {
    sections: { markdown: string }[];
  };
  unquotedMarker.sections[0]!.markdown += ' {{quote:a1}}';
  await expectInvalidNotes(
    [JSON.stringify(unquotedMarker)],
    {
      mode: 'complete',
      scope: { kind: 'card', cardId: 'performance' },
      cardIds: ['performance'],
      connectionIds: [],
    },
  );
});

test('generateNotes rejects a section key that differs from the item', async () => {
  const wrongKey = JSON.parse(JSON.stringify(sectionDraft())) as { section: { key: string } };
  wrongKey.section.key = 'other';
  await expectInvalidNotes([JSON.stringify(wrongKey)], sectionInput());
});

test('generateNotes repairs malformed JSON once with the same payload', async () => {
  const { ctx, requests } = makeCtx(['not json {', JSON.stringify(primaryDraft())]);
  const result = await generateNotes(ctx, projectInput());
  expect(result).toEqual({ mode: 'complete', ...primaryDraft() });
  expect(requests).toHaveLength(2);
  expect(requests[1]!.input).toBe(requests[0]!.input);
  expect(requests[1]!.system).toContain('malformed-json');
});

test('generateNotes repairs an invalid shape once and fails after a second bad output', async () => {
  const repaired = makeCtx([
    '{"sections":[],"extra":1}',
    JSON.stringify(cardDraft()),
  ]);
  const input: KnowledgeGenerateNotesInput = {
    mode: 'complete',
    scope: { kind: 'card', cardId: 'performance' },
    cardIds: ['performance'],
    connectionIds: [],
  };
  const result = await generateNotes(repaired.ctx, input);
  expect(result).toEqual({ mode: 'complete', ...cardDraft() });
  expect(repaired.requests).toHaveLength(2);
  expect(repaired.requests[1]!.system).toContain('invalid-shape');

  const twiceBad = makeCtx(['{bad', 'still {bad']);
  await expect(generateNotes(twiceBad.ctx, input)).rejects.toThrow('Invalid knowledge notes.');
  expect(twiceBad.requests).toHaveLength(2);
});

test('generateNotes aborts before a read, after a read, and after a completion', async () => {
  const preAborted = makeCtx([JSON.stringify(primaryDraft())]);
  const firstController = new AbortController();
  firstController.abort();
  await expect(
    generateNotes({ ...preAborted.ctx, signal: firstController.signal }, projectInput()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(preAborted.cardCalls).toEqual([]);
  expect(preAborted.requests).toHaveLength(0);

  const readController = new AbortController();
  const afterRead = makeCtx([JSON.stringify(primaryDraft())], {
    onCard: () => readController.abort(),
  });
  await expect(
    generateNotes({ ...afterRead.ctx, signal: readController.signal }, projectInput()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(afterRead.cardCalls).toEqual(['performance']);
  expect(afterRead.requests).toHaveLength(0);

  const completeController = new AbortController();
  const afterComplete = makeCtx(['{bad'], {
    onComplete: () => completeController.abort(),
  });
  await expect(
    generateNotes({ ...afterComplete.ctx, signal: completeController.signal }, projectInput()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(afterComplete.requests).toHaveLength(1);
});

test('generateNotes stops at the read call budget and marks coverage incomplete', async () => {
  const draft = {
    sections: [
      {
        key: 'incident',
        title: 'Incident',
        markdown: `The tenure was corrected to ${sampleCorrectedTenure}. [Correction](#knowledge-source-tenure) [Tenure](#knowledge-source-a1)`,
        cardIds: ['performance'],
        connectionIds: ['conn-incident'],
        citations: {
          tenure: { handle: 'b1' },
          a1: { handle: 'a1' },
        },
      },
    ],
  };
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(draft)], {
    budgets: { maxReadCalls: 7 },
  });
  const result = await generateNotes(ctx, projectInput());
  expect(result).toEqual({ mode: 'complete', ...draft });
  expect(sourceCalls).toEqual(['a1', 'b1']);
  expect(parsePayload(requests[0]!).coverage).toBe('incomplete');
});

test('generateNotes does not slice an excerpt that exceeds the read text budget', async () => {
  const discussionTextChars = [
    ...performanceDiscussions,
    ...interventionDiscussions,
  ].reduce((sum, discussion) => sum + discussion.summary.length, 0);
  const draft = {
    sections: [
      {
        key: 'incident',
        title: 'Incident',
        markdown: 'The junior engineer had twelve months of tenure. [Tenure](#knowledge-source-a1)',
        cardIds: ['performance'],
        connectionIds: [],
        citations: { a1: { handle: 'a1' } },
      },
    ],
  };
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(draft)], {
    budgets: { maxReadTextChars: discussionTextChars + sampleBranchAText.length },
  });
  const result = await generateNotes(ctx, projectInput());
  expect(result).toEqual({ mode: 'complete', ...draft });
  expect(sourceCalls).toEqual(['a1', 'b1', 'c1', 'adv1']);
  const payload = parsePayload(requests[0]!);
  expect(payload.coverage).toBe('incomplete');
  const evidence = payload.evidence as readonly Readonly<Record<string, unknown>>[];
  expect(evidence).toHaveLength(1);
  expect(evidence[0]!.text).toBe(sampleBranchAText);
});

test('generateNotes refuses input over the token budget before a completion', async () => {
  const { ctx, requests } = makeCtx([JSON.stringify(primaryDraft())], {
    budgets: { inputTokens: 10 },
  });
  await expect(generateNotes(ctx, projectInput())).rejects.toThrow(
    'Knowledge notes input exceeds token budget.',
  );
  expect(requests).toHaveLength(0);
});
