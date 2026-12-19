/**
 * Offline comparison for the reader-search routing decision.
 *
 * The automatic route is a deliberate simulation of the pre-search shape at
 * a359bcb: run hybridSearch before one model request. It does not execute the
 * old commit. The model-directed route uses the current read-only book tools
 * and a scripted provider; no network, credentials, or model intelligence are
 * involved. Timings are local fixture timings only.
 */
import { createProject } from '../../src/db/repos/projectsRepo';
import { ingestMaterial } from '../../src/materials/ingest';
import { bookTools, type Passage } from '../../src/materials/bookTools';
import { hybridSearch } from '../../src/search/hybrid';
import { mainBookDefinitions } from '../../src/materials/bookTools';
import { testCtx, testDb } from '../helpers';
import type { CoreCtx } from '../../src/ctx';
import type { ChatChunk, ChatMessage, ChatRequest, EmbeddingProvider, LLMProvider, ModelCapabilities, ModelInfo, ToolCall } from '../../src/llm/types';
import type { ConnectionTestResult } from '../../src/llm/types';
import type { ProviderRegistry } from '../../src/llm/registry';

type Route = 'automatic-pre-search' | 'model-directed';
type ToolPlan =
  | { name: 'search_document'; arguments: { query: string; mode: 'exact' | 'keyword' | 'semantic' | 'hybrid' } }
  | { name: 'read_pages'; arguments: { from: number; to: number } };

interface EvalCase {
  id: string;
  label: string;
  question: string;
  expectedPages: number[];
  lookupRequired: boolean;
  context?: string;
  plan?: ToolPlan;
}

interface Observation {
  vector: boolean;
  route: Route;
  caseId: string;
  expectedPages: number[];
  retrievalPages: number[];
  availablePages: number[];
  citationPages: number[];
  errors: string[];
  missedPages: number[];
  searchCalls: number;
  toolCalls: number;
  modelCalls: number;
  embeddingCalls: number;
  elapsedMs: number;
}

const BOOK = [
  '# Harbor Ledger\nThe harbor opens at dawn. The captain records this supplied quotation for the next turn.',
  '# Lantern Protocol\nThe exact quotation is: “The lantern protocol begins at first bell.” It is repeated here only once.',
  '# Rare Mechanism\nThe zelythic inversion reverses the order of the measured terms before comparison.',
  '# Sampling Constraint\nOnly returning volunteers answered the survey; the result therefore says little about first-time visitors.',
].join('\n\n');

const CASES: EvalCase[] = [
  {
    id: 'exact-quotation',
    label: 'exact quotation',
    question: 'Where does the book say “The exact quotation is: “The lantern protocol begins at first bell.””?',
    expectedPages: [2],
    lookupRequired: true,
    plan: { name: 'search_document', arguments: { query: 'The lantern protocol begins at first bell.', mode: 'exact' } },
  },
  {
    id: 'rare-terminology',
    label: 'rare terminology',
    question: 'What does the book call the reversal of measured terms?',
    expectedPages: [3],
    lookupRequired: true,
    plan: { name: 'search_document', arguments: { query: 'zelythic inversion', mode: 'keyword' } },
  },
  {
    id: 'paraphrase-vector',
    label: 'paraphrase with scripted same-book vector',
    question: 'Can these respondents reflect newcomers?',
    expectedPages: [4],
    lookupRequired: true,
    plan: { name: 'search_document', arguments: { query: 'Can these respondents reflect newcomers?', mode: 'semantic' } },
  },
  {
    id: 'contextual-follow-up',
    label: 'contextual follow-up',
    question: 'Why does that matter for the comparison?',
    expectedPages: [3],
    lookupRequired: true,
    context: 'Earlier in this same book discussion, the reader saw the zelythic inversion on page 3.',
    plan: { name: 'read_pages', arguments: { from: 3, to: 3 } },
  },
  {
    id: 'no-lookup',
    label: 'prompt needing no lookup',
    question: 'Restate only the supplied sentence above; do not look anything up.',
    expectedPages: [1],
    lookupRequired: false,
    context: 'Supplied evidence [p.1]: “The harbor opens at dawn.”',
  },
];

const CAPS: ModelCapabilities = {
  streaming: true,
  contextWindow: 8192,
  maxOutputTokens: 1024,
  tools: true,
  jsonMode: false,
  vision: false,
  reasoning: false,
};

class ScriptedProvider implements LLMProvider {
  readonly id = 'offline-book-eval';
  readonly kind = 'mock' as const;
  readonly calls: ChatRequest[] = [];

  capabilities(): ModelCapabilities {
    return CAPS;
  }

  async listModels(): Promise<ModelInfo[]> {
    return [{ id: 'fixture', label: 'Offline fixture', capabilities: CAPS }];
  }

  async testConnection(): Promise<ConnectionTestResult> {
    return { ok: true, latencyMs: 0, model: 'fixture' };
  }

  async *chat(request: ChatRequest): AsyncIterable<ChatChunk> {
    const { signal: _signal, ...recorded } = request;
    this.calls.push(recorded);
    const latestUser = [...request.messages].reverse().find((message) => message.role === 'user')?.content ?? '';
    const caseId = CASES.find((entry) => latestUser.includes(`case=${entry.id}`))?.id ??
      CASES.find((entry) => request.messages.some((message) => message.content.includes(`case=${entry.id}`)))?.id;
    const entry = CASES.find((candidate) => candidate.id === caseId);
    const toolResult = request.messages.at(-1)?.role === 'tool' ? request.messages.at(-1)?.content : null;
    if (entry?.plan && !toolResult && request.tools?.length && request.toolChoice !== 'none') {
      const call: ToolCall = {
        id: `fixture-${entry.id}`,
        name: entry.plan.name,
        arguments: JSON.stringify(entry.plan.arguments),
      };
      yield { type: 'tool_call', call };
      yield { type: 'done', finishReason: 'tool_calls' };
      return;
    }
    const toolPages = toolResult
      ? [...toolResult.matchAll(/"page":(\d+)/g)].map((match) => Number(match[1]))
      : [];
    // The provider is a fixed fixture, so its final answer selects the first
    // page actually returned by the tool, preserving native result order.
    const pages = toolPages.length
      ? [toolPages[0]!]
      : [...latestUser.matchAll(/\[p\.(\d+)\]/g)].map((match) => Number(match[1])).slice(0, 1);
    const uniquePages = [...new Set(pages)].sort((a, b) => a - b);
    const answer = uniquePages.length
      ? `Fixture answer; evidence [p.${uniquePages.join('], [p.')}].`
      : 'Fixture answer; no book lookup was requested.';
    yield { type: 'delta', text: answer };
    yield { type: 'usage', promptTokens: 1, completionTokens: answer.split(/\s+/u).length, cachedTokens: 0 };
    yield { type: 'done', finishReason: 'stop' };
  }
}

function fixtureEmbedding(calls: { count: number }): EmbeddingProvider {
  return {
    id: 'offline-book-eval',
    modelId: 'same-book-v1',
    dim: 4,
    async embed(texts, _kind) {
      calls.count += 1;
      return texts.map((text) => {
        const lower = text.toLowerCase();
        if (lower.includes('harbor') || lower.includes('dawn')) return new Float32Array([1, 0, 0, 0]);
        if (lower.includes('lantern') || lower.includes('first bell')) return new Float32Array([0, 1, 0, 0]);
        if (lower.includes('zelythic') || lower.includes('inversion') || lower.includes('matter')) return new Float32Array([0, 0, 1, 0]);
        if (lower.includes('respondents') || lower.includes('reflect') || lower.includes('newcomers') || lower.includes('volunteers')) return new Float32Array([0, 0, 0, 1]);
        return new Float32Array([1, 1, 1, 1]);
      });
    },
  };
}

function withEmbedding(ctx: CoreCtx & { provider: ScriptedProvider }, provider: EmbeddingProvider | null): void {
  const registry = ctx.providers as ProviderRegistry & { embedding: () => Promise<EmbeddingProvider | null> };
  registry.embedding = async () => provider;
}

async function drain(provider: ScriptedProvider, request: ChatRequest): Promise<string> {
  let answer = '';
  for await (const chunk of provider.chat(request)) if (chunk.type === 'delta') answer += chunk.text;
  return answer;
}

function pagesFromAnswer(answer: string): number[] {
  return [...new Set([...answer.matchAll(/\[p\.(\d+)\]/g)].map((match) => Number(match[1])))].sort((a, b) => a - b);
}

function asPages(hits: Array<{ pageStart: number }>): number[] {
  return [...new Set(hits.map((hit) => hit.pageStart))].sort((a, b) => a - b);
}

function missing(expected: number[], actual: number[]): number[] {
  return expected.filter((page) => !actual.includes(page));
}

async function automaticRoute(
  ctx: CoreCtx & { provider: ScriptedProvider },
  projectId: string,
  materialId: string,
  entry: EvalCase,
  vector: boolean,
  embeddingCalls: { count: number },
): Promise<Observation> {
  const started = performance.now();
  const result = await hybridSearch(ctx, { query: entry.question, projectId, materialId, k: 5 });
  const retrievalPages = asPages(result.hits);
  const supplied = entry.context ? `${entry.context}\n` : '';
  const evidence = result.hits.map((hit) => `[p.${hit.pageStart}] ${hit.text}`).join('\n');
  const request: ChatRequest = {
    model: 'fixture',
    messages: [{ role: 'user', content: `case=${entry.id}\n${supplied}${evidence}\n${entry.question}` }],
    metadata: { task: 'tutor' },
  };
  const answer = await drain(ctx.provider, request);
  const citationPages = pagesFromAnswer(answer);
  const suppliedPages = [...(entry.context ?? '').matchAll(/\[p\.(\d+)\]/g)].map((match) => Number(match[1]));
  const extraPages = citationPages.filter((page) => !entry.expectedPages.includes(page));
  return {
    vector,
    route: 'automatic-pre-search',
    caseId: entry.id,
    expectedPages: entry.expectedPages,
    retrievalPages,
    availablePages: [...new Set([...suppliedPages, ...retrievalPages])],
    citationPages,
    errors: extraPages.length ? [`extra:${formatPages(extraPages)}`] : [],
    missedPages: missing(entry.expectedPages, citationPages),
    searchCalls: 1,
    toolCalls: 0,
    modelCalls: ctx.provider.calls.length,
    embeddingCalls: embeddingCalls.count,
    elapsedMs: Number((performance.now() - started).toFixed(2)),
  };
}

async function modelDirectedRoute(
  ctx: CoreCtx & { provider: ScriptedProvider },
  projectId: string,
  materialId: string,
  chatId: string,
  threadId: string,
  entry: EvalCase,
  vector: boolean,
  embeddingCalls: { count: number },
): Promise<Observation> {
  const started = performance.now();
  const passages: Passage[] = [];
  const initial: ChatMessage = {
    role: 'user',
    content: `case=${entry.id}\n${entry.context ?? ''}\n${entry.question}`,
  };
  const request: ChatRequest = {
    model: 'fixture',
    messages: [initial],
    tools: mainBookDefinitions,
    metadata: { task: 'tutor' },
  };
  const firstChunks: ChatChunk[] = [];
  for await (const chunk of ctx.provider.chat(request)) firstChunks.push(chunk);
  const toolChunk = firstChunks.find((chunk): chunk is Extract<ChatChunk, { type: 'tool_call' }> => chunk.type === 'tool_call');
  const errors: string[] = [];
  let retrievalPages: number[] = [];
  let toolCalls = 0;
  let answer: string;
  if (toolChunk) {
    toolCalls = 1;
    const scope = (await ctx.db.select<{ title: string; version: string | null }>(
      'SELECT title,blob_sha256 AS version FROM materials WHERE id=$1', [materialId],
    ))[0];
    if (!scope) throw new Error('fixture material missing');
    const read = bookTools(ctx, { projectId, materialId, version: scope.version, title: scope.title }, chatId, threadId, passages, true);
    const content = await read(toolChunk.call, 7000);
    if (content === 'semantic_unavailable' || content === 'search_failed' || content === 'no_matches') errors.push(content);
    retrievalPages = [...new Set(passages.map((passage) => passage.page))].sort((a, b) => a - b);
    const toolMessages: ChatMessage[] = [
      ...request.messages,
      { role: 'assistant', content: '', toolCalls: [toolChunk.call] },
      { role: 'tool', toolCallId: toolChunk.call.id, content },
    ];
    answer = await drain(ctx.provider, { ...request, messages: toolMessages, toolChoice: 'none' });
  } else {
    toolCalls = 0;
    answer = firstChunks.filter((chunk): chunk is Extract<ChatChunk, { type: 'delta' }> => chunk.type === 'delta').map((chunk) => chunk.text).join('');
  }
  const citationPages = pagesFromAnswer(answer);
  const suppliedPages = [...(entry.context ?? '').matchAll(/\[p\.(\d+)\]/g)].map((match) => Number(match[1]));
  return {
    vector,
    route: 'model-directed',
    caseId: entry.id,
    expectedPages: entry.expectedPages,
    retrievalPages,
    availablePages: [...new Set([...suppliedPages, ...retrievalPages])],
    citationPages,
    errors,
    missedPages: missing(entry.expectedPages, citationPages),
    searchCalls: toolChunk?.call.name === 'search_document' ? 1 : 0,
    toolCalls,
    modelCalls: ctx.provider.calls.length,
    embeddingCalls: embeddingCalls.count,
    elapsedMs: Number((performance.now() - started).toFixed(2)),
  };
}

async function run(vector: boolean, route: Route, entry: EvalCase): Promise<Observation> {
  const db = await testDb();
  const provider = new ScriptedProvider();
  const ctx = testCtx(db, { embedding: false, tools: true }) as unknown as CoreCtx & { provider: ScriptedProvider };
  ctx.provider = provider;
  const embeddingCalls = { count: 0 };
  withEmbedding(ctx, vector ? fixtureEmbedding(embeddingCalls) : null);
  const project = await createProject(db, { title: 'Offline book evaluation', now: ctx.now().toISOString() });
  const material = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'fixture.md', bytes: new TextEncoder().encode(BOOK) },
  });
  const chat = await (await import('../../src/materials/reader')).readerFor(ctx, project.id, material.id).startChat();
  if (!chat.mainThreadId) throw new Error('fixture chat has no main thread');
  // Exclude passage indexing from the route metric; only query embedding
  // invocations made during this turn are reported.
  embeddingCalls.count = 0;
  const result = route === 'automatic-pre-search'
    ? await automaticRoute(ctx, project.id, material.id, entry, vector, embeddingCalls)
    : await modelDirectedRoute(ctx, project.id, material.id, chat.id, chat.mainThreadId, entry, vector, embeddingCalls);
  return result;
}

function formatPages(pages: number[]): string {
  return pages.length ? pages.join(',') : '—';
}

function report(observations: Observation[]): string {
  const lines = [
    '# Offline model-directed book-search evaluation',
    '',
    'Fixture: four synthetic Markdown pages, five fixed questions, a scripted provider, and a deterministic four-dimensional same-book embedding. The automatic route deliberately simulates the a359bcb pre-search shape with current `hybridSearch`; it is not a run of the old commit. The model-directed route uses current `bookTools` and its `exact`, `keyword`, `semantic`, and `read_pages` paths.',
    '',
    'The scripted final answer cites only the first page returned by a tool or the first supplied page anchor; expected pages are used only by the scorer. Embedding calls are per-turn query invocations; passage indexing is excluded. All values below are from this local run. `ms` is process-local fixture time, not network latency or model quality. Disabled-vector semantic misses are an expected observation, not a product claim.',
    '',
    '| vectors | route | case | expected | retrieved | citations | errors / missed | searches | tools | model calls | embedding calls | ms |',
    '|---|---|---|---:|---:|---:|---|---:|---:|---:|---:|---:|',
  ];
  for (const item of observations) {
    const issue = [...item.errors, ...(item.missedPages.length ? [`miss:${formatPages(item.missedPages)}`] : [])].join(', ') || '—';
    lines.push(`| ${item.vector ? 'on' : 'off'} | ${item.route} | ${item.caseId} | ${formatPages(item.expectedPages)} | ${formatPages(item.retrievalPages)} | ${formatPages(item.citationPages)} | ${issue} | ${item.searchCalls} | ${item.toolCalls} | ${item.modelCalls} | ${item.embeddingCalls} | ${item.elapsedMs.toFixed(2)} |`);
  }
  return lines.join('\n');
}

async function main(): Promise<void> {
  const observations: Observation[] = [];
  for (const vector of [true, false]) {
    for (const entry of CASES) {
      observations.push(await run(vector, 'automatic-pre-search', entry));
      observations.push(await run(vector, 'model-directed', entry));
    }
  }

  for (const observation of observations.filter((item) => item.vector && item.route === 'model-directed')) {
    const entry = CASES.find((candidate) => candidate.id === observation.caseId)!;
    if (entry.lookupRequired && observation.missedPages.length) throw new Error(`vector-on model route missed ${observation.caseId}`);
    if (!entry.lookupRequired && observation.searchCalls !== 0) throw new Error('no-lookup case invoked a search tool');
  }
  for (const observation of observations.filter((item) => item.route === 'automatic-pre-search')) {
    if (observation.searchCalls !== 1 || observation.modelCalls !== 1) throw new Error(`automatic route call count changed for ${observation.caseId}`);
  }
  for (const observation of observations.filter((item) => !item.vector && item.route === 'model-directed' && item.caseId !== 'paraphrase-vector')) {
    if (observation.missedPages.length) throw new Error(`vector-off model route missed ${observation.caseId}`);
  }
  for (const observation of observations.filter((item) => item.route === 'model-directed' && item.caseId === 'no-lookup')) {
    if (observation.embeddingCalls !== 0) throw new Error('no-lookup case invoked an embedding query');
  }
  const semanticWithVectors = observations.find((item) => item.route === 'model-directed' && item.vector && item.caseId === 'paraphrase-vector');
  if (semanticWithVectors?.embeddingCalls !== 1) throw new Error('semantic model route did not make one query embedding call');
  for (const observation of observations) {
    if (observation.citationPages.some((page) => !observation.availablePages.includes(page))) {
      throw new Error(`citation escaped available evidence for ${observation.route}/${observation.caseId}`);
    }
  }
  const disabledParaphrase = observations.find((item) => !item.vector && item.route === 'model-directed' && item.caseId === 'paraphrase-vector');
  if (!disabledParaphrase?.errors.includes('semantic_unavailable')) throw new Error('disabled-vector semantic condition was not observed');
  process.stdout.write(report(observations) + '\n');
}

if (import.meta.main) await main();
