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
  LLMError,
  LLMProvider,
  ModelCapabilities,
  ModelInfo,
  ProviderDeps,
} from './types';

export interface AzureConfig {
  id: string;
  endpoint: string;
  apiMode?: 'v1' | 'legacy';
  apiVersion?: string;
  authHeader?: 'api-key' | 'bearer';
  models: Map<string, ModelCapabilities>;
}

export const DEFAULT_CAPS: ModelCapabilities = {
  streaming: true,
  contextWindow: 128_000,
  maxOutputTokens: 16_384,
  tools: false,
  jsonMode: true,
  vision: false,
  reasoning: false,
};

export function trimEndpoint(e: string): string {
  return e.replace(/\/+$/, '').replace(/\/openai(\/.*)?$/, '');
}

export function azureUrl(
  cfg: Pick<AzureConfig, 'endpoint' | 'apiMode' | 'apiVersion'>,
  op: 'chat/completions' | 'responses' | 'embeddings',
  deployment: string,
): string {
  const base = trimEndpoint(cfg.endpoint);
  if ((cfg.apiMode ?? 'v1') === 'v1') return `${base}/openai/v1/${op}`;
  const v = encodeURIComponent(cfg.apiVersion ?? '2024-10-21');
  return `${base}/openai/deployments/${encodeURIComponent(deployment)}/${op}?api-version=${v}`;
}

async function authHeaders(
  cfg: Pick<AzureConfig, 'id' | 'authHeader'>,
  deps: ProviderDeps,
): Promise<Record<string, string>> {
  const key = await deps.getSecret(cfg.id);
  if (!key) throw { code: 'auth', message: 'API key is not set', retryable: false } satisfies LLMError;
  return cfg.authHeader === 'bearer' ? { Authorization: `Bearer ${key}` } : { 'api-key': key };
}

export function buildAzureChatBody(req: ChatRequest, caps: ModelCapabilities): Record<string, unknown> {
  const max = req.maxOutputTokens === undefined ? undefined : Math.min(req.maxOutputTokens, caps.maxOutputTokens);
  return {
    model: req.model,
    messages: req.messages.map((message) => message.role === 'tool'
      ? { role: 'tool', content: message.content, tool_call_id: message.toolCallId }
      : message.role === 'assistant' && message.toolCalls?.length
        ? { role: message.role, content: message.content, ...(message.reasoningContent ? { reasoning_content: message.reasoningContent } : {}), tool_calls: message.toolCalls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) }
        : message.role === 'user' && message.image
          ? { role: 'user', content: [{ type: 'text', text: message.content }, { type: 'image_url', image_url: { url: message.image } }] }
          : { role: message.role, content: message.content }),
    ...(req.tools?.length ? {
      tools: req.tools.map(({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } })),
      tool_choice: typeof req.toolChoice === 'object' ? { type: 'function', function: { name: req.toolChoice.name } } : req.toolChoice ?? 'auto',
      parallel_tool_calls: false,
    } : {}),
    stream: true,
    stream_options: { include_usage: true },
    ...(max === undefined ? {} : caps.reasoning ? { max_completion_tokens: max } : { max_tokens: max }),
    ...(!caps.reasoning && req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.responseFormat === 'json' && caps.jsonMode ? { response_format: { type: 'json_object' } } : {}),
  };
}

export class AzureOpenAIProvider implements LLMProvider {
  readonly kind = 'azure_openai' as const;
  readonly id: string;
  /** Models whose deployment rejected the Responses API; served via Chat Completions from then on. */
  private readonly responsesUnsupported = new Set<string>();
  /** Models detected as reasoning (reject temperature/max_tokens); served with reasoning semantics. */
  private readonly detectedReasoning = new Set<string>();
  constructor(
    private readonly cfg: AzureConfig,
    private readonly deps: ProviderDeps,
  ) {
    this.id = cfg.id;
  }

  private async openStream(req: ChatRequest, caps: ModelCapabilities, op: 'responses' | 'chat/completions'): Promise<Response> {
    return withRetry(
      async () => {
        const r = await this.deps.fetch(azureUrl(this.cfg, op, req.model), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            ...(await authHeaders(this.cfg, this.deps)),
          },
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
    return this.cfg.models.get(modelId) ?? DEFAULT_CAPS;
  }

  async listModels(): Promise<ModelInfo[]> {
    return [...this.cfg.models].map(([id, capabilities]) => ({ id, label: id, capabilities }));
  }

  async *chat(req: ChatRequest): AsyncIterable<ChatChunk> {
    const baseCaps = this.capabilities(req.model);
    let caps = this.detectedReasoning.has(req.model) ? { ...baseCaps, reasoning: true } : baseCaps;
    let op: 'responses' | 'chat/completions' =
      caps.responses === true && !this.responsesUnsupported.has(req.model) ? 'responses' : 'chat/completions';
    let res: Response | null = null;
    // Up to two fallbacks: Responses → Chat Completions (deployment lacks the
    // route), then Chat Completions → reasoning semantics (model rejects
    // temperature/max_tokens). Each is remembered so it costs one extra request.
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
    const model = modelId ?? [...this.cfg.models.keys()][0];
    if (!model) return { ok: false, latencyMs: 0, error: { code: 'not_found', message: 'No deployments configured', retryable: false } };
    const started = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      for await (const c of this.chat({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        maxOutputTokens: 16,
        signal: ctrl.signal,
      })) {
        if (c.type === 'error' && c.error.code !== 'content_filter') {
          return { ok: false, latencyMs: Date.now() - started, model, error: c.error };
        }
        if (c.type === 'delta' || c.type === 'done') break;
      }
      return { ok: true, latencyMs: Date.now() - started, model };
    } finally {
      clearTimeout(timer);
      ctrl.abort();
    }
  }
}

export function l2normalize(v: Float32Array): Float32Array {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i]! / n;
  return out;
}

export class AzureEmbeddingProvider implements EmbeddingProvider {
  readonly id: string;
  readonly modelId: string;
  readonly dim: number;
  constructor(
    private readonly cfg: Omit<AzureConfig, 'models'> & { deployment: string; dim: number },
    private readonly deps: ProviderDeps,
  ) {
    this.id = cfg.id;
    this.modelId = cfg.deployment;
    this.dim = cfg.dim;
  }

  async embed(texts: string[], _kind: 'query' | 'passage', signal?: AbortSignal): Promise<Float32Array[]> {
    const res = await withRetry(
      async () => {
        const r = await this.deps.fetch(azureUrl(this.cfg, 'embeddings', this.cfg.deployment), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(await authHeaders(this.cfg, this.deps)) },
          body: JSON.stringify({ model: this.cfg.deployment, input: texts }),
          ...(signal ? { signal } : {}),
        });
        if (!r.ok) throw await toLLMError(r);
        return r;
      },
      { ...(signal ? { signal } : {}), ...(this.deps.sleep ? { sleep: this.deps.sleep } : {}) },
    );
    const json = (await res.json()) as { data: Array<{ index: number; embedding: number[] }> };
    return json.data
      .sort((a, b) => a.index - b.index)
      .map((d) => l2normalize(Float32Array.from(d.embedding)));
  }
}
