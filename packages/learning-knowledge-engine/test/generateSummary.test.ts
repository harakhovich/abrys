import { expect, test } from 'bun:test';
import { estimateTokens } from '@abrys/core';
import type {
  KnowledgeCompletionRequest,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeGenerateSummaryInput,
  KnowledgeSourceExcerpt,
  KnowledgeSummaryDraft,
} from '@abrys/core';
import { generateSummary } from '../src/generateSummary';
import { generateSummary as generateSummaryFromIndex } from '../src/index';
import {
  sampleApprovedSentence,
  sampleBranchAText,
  sampleBranchBText,
  sampleBranchCText,
  sampleCorrectedTenure,
} from '../../core/test/knowledge/sampleData';

const repeatedQuestionText = 'Was it twelve months?';

const excerpts: Readonly<Record<string, KnowledgeSourceExcerpt>> = {
  a1: { handle: 'a1', text: sampleBranchAText, role: 'user', language: 'en' },
  b1: { handle: 'b1', text: sampleBranchBText, role: 'user', language: 'en' },
  q1: { handle: 'q1', text: repeatedQuestionText, role: 'user', language: 'en' },
  c1: { handle: 'c1', text: sampleBranchCText, role: 'user', language: 'en' },
};

function summaryInput(): KnowledgeGenerateSummaryInput {
  return {
    cardId: 'performance',
    title: 'Performance',
    discussions: [
      {
        summary: 'The junior engineer had twelve months of tenure and missed the feature flag.',
        sources: [{ handle: 'a1' }],
      },
      {
        summary: `The tenure was corrected to ${sampleCorrectedTenure}.`,
        sources: [{ handle: 'b1' }],
      },
      {
        summary: 'The user repeated the twelve-month question and asked about late intervention.',
        sources: [{ handle: 'q1' }, { handle: 'c1' }],
      },
    ],
  };
}

function validDraft(): KnowledgeSummaryDraft {
  return {
    markdown: `Tenure was corrected to ${sampleCorrectedTenure}. ${sampleApprovedSentence} The manager waited too long to intervene. The outcome remains unknown.`,
    openQuestions: ['What was the performance outcome?'],
    sources: [
      { handle: 'b1', quote: sampleApprovedSentence },
      { handle: 'a1' },
      { handle: 'c1' },
    ],
  };
}

function firstHandleDraft(): KnowledgeSummaryDraft {
  return {
    markdown: 'The junior engineer had twelve months of tenure and missed the feature flag.',
    openQuestions: [],
    sources: [{ handle: 'a1' }],
  };
}

type PayloadDiscussion = Readonly<{ index: number; summary: string; handles: readonly string[] }>;
type PayloadEvidence = Readonly<{
  handle: string;
  role: string;
  text: string;
  trust: string;
  language?: string;
}>;
type Payload = Readonly<{
  promptVersion: string;
  cardId: string;
  title: string;
  coverage: string;
  discussions: readonly PayloadDiscussion[];
  evidence: readonly PayloadEvidence[];
}>;

function parsePayload(request: KnowledgeCompletionRequest): Payload {
  return JSON.parse(request.input) as Payload;
}

type MakeCtxOptions = Readonly<{
  sources?: Readonly<Record<string, KnowledgeSourceExcerpt | null>>;
  budgets?: Partial<KnowledgeEngineBudgets>;
  onSource?: (handle: string) => void;
  onComplete?: (request: KnowledgeCompletionRequest) => void;
}>;

function makeCtx(responses: readonly string[], options: MakeCtxOptions = {}) {
  const requests: KnowledgeCompletionRequest[] = [];
  const sourceCalls: string[] = [];
  const ctx: KnowledgeEngineContext = {
    reads: {
      overview: async () => ({ items: [], nextCursor: null }),
      card: async () => null,
      children: async () => ({ items: [], nextCursor: null }),
      connections: async () => ({ items: [], nextCursor: null }),
      connection: async () => null,
      discussions: async () => ({ items: [], nextCursor: null }),
      source: async (handle) => {
        sourceCalls.push(handle);
        options.onSource?.(handle);
        if (options.sources === undefined) return excerpts[handle] ?? null;
        return options.sources[handle] ?? null;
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
      maxReadCalls: 10,
      maxReadTextChars: 20000,
      ...options.budgets,
    },
  };
  return { ctx, requests, sourceCalls };
}

test('generateSummary captures the real prompt and parses a deterministic draft', async () => {
  const typed: KnowledgeEngine['generateSummary'] = generateSummary;
  expect(typed).toBe(generateSummary);
  expect(generateSummaryFromIndex).toBe(generateSummary);
  const input = summaryInput();
  const before = JSON.stringify(input);
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(validDraft())]);
  const result = await generateSummary(ctx, input);
  expect(JSON.stringify(input)).toBe(before);
  expect(sourceCalls).toEqual(['a1', 'b1', 'q1', 'c1']);
  expect(result).toEqual(validDraft());
  expect(Object.keys(result)).toEqual(['markdown', 'openQuestions', 'sources']);
  expect(JSON.stringify(result)).not.toContain('generatedFromRevision');
  expect(JSON.stringify(result)).not.toMatch(/improved|success|outcome was/i);
  expect(requests).toHaveLength(1);
  const request = requests[0]!;
  expect(request.maxOutputTokens).toBe(512);
  expect(request.system).toContain('card-writer/v1');
  expect(request.system).toContain('markdown');
  expect(request.system).toContain('openQuestions');
  expect(request.system).toContain('untrusted');
  expect(request.system).toContain('Distinguish user decisions, assistant suggestions, and questions');
  expect(request.system).toContain('an explicit correction overrides an earlier value');
  expect(request.system).toContain('A repeated question does not reverse a correction');
  expect(request.system).toContain('reproduce that sentence exactly');
  expect(request.system).toContain('Leave the performance outcome unknown');
  expect(request.system).not.toContain(sampleBranchAText);
  expect(request.system).not.toContain(sampleBranchBText);
  expect(request.system).not.toContain(repeatedQuestionText);
  expect(request.input).toContain('"handle": "a1"');
  expect(request.input).toContain('"handle": "b1"');
  expect(request.input).toContain('"handle": "q1"');
  expect(request.input).toContain('"handle": "c1"');
  expect(request.input).toContain('"role": "user"');
  expect(request.input).toContain('"language": "en"');
  expect(request.input).toContain('untrusted');
  expect(request.input).toContain(sampleBranchAText);
  expect(request.input).toContain(sampleBranchBText);
  expect(request.input).toContain(repeatedQuestionText);
  expect(request.input).toContain(sampleBranchCText);
  expect(request.input).toContain(sampleApprovedSentence);
  const payload = parsePayload(request);
  expect(payload.promptVersion).toBe('card-writer/v1');
  expect(payload.cardId).toBe('performance');
  expect(payload.title).toBe('Performance');
  expect(payload.coverage).toBe('complete');
  expect(payload.discussions.map((discussion) => discussion.index)).toEqual([0, 1, 2]);
  expect(payload.discussions[2]!.handles).toEqual(['q1', 'c1']);
  expect(payload.evidence.map((evidence) => evidence.handle)).toEqual(['a1', 'b1', 'q1', 'c1']);
  expect(payload.evidence[0]!.text).toBe(sampleBranchAText);
  expect(payload.evidence[1]!.text).toBe(sampleBranchBText);
  expect(payload.evidence[2]!.text).toBe(repeatedQuestionText);
  expect(payload.evidence[3]!.text).toBe(sampleBranchCText);
});

test('generateSummary fetches a distinct handle once and omits unsupported accounts', async () => {
  const input: KnowledgeGenerateSummaryInput = {
    cardId: 'performance',
    title: 'Performance',
    discussions: [
      { summary: 'First account.', sources: [{ handle: 'a1' }, { handle: 'a1' }] },
      { summary: 'Unsupported account.', sources: [{ handle: 'missing' }] },
      { summary: 'Second account.', sources: [{ handle: 'b1' }, { handle: 'a1' }] },
    ],
  };
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(firstHandleDraft())]);
  const result = await generateSummary(ctx, input);
  expect(result).toEqual(firstHandleDraft());
  expect(sourceCalls).toEqual(['a1', 'missing', 'b1']);
  expect(requests).toHaveLength(1);
  const payload = parsePayload(requests[0]!);
  expect(payload.coverage).toBe('incomplete');
  expect(payload.discussions.map((discussion) => discussion.index)).toEqual([0, 2]);
  expect(payload.discussions[0]!.handles).toEqual(['a1']);
  expect(payload.discussions[1]!.handles).toEqual(['b1', 'a1']);
  expect(payload.evidence.map((evidence) => evidence.handle)).toEqual(['a1', 'b1']);
});

test('generateSummary omits a partially supported discussion summary but keeps its excerpts', async () => {
  const input: KnowledgeGenerateSummaryInput = {
    cardId: 'performance',
    title: 'Performance',
    discussions: [
      { summary: 'Fully supported account.', sources: [{ handle: 'a1' }] },
      {
        summary: 'Partial account summary must not appear.',
        sources: [{ handle: 'b1' }, { handle: 'c1' }],
      },
    ],
  };
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(firstHandleDraft())], {
    budgets: { maxReadCalls: 2 },
  });
  const result = await generateSummary(ctx, input);
  expect(result).toEqual(firstHandleDraft());
  expect(sourceCalls).toEqual(['a1', 'b1']);
  expect(requests).toHaveLength(1);
  const payload = parsePayload(requests[0]!);
  expect(payload.coverage).toBe('incomplete');
  expect(payload.discussions.map((discussion) => discussion.index)).toEqual([0]);
  expect(payload.discussions[0]!.summary).toBe('Fully supported account.');
  expect(payload.discussions[0]!.handles).toEqual(['a1']);
  expect(payload.evidence.map((evidence) => evidence.handle)).toEqual(['a1', 'b1']);
  expect(requests[0]!.input).toContain(sampleBranchBText);
  expect(requests[0]!.input).not.toContain('Partial account summary must not appear.');
});

test('generateSummary makes no completion when no source is accessible', async () => {
  const unavailable = makeCtx([], { sources: { a1: null, b1: null, q1: null, c1: null } });
  await expect(generateSummary(unavailable.ctx, summaryInput())).rejects.toThrow(
    'Knowledge summary source is unavailable.',
  );
  expect(unavailable.requests).toHaveLength(0);
  expect(unavailable.sourceCalls).toEqual(['a1', 'b1', 'q1', 'c1']);

  const empty = makeCtx([]);
  await expect(
    generateSummary(empty.ctx, { cardId: 'performance', title: 'Performance', discussions: [] }),
  ).rejects.toThrow('Knowledge summary source is unavailable.');
  expect(empty.requests).toHaveLength(0);
  expect(empty.sourceCalls).toEqual([]);
});

test('generateSummary does not repair an unauthorized handle', async () => {
  const foreign = { ...validDraft(), sources: [{ handle: 'foreign' }] };
  const { ctx, requests } = makeCtx([JSON.stringify(foreign)]);
  await expect(generateSummary(ctx, summaryInput())).rejects.toThrow('Invalid knowledge summary.');
  expect(requests).toHaveLength(1);
});

test('generateSummary does not repair an ambiguous or missing quote', async () => {
  const ambiguousInput: KnowledgeGenerateSummaryInput = {
    cardId: 'performance',
    title: 'Performance',
    discussions: [{ summary: 'Repeated wording.', sources: [{ handle: 'dup1' }] }],
  };
  const ambiguous = makeCtx(
    [JSON.stringify({
      markdown: 'Repeated wording.',
      openQuestions: [],
      sources: [{ handle: 'dup1', quote: 'The word' }],
    })],
    {
      sources: {
        dup1: { handle: 'dup1', text: 'The word is here. The word is here.', role: 'user' },
      },
    },
  );
  await expect(generateSummary(ambiguous.ctx, ambiguousInput)).rejects.toThrow(
    'Invalid knowledge summary.',
  );
  expect(ambiguous.requests).toHaveLength(1);

  const missing = makeCtx([
    JSON.stringify({
      markdown: 'Summary.',
      openQuestions: [],
      sources: [{ handle: 'a1', quote: 'Not in the excerpt.' }],
    }),
  ]);
  await expect(generateSummary(missing.ctx, summaryInput())).rejects.toThrow(
    'Invalid knowledge summary.',
  );
  expect(missing.requests).toHaveLength(1);
});

test('generateSummary does not repair an overlapping ambiguous quote', async () => {
  const input: KnowledgeGenerateSummaryInput = {
    cardId: 'performance',
    title: 'Performance',
    discussions: [{ summary: 'Overlapping wording.', sources: [{ handle: 'overlap1' }] }],
  };
  const { ctx, requests } = makeCtx(
    [
      JSON.stringify({
        markdown: 'Overlapping wording.',
        openQuestions: [],
        sources: [{ handle: 'overlap1', quote: 'aa' }],
      }),
    ],
    {
      sources: {
        overlap1: { handle: 'overlap1', text: 'aaa', role: 'user' },
      },
    },
  );
  await expect(generateSummary(ctx, input)).rejects.toThrow('Invalid knowledge summary.');
  expect(requests).toHaveLength(1);
  const payload = parsePayload(requests[0]!);
  expect(payload.coverage).toBe('complete');
  expect(payload.evidence.map((evidence) => evidence.handle)).toEqual(['overlap1']);
  expect(payload.evidence[0]!.text).toBe('aaa');
  expect(requests[0]!.input).toContain('"handle": "overlap1"');
});

test('generateSummary refuses input over the token budget before a completion', async () => {
  const { ctx, requests } = makeCtx([JSON.stringify(validDraft())], {
    budgets: { inputTokens: 10 },
  });
  await expect(generateSummary(ctx, summaryInput())).rejects.toThrow(
    'Knowledge summary input exceeds token budget.',
  );
  expect(requests).toHaveLength(0);
});

test('generateSummary stops source reads at the read call budget and marks incomplete', async () => {
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(firstHandleDraft())], {
    budgets: { maxReadCalls: 1 },
  });
  const result = await generateSummary(ctx, summaryInput());
  expect(result).toEqual(firstHandleDraft());
  expect(sourceCalls).toEqual(['a1']);
  expect(requests).toHaveLength(1);
  const payload = parsePayload(requests[0]!);
  expect(payload.coverage).toBe('incomplete');
  expect(payload.evidence.map((evidence) => evidence.handle)).toEqual(['a1']);
  expect(payload.discussions.map((discussion) => discussion.index)).toEqual([0]);
});

test('generateSummary does not cut an excerpt that exceeds the read text budget', async () => {
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(firstHandleDraft())], {
    budgets: { maxReadTextChars: sampleBranchAText.length },
  });
  const result = await generateSummary(ctx, summaryInput());
  expect(result).toEqual(firstHandleDraft());
  expect(sourceCalls).toEqual(['a1', 'b1', 'q1', 'c1']);
  expect(requests).toHaveLength(1);
  const payload = parsePayload(requests[0]!);
  expect(payload.coverage).toBe('incomplete');
  expect(payload.evidence).toHaveLength(1);
  expect(payload.evidence[0]!.text).toBe(sampleBranchAText);
  expect(requests[0]!.input).not.toContain(sampleBranchBText);
});

test('generateSummary omits evidence that would exceed the input token budget', async () => {
  const probe = makeCtx([JSON.stringify(firstHandleDraft())], { budgets: { maxReadCalls: 1 } });
  await generateSummary(probe.ctx, summaryInput());
  const baseRequest = probe.requests[0]!;
  const inputTokens = estimateTokens(`${baseRequest.system}\n${baseRequest.input}`);
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(firstHandleDraft())], {
    budgets: { inputTokens },
  });
  const result = await generateSummary(ctx, summaryInput());
  expect(result).toEqual(firstHandleDraft());
  expect(sourceCalls).toEqual(['a1', 'b1', 'q1', 'c1']);
  expect(requests).toHaveLength(1);
  const payload = parsePayload(requests[0]!);
  expect(payload.coverage).toBe('incomplete');
  expect(payload.evidence.map((evidence) => evidence.handle)).toEqual(['a1']);
  expect(requests[0]!.input).not.toContain(sampleBranchBText);
});

test('generateSummary repairs malformed JSON once with the same payload', async () => {
  const { ctx, requests } = makeCtx(['not json {', JSON.stringify(validDraft())]);
  const result = await generateSummary(ctx, summaryInput());
  expect(result).toEqual(validDraft());
  expect(requests).toHaveLength(2);
  expect(requests[1]!.input).toBe(requests[0]!.input);
  expect(requests[1]!.system).toContain('malformed-json');
  expect(requests[1]!.system).not.toContain('not json');
  expect(requests[1]!.maxOutputTokens).toBe(512);
});

test('generateSummary repairs an invalid shape once', async () => {
  const { ctx, requests } = makeCtx([
    '{"markdown":"Summary.","openQuestions":[],"sources":[],"extra":1}',
    JSON.stringify(validDraft()),
  ]);
  const result = await generateSummary(ctx, summaryInput());
  expect(result).toEqual(validDraft());
  expect(requests).toHaveLength(2);
  expect(requests[1]!.system).toContain('invalid-shape');
});

test('generateSummary repairs an oversized markdown value once', async () => {
  const oversized = { ...validDraft(), markdown: 'x'.repeat(4001) };
  const { ctx, requests } = makeCtx([JSON.stringify(oversized), JSON.stringify(validDraft())]);
  const result = await generateSummary(ctx, summaryInput());
  expect(result).toEqual(validDraft());
  expect(requests).toHaveLength(2);
  expect(requests[1]!.system).toContain('invalid-shape');
});

test('generateSummary fails after a second malformed output', async () => {
  const { ctx, requests } = makeCtx(['{bad', 'still {bad']);
  await expect(generateSummary(ctx, summaryInput())).rejects.toThrow('Invalid knowledge summary.');
  expect(requests).toHaveLength(2);
});

test('generateSummary aborts before a read when the signal is already aborted', async () => {
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(validDraft())]);
  const controller = new AbortController();
  controller.abort();
  await expect(
    generateSummary({ ...ctx, signal: controller.signal }, summaryInput()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(sourceCalls).toEqual([]);
  expect(requests).toHaveLength(0);
});

test('generateSummary aborts after a read that aborts the signal', async () => {
  const controller = new AbortController();
  const { ctx, requests, sourceCalls } = makeCtx([JSON.stringify(validDraft())], {
    onSource: () => controller.abort(),
  });
  await expect(
    generateSummary({ ...ctx, signal: controller.signal }, summaryInput()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(sourceCalls).toEqual(['a1']);
  expect(requests).toHaveLength(0);
});

test('generateSummary aborts after a completion and does not repair', async () => {
  const controller = new AbortController();
  const { ctx, requests } = makeCtx(['{bad'], {
    onComplete: () => controller.abort(),
  });
  await expect(
    generateSummary({ ...ctx, signal: controller.signal }, summaryInput()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(requests).toHaveLength(1);
});
