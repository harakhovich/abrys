import type { EmbeddingProvider } from './types';
import type { ModelParams, ModelRole, ProviderRegistry, Resolved } from './registry';
import type {
  ChatChunk,
  ChatRequest,
  ConnectionTestResult,
  LLMError,
  LLMProvider,
  ModelCapabilities,
  ModelInfo,
} from './types';
import { DEFAULT_CAPS } from './azureOpenAI';
import { HashEmbedding } from './hashEmbedding';

export interface MockOptions {
  id?: string;
  script?: 'echo' | 'tutor';
  delayMs?: number;
  error?: LLMError;
  slowMarker?: string;
  tools?: boolean;
  vision?: boolean;
}

export const MOCK_CAPS: ModelCapabilities = { ...DEFAULT_CAPS, contextWindow: 8192, maxOutputTokens: 1024 };

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
  });
}

export class MockProvider implements LLMProvider {
  readonly kind = 'mock' as const;
  readonly id: string;
  readonly calls: ChatRequest[] = [];
  constructor(private readonly opts: MockOptions = {}) {
    this.id = opts.id ?? 'mock';
  }

  capabilities(_modelId: string): ModelCapabilities {
    return { ...MOCK_CAPS, vision: this.opts.vision ?? false, tools: this.opts.tools ?? false };
  }

  async listModels(): Promise<ModelInfo[]> {
    return [{ id: 'mock-chat', label: 'Mock tutor', capabilities: this.capabilities('mock-chat') }];
  }

  private reply(req: ChatRequest): string {
    const last = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const task = req.metadata?.task;
    if (task === 'document_plan') {
      const data = JSON.parse(last) as { purpose?: string; newEvidenceIds: string[]; evidence: Array<{ id: string; speaker: 'user' | 'assistant'; text: string }> };
      const fresh = new Set(data.newEvidenceIds);
      const evidence = data.evidence.filter((source) => fresh.has(source.id));
      return JSON.stringify({ purpose: data.purpose ?? 'A record of the discussion', purposeOrigin: data.purpose ? 'user' : 'inferred',
        parts: [{ chapters: [{ heading: 'Discussion', purpose: 'Explain the discussion and its results', points: (evidence.length ? evidence : data.evidence).slice(0, 4).map((source) => ({
          text: source.text.slice(0, 160), sourceIds: [source.id], attribution: { kind: 'direct', speaker: source.speaker },
        })) }] }] });
    }
    if (task === 'document_write') {
      const data = JSON.parse(last) as { chapter: { heading: string; points: Array<{ text: string; sourceIds: string[] }> } };
      const markdown = `## ${data.chapter.heading}\n\n${data.chapter.points.map((point) => `${point.text} ${point.sourceIds.map((id) => `[ref:${id}]`).join(' ')}`).join('\n\n')}`;
      const recorded = data.chapter.points.at(-1)?.text.slice(-160) ?? data.chapter.heading;
      return JSON.stringify({ markdown, summary: { discussed: data.chapter.heading, recorded } });
    }
    if (task === 'summary' || task === 'compact') return last.replace(/\s+/g, ' ').slice(0, 280);
    if (task === 'title') {
      const { question } = JSON.parse(last) as { question: string };
      return question.replace(/\s+/g, ' ').trim().slice(0, 48);
    }
    if (task === 'map_extract') {
      if (last.includes('[[bad-json]]')) return '{';
      return JSON.stringify({ concepts: [{ slug: 'homomorphism', label: 'Homomorphism', edges: [] }] });
    }
    if (this.opts.script === 'tutor') return `A useful next step: ${last.slice(0, 180)}`;
    return `Echo: ${last}`;
  }

  async *chat(req: ChatRequest): AsyncIterable<ChatChunk> {
    const { signal, ...recorded } = req;
    this.calls.push(recorded);
    if (signal?.aborted) {
      yield { type: 'done', finishReason: 'abort' };
      return;
    }
    if (this.opts.error) {
      yield { type: 'error', error: this.opts.error };
      return;
    }
    const last = [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const searchQuery = /\[\[search\]\]\s*([^\n]+)/.exec(last)?.[1];
    const toolResult = req.messages.at(-1);
    const bookTools = req.tools?.some((tool) => tool.name === 'read_pages' || tool.name === 'search_document');
    const mainBookSearch = req.tools?.find((tool) => tool.name === 'search_document')?.parameters;
    const requiresSearchMode = Boolean(mainBookSearch && typeof mainBookSearch === 'object' && 'required' in mainBookSearch &&
      Array.isArray(mainBookSearch.required) && mainBookSearch.required.includes('mode'));
    const hasBookEvidence = req.messages.some((message) => message.role === 'user' && message.content.match(/\[S\d+\]/));
    if (req.tools?.some((tool) => tool.name === 'web_search') && searchQuery && toolResult?.role !== 'tool' && req.toolChoice !== 'none') {
      yield { type: 'tool_call', call: { id: 'mock-search-call', name: 'web_search', arguments: JSON.stringify({ query: searchQuery }) } };
      yield { type: 'done', finishReason: 'tool_calls' }; return;
    }
    if (bookTools && !hasBookEvidence && !req.messages.some((message) => message.role === 'tool') && req.toolChoice !== 'none') {
      yield {
        type: 'tool_call',
        call: { id: 'mock-book-call', name: 'search_document', arguments: JSON.stringify({ query: last.slice(-300), ...(requiresSearchMode ? { mode: 'keyword' } : {}) }) },
      };
      yield { type: 'done', finishReason: 'tool_calls' };
      return;
    }
    let text = this.reply(req);
    if (toolResult?.role === 'tool' && req.tools?.length) {
      let result: unknown;
      try {
        result = JSON.parse(toolResult.content) as unknown;
      } catch {
        result = undefined;
      }
      const isWebResult = req.messages.some((message) => message.role === 'assistant' &&
        message.toolCalls?.some((call) => call.id === toolResult.toolCallId && call.name === 'web_search'));
      if (bookTools && !isWebResult) {
        const passages = Array.isArray(result) ? result.filter((item): item is { source: string; text: string } =>
          Boolean(item && typeof item === 'object' && 'source' in item && 'text' in item && typeof item.source === 'string' && typeof item.text === 'string'),
        ) : [];
        text = passages.length ? `Echo: ${passages.map((item) => `${item.source} ${item.text}`).join('\n\n')}` : `Echo: ${toolResult.content}`;
      } else {
        const searchResult = result as { results?: Array<{ title: string; url: string }>; error?: string } | undefined;
        text = searchResult?.error ? 'Search was unavailable. Online information was not verified.' : searchResult?.results?.length
          ? `Echo: Found [${searchResult.results[0]!.title}](${searchResult.results[0]!.url}). This is a search snippet, not a full page.`
          : 'No search results were found.';
      }
    }
    const userText = req.messages.filter((message) => message.role === 'user').at(-1)?.content ?? '';
    if (bookTools && toolResult?.role === 'tool') {
      for (const marker of ['[[wait]]', this.opts.slowMarker ?? '[[slow]]']) {
        if (userText.includes(marker) && !text.includes(marker)) text += ' ' + marker;
      }
    }
    // Deterministic first-token latency for offline UI tests of the waiting state.
    if (req.metadata?.task === 'tutor' && text.includes('[[wait]]')) {
      await pause(2500, signal);
      if (signal?.aborted) {
        yield { type: 'done', finishReason: 'abort' };
        return;
      }
    }
    if (text.includes('[[429]]') || text.includes('[[rate_limit]]')) {
      yield { type: 'error', error: { code: 'rate_limit', message: 'slow down', retryable: true, retryAfterMs: 10 } };
      return;
    }
    if (text.includes('[[content_filter]]')) {
      yield { type: 'error', error: { code: 'content_filter', message: 'blocked', retryable: false } };
      return;
    }
    const slow = text.includes(this.opts.slowMarker ?? '[[slow]]');
    const delay = slow ? (this.opts.delayMs ?? 80) : (this.opts.delayMs ?? 0);
    const parts = text.split(/(\s+)/).filter((p) => p.length > 0);
    for (const part of parts) {
      if (signal?.aborted) {
        yield { type: 'done', finishReason: 'abort' };
        return;
      }
      if (delay > 0) {
        await pause(delay, signal);
        if (signal?.aborted) {
          yield { type: 'done', finishReason: 'abort' };
          return;
        }
      }
      yield { type: 'delta', text: part };
    }
    yield { type: 'usage', promptTokens: 12, completionTokens: Math.max(1, parts.length), cachedTokens: 0 };
    yield { type: 'done', finishReason: 'stop' };
  }

  async testConnection(): Promise<ConnectionTestResult> {
    return { ok: true, latencyMs: 1, model: 'mock-chat' };
  }

  /** Standalone registry for the CLI, tests, and browser mock mode. */
  static registry(opts: MockOptions & { embedding?: boolean } = {}): ProviderRegistry {
    const provider = new MockProvider(opts);
    const embedding: EmbeddingProvider | null = opts.embedding === false ? null : new HashEmbedding(provider.id);
    return {
      get(id) {
        if (id !== provider.id && id !== 'mock') throw new Error(`Provider not found: ${id}`);
        return provider;
      },
      async resolve(role: Exclude<ModelRole, 'embedding'>): Promise<Resolved> {
        const params: ModelParams = { temperature: 0.4, ...(role === 'fast' ? { maxOutputTokens: 600 } : {}), contextBudget: 'auto' };
        return { provider, model: 'mock-chat', params, caps: provider.capabilities('mock-chat'), role };
      },
      async embedding() {
        return embedding;
      },
      async reload() {},
      async list() {
        return [{ id: provider.id, kind: 'mock', displayName: 'Mock', enabled: true, hasSecret: false }];
      },
    };
  }
}
