import { isReasoningModelError, isResponsesFallback, normalizeThrown, toLLMError } from './errors';
import { withRetry } from './retry';
import { readChatStream } from './chatStream';
import { buildResponsesBody, readResponsesStream } from './responses';
import { probeToolSupport } from './toolSupport';
import type {
  ChatChunk,
  ChatRequest,
  ConnectionTestResult,
  EmbeddingProvider,
  LLMProvider,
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

export function compatibleUrl(baseUrl: string, op: 'chat/completions' | 'responses' | 'models'): string {
  return `${trimBase(baseUrl)}/${op}`;
}

const COMPAT_DEFAULT: ModelCapabilities = {
  ...DEFAULT_CAPS,
  contextWindow: 8192,
  maxOutputTokens: 2048,
  jsonMode: false,
};

export class OpenAICompatibleProvider implements LLMProvider {
  readonly kind = 'openai_compatible' as const;
  readonly id: string;
  /** Models whose server rejected the Responses API; served via Chat Completions from then on. */
  private readonly responsesUnsupported = new Set<string>();
  /** Models detected as reasoning (reject temperature/max_tokens); served with reasoning semantics. */
  private readonly detectedReasoning = new Set<string>();
  constructor(
    private readonly cfg: OpenAICompatibleConfig,
    private readonly deps: ProviderDeps,
  ) {
    this.id = cfg.id;
  }

  private async openStream(req: ChatRequest, caps: ModelCapabilities, op: 'responses' | 'chat/completions'): Promise<Response> {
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
    return this.cfg.models.get(modelId) ?? COMPAT_DEFAULT;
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
      const json = (await res.json()) as { data?: Array<{ id: string }> };
      return (json.data ?? []).map((m) => ({ id: m.id, label: m.id, capabilities: COMPAT_DEFAULT }));
    } catch {
      return [];
    }
  }

  async *chat(req: ChatRequest): AsyncIterable<ChatChunk> {
    const baseCaps = this.capabilities(req.model);
    let caps = this.detectedReasoning.has(req.model) ? { ...baseCaps, reasoning: true } : baseCaps;
    let op: 'responses' | 'chat/completions' =
      caps.responses === true && !this.responsesUnsupported.has(req.model) ? 'responses' : 'chat/completions';
    let res: Response | null = null;
    // Up to two fallbacks: Responses → Chat Completions (server lacks the route),
    // then Chat Completions → reasoning semantics (model rejects temperature/max_tokens).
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
        // Responses route unavailable (400 "model not supported" / 404) → Chat Completions.
        if (op === 'responses' && isResponsesFallback(e)) {
          this.responsesUnsupported.add(req.model);
          op = 'chat/completions';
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
    yield* (op === 'responses' ? readResponsesStream(res, req.signal) : readChatStream(res, req.signal));
  }

  testToolSupport(modelId: string, signal?: AbortSignal): Promise<boolean> {
    return probeToolSupport(this, modelId, signal);
  }

  async testConnection(modelId?: string): Promise<ConnectionTestResult> {
    const model = modelId ?? [...this.cfg.models.keys()][0] ?? 'default';
    const started = Date.now();
    for await (const c of this.chat({ model, messages: [{ role: 'user', content: 'ping' }], maxOutputTokens: 16 })) {
      if (c.type === 'error') return { ok: false, latencyMs: Date.now() - started, model, error: c.error };
      if (c.type === 'delta' || c.type === 'done') return { ok: true, latencyMs: Date.now() - started, model };
    }
    return { ok: true, latencyMs: Date.now() - started, model };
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
