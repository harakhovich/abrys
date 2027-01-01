import { z } from 'zod';
import { isReasoningModelError, isChatApiFallback, normalizeThrown, toLLMError } from './errors';
import { withRetry } from './retry';
import { readChatStream } from './chatStream';
import { buildResponsesBody, readResponsesStream } from './responses';
import { probeToolSupport } from './toolSupport';
import type {
  ChatApi,
  ChatChunk,
  ChatRequest,
  ConnectionTestResult,
  EmbeddingProvider,
  LLMProvider,
  LLMError,
  ModelCapabilities,
  ModelInfo,
  ProviderDeps,
} from './types';
import { buildAzureChatBody, DEFAULT_CAPS, l2normalize } from './azureOpenAI';

export interface OpenAICompatibleConfig {
  id: string;
  baseUrl: string;
  models: Map<string, ModelCapabilities>;
}

function trimBase(url: string): string {
  return url.replace(/\/+$/, '');
}

export function explicitChatApi(endpoint: string): ChatApi | undefined {
  const path = trimBase(new URL(endpoint).pathname);
  if (path.endsWith('/chat/completions')) return 'chat/completions';
  if (path.endsWith('/responses')) return 'responses';
}

export function compatibleUrl(baseUrl: string, op: ChatApi | 'models'): string {
  const explicit = explicitChatApi(baseUrl);
  if (explicit === op) return baseUrl;
  if (explicit) {
    const url = new URL(baseUrl);
    url.pathname = trimBase(url.pathname).slice(0, -explicit.length) + op;
    return url.href;
  }
  return `${trimBase(baseUrl)}/${op}`;
}

export const DEFAULT_COMPATIBLE_CAPS: ModelCapabilities = {
  ...DEFAULT_CAPS,
  contextWindow: 32_768,
  maxOutputTokens: 16_384,
  jsonMode: false,
};

const modelListSchema = z.object({ data: z.array(z.object({ id: z.string().min(1) })) });

export function compatibleModelDefaults(baseUrl: string, modelId: string): ModelCapabilities {
  const host = new URL(baseUrl).hostname;
  if (modelId === 'deepseek-ai/DeepSeek-V4.1-Flash-1214' && /^api\.tokenfactory(?:\.[a-z0-9-]+)?\.nebius\.com$/.test(host)) {
    return { ...DEFAULT_COMPATIBLE_CAPS, contextWindow: 1_048_576, maxOutputTokens: 393_216 };
  }
  return DEFAULT_COMPATIBLE_CAPS;
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly kind = 'openai_compatible' as const;
  readonly id: string;
  private readonly workingChatApis = new Map<string, ChatApi>();
  /** Models detected as reasoning (reject temperature/max_tokens); served with reasoning semantics. */
  private readonly detectedReasoning = new Set<string>();
  constructor(
    private readonly cfg: OpenAICompatibleConfig,
    private readonly deps: ProviderDeps,
  ) {
    this.id = cfg.id;
  }

  private async openStream(req: ChatRequest, caps: ModelCapabilities, op: ChatApi): Promise<Response> {
    return withRetry(
      async () => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        };
        const key = await this.deps.getSecret(this.id);
        if (key) headers.Authorization = `Bearer ${key}`;
        const r = await this.deps.fetch(compatibleUrl(this.cfg.baseUrl, op), {
          method: 'POST',
          headers,
          body: JSON.stringify(op === 'responses' ? buildResponsesBody(req, caps) : buildAzureChatBody(req, caps)),
          ...(req.signal ? { signal: req.signal } : {}),
        });
        if (!r.ok) throw await toLLMError(r);
        return r;
      },
      { ...(req.signal ? { signal: req.signal } : {}), ...(this.deps.sleep ? { sleep: this.deps.sleep } : {}) },
    );
  }

  capabilities(modelId: string): ModelCapabilities {
    return this.cfg.models.get(modelId) ?? compatibleModelDefaults(this.cfg.baseUrl, modelId);
  }

  async listModels(): Promise<ModelInfo[]> {
    if (this.cfg.models.size > 0) {
      return [...this.cfg.models].map(([id, capabilities]) => ({ id, label: id, capabilities }));
    }
    try {
      const headers: Record<string, string> = {};
      const key = await this.deps.getSecret(this.id);
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await this.deps.fetch(compatibleUrl(this.cfg.baseUrl, 'models'), { headers });
      if (!res.ok) return [];
      const result = modelListSchema.safeParse(await res.json());
      if (!result.success) return [];
      return result.data.data.map(({ id }) => ({ id, label: id, capabilities: this.capabilities(id) }));
    } catch {
      return [];
    }
  }

  chat(req: ChatRequest): AsyncIterable<ChatChunk> {
    return this.streamChat(req);
  }

  private async *streamChat(req: ChatRequest, testApi?: ChatApi): AsyncIterable<ChatChunk> {
    const baseCaps = this.capabilities(req.model);
    let caps = this.detectedReasoning.has(req.model) ? { ...baseCaps, reasoning: true } : baseCaps;
    const explicit = testApi ?? explicitChatApi(this.cfg.baseUrl);
    let op = explicit ?? this.workingChatApis.get(req.model) ?? (caps.responses ? 'responses' : 'chat/completions');
    let triedAlternate = false;
    let res: Response | null = null;
    // Retry once with reasoning parameters and once with the other API.
    for (let attempt = 0; attempt < 3 && !res; attempt++) {
      try {
        res = await this.openStream(req, caps, op);
      } catch (e) {
        // Reasoning models reject temperature/max_tokens on both APIs.
        if (isReasoningModelError(e) && !caps.reasoning) {
          this.detectedReasoning.add(req.model);
          caps = { ...baseCaps, reasoning: true };
          continue;
        }
        if (!explicit && !triedAlternate && isChatApiFallback(e)) {
          triedAlternate = true;
          op = op === 'responses' ? 'chat/completions' : 'responses';
          continue;
        }
        yield { type: 'error', error: normalizeThrown(e, req.signal) };
        return;
      }
    }
    if (!res) {
      yield { type: 'error', error: { code: 'server', message: 'Request failed after fallbacks.', retryable: false } };
      return;
    }
    this.workingChatApis.set(req.model, op);
    yield* (op === 'responses' ? readResponsesStream(res, req.signal) : readChatStream(res, req.signal));
  }

  testToolSupport(modelId: string, signal?: AbortSignal): Promise<boolean> {
    return probeToolSupport(this, modelId, signal);
  }

  async testConnection(modelId?: string): Promise<ConnectionTestResult> {
    const model = modelId ?? [...this.cfg.models.keys()][0] ?? 'default';
    const started = Date.now();
    const explicit = explicitChatApi(this.cfg.baseUrl);
    const apis: ChatApi[] = explicit ? [explicit] : ['responses', 'chat/completions'];
    const request: ChatRequest = { model, messages: [{ role: 'user', content: 'ping' }], maxOutputTokens: 16 };
    let error: LLMError = { code: 'network', message: 'The model returned no response.', retryable: true };
    for (const chatApi of apis) {
      for await (const chunk of this.streamChat(request, chatApi)) {
        if (chunk.type === 'delta' || chunk.type === 'done') {
          return { ok: true, latencyMs: Date.now() - started, model, chatApi };
        }
        if (chunk.type === 'error') {
          error = chunk.error;
          this.deps.onConnectionTestFailure?.(chatApi, error);
          break;
        }
      }
    }
    return { ok: false, latencyMs: Date.now() - started, model, error };
  }
}

export class OpenAICompatibleEmbeddingProvider implements EmbeddingProvider {
  constructor(
    readonly id: string,
    readonly modelId: string,
    readonly dim: number,
    private readonly baseUrl: string,
    private readonly deps: ProviderDeps,
  ) {}

  async embed(texts: string[], _kind: 'query' | 'passage', signal?: AbortSignal): Promise<Float32Array[]> {
    const response = await withRetry(async () => {
      const key = await this.deps.getSecret(this.id);
      if (!key) throw { code: 'auth', message: 'API key is not set', retryable: false };
      const result = await this.deps.fetch(`${trimBase(this.baseUrl)}/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: this.modelId, input: texts }),
        ...(signal ? { signal } : {}),
      });
      if (!result.ok) throw await toLLMError(result);
      return result;
    }, { ...(signal ? { signal } : {}), ...(this.deps.sleep ? { sleep: this.deps.sleep } : {}) });
    const body = await response.json() as { data: Array<{ index: number; embedding: number[] }> };
    const rows = body.data.toSorted((a, b) => a.index - b.index);
    if (rows.length !== texts.length || rows.some(({ index, embedding }, position) =>
      index !== position || !Array.isArray(embedding) || !embedding.length || !embedding.every(Number.isFinite))) {
      throw new Error('Invalid embedding response');
    }
    return rows.map(({ embedding }) => l2normalize(Float32Array.from(embedding)));
  }
}
