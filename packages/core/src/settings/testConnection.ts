import type { CoreCtx } from '../ctx';
import type { ModelRef } from '../llm/registry';
import { AzureEmbeddingProvider, AzureOpenAIProvider, type AzureConfig } from '../llm/azureOpenAI';
import { OpenAICompatibleEmbeddingProvider, OpenAICompatibleProvider } from '../llm/openaiCompatible';
import { normalizeThrown } from '../llm/errors';
import type { ConnectionTestResult, ModelCapabilities, ProviderDeps } from '../llm/types';
import { getSetting } from '../db/repos/settingsRepo';
import { checkSearchToolSupport } from '../web/toolCapability';
import { compatibleModelConfig } from './connectionConfig';

export type ConnectionTestInput =
  | { source: 'saved'; ref: ModelRef }
  | { source: 'draft'; providerId: string; endpoint: string; modelId: string; apiKey: string };

export type EmbeddingConnectionTestInput = {
  kind?: 'azure_openai' | 'openai_compatible';
  source: 'draft';
  providerId: string;
  endpoint: string;
  modelId: string;
  apiKey: string;
};

export async function testEmbeddingConnection(ctx: CoreCtx, input: EmbeddingConnectionTestInput, deps: ProviderDeps): Promise<ConnectionTestResult & { dimension?: number }> {
  const started = Date.now();
  const id = input.providerId;
  const endpoint = input.endpoint.trim();
  const deployment = input.modelId.trim();
  const getSecret: ProviderDeps['getSecret'] = async () => input.apiKey.trim() || null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (input.kind !== 'openai_compatible' && url.pathname !== '/') || !deployment || !input.apiKey.trim()) throw new Error('Invalid embedding settings');
  } catch {
    return { ok: false, latencyMs: 0, error: { code: 'bad_request', message: 'Invalid embedding settings', retryable: false } };
  }
  try {
    const transport = { ...deps, getSecret };
    const provider = input.kind === 'openai_compatible'
      ? new OpenAICompatibleEmbeddingProvider(id, deployment, 1, endpoint, transport)
      : new AzureEmbeddingProvider({ id, endpoint, deployment, dim: 1 }, transport);
    const vectors = await provider.embed(['ping'], 'passage');
    const vector = vectors[0];
    if (!vector || vector.length <= 0 || !vector.every((value) => Number.isFinite(value))) throw new Error('Invalid embedding response');
    return { ok: true, latencyMs: Date.now() - started, model: deployment, dimension: vector.length };
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - started, model: deployment, error: normalizeThrown(error) };
  }
}

/** A saved connection is addressed only by ID. Drafts never borrow stored credentials. */
export async function testModelConnection(ctx: CoreCtx, input: ConnectionTestInput, deps: ProviderDeps): Promise<ConnectionTestResult> {
  let id: string;
  let kind: string;
  let endpoint: string;
  let modelId: string;
  let config: Partial<Pick<AzureConfig, 'apiMode' | 'apiVersion' | 'authHeader'>> = {};
  const models = new Map<string, ModelCapabilities>();
  let getSecret: ProviderDeps['getSecret'];
  if (input.source === 'saved') {
    const [saved] = await ctx.db.select<{ kind: string; baseUrl: string; configJson: string; capabilitiesJson: string }>(
      `SELECT p.kind, p.base_url AS baseUrl, p.config_json AS configJson, m.capabilities_json AS capabilitiesJson
       FROM providers p JOIN provider_models m ON m.provider_id=p.id
       WHERE p.id=$1 AND m.model_id=$2 AND p.enabled=1`, [input.ref.providerId, input.ref.modelId],
    );
    if (!saved) return { ok: false, latencyMs: 0, error: { code: 'not_found', message: 'Configured model not found', retryable: false } };
    id = input.ref.providerId;
    modelId = input.ref.modelId;
    kind = saved.kind;
    endpoint = saved.baseUrl;
    config = JSON.parse(saved.configJson) as typeof config;
    models.set(modelId, JSON.parse(saved.capabilitiesJson) as ModelCapabilities);
    getSecret = () => deps.getSecret(id);
  } else {
    let draft;
    try {
      if (!input.providerId.trim()) throw new Error('missing ID');
      draft = compatibleModelConfig(input.endpoint, input.modelId);
    } catch {
      return { ok: false, latencyMs: 0, error: { code: 'bad_request', message: 'Invalid connection settings', retryable: false } };
    }
    id = input.providerId;
    modelId = draft.models[0]!.modelId;
    kind = 'openai_compatible';
    endpoint = draft.baseUrl;
    getSecret = async () => input.apiKey.trim() || null;
  }
  const transport: ProviderDeps = { ...deps, getSecret };
  try {
    const provider = kind === 'azure_openai' ? new AzureOpenAIProvider({ ...config, id, endpoint, models }, transport)
      : kind === 'openai_compatible' ? new OpenAICompatibleProvider({ id, baseUrl: endpoint, models }, transport) : null;
    if (!provider) return { ok: false, latencyMs: 0, error: { code: 'bad_request', message: 'Unsupported provider kind', retryable: false } };
    const result = await provider.testConnection(modelId);
    if (result.ok && input.source === 'saved' && await getSetting<boolean>(ctx.db, 'search.enabled')) {
      // Refresh a previously negative capability with the existing connection check.
      // A transient search-capability failure does not invalidate a working chat.
      try { await checkSearchToolSupport(ctx, provider, modelId, undefined, true); } catch { /* retry on a later check */ }
    }
    return result;
  } catch (error) {
    return { ok: false, latencyMs: 0, error: normalizeThrown(error) };
  }
}
