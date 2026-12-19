import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import { replaceModels, upsertProvider, listProviders, type ProviderRecord } from '../db/repos/providersRepo';
import { deleteSetting, getSetting, setSetting } from '../db/repos/settingsRepo';
import { ulid } from '../domain/ulid';
import type { ModelCapabilities } from '../llm/types';
import type { ModelRef, ModelRole } from '../llm/registry';
import { azureProviderSchema, compatibleProviderSchema, type AzureProviderInput, type CompatibleProviderInput } from './providerConfig';
import { providerNameFromUrl } from './connectionConfig';

const CHAT_CAPS: ModelCapabilities = {
  streaming: true,
  contextWindow: 128_000,
  maxOutputTokens: 16_384,
  tools: false,
  jsonMode: true,
  vision: false,
  reasoning: false,
};

export async function saveAzureProvider(
  ctx: CoreCtx,
  input: AzureProviderInput & { id?: string; hasSecret: boolean },
): Promise<string> {
  const parsed = azureProviderSchema.parse(input);
  const id = input.id ?? ulid();
  await upsertProvider(ctx.db, {
    id,
    kind: 'azure_openai',
    displayName: parsed.displayName,
    baseUrl: parsed.endpoint.replace(/\/+$/, ''),
    configJson: JSON.stringify({
      apiMode: parsed.apiMode,
      ...(parsed.apiVersion ? { apiVersion: parsed.apiVersion } : {}),
      authHeader: parsed.authHeader,
    }),
    hasSecret: input.hasSecret,
    now: iso(ctx),
  });
  await replaceModels(
    ctx.db,
    id,
    parsed.deployments.map((d) => {
      // Interactive roles (chat/thread) use the Responses API; fast stays on Chat Completions.
      const interactive = d.purpose === 'chat' || d.purpose === 'any';
      return {
        modelId: d.modelId,
        label: d.label,
        purpose: d.purpose,
        capabilitiesJson: JSON.stringify(
          d.purpose === 'embedding'
            ? { ...CHAT_CAPS, dim: 1536, contextWindow: 8192, maxOutputTokens: 0 }
            : { ...CHAT_CAPS, vision: d.vision ?? false, ...(interactive ? { responses: true } : {}) },
        ),
      };
    }),
  );
  const firstChat = parsed.deployments.find((model) => model.purpose !== 'embedding');
  if (firstChat) await ctx.db.execute(
    `INSERT INTO settings (key, value_json) VALUES ('models.chat',$1) ON CONFLICT(key) DO NOTHING`,
    [JSON.stringify({ providerId: id, modelId: firstChat.modelId })],
  );
  await ctx.providers.reload();
  return id;
}

export interface EmbeddingModelInput {
  kind?: 'azure_openai' | 'openai_compatible';
  onlyIfUnset?: boolean;
  id?: string;
  endpoint: string;
  deployment: string;
  dimension: number;
  hasSecret: boolean;
}

/** Save an embedding deployment while preserving chat and fast deployments. */
export async function saveEmbeddingModel(ctx: CoreCtx, input: EmbeddingModelInput): Promise<ModelRef> {
  if (!Number.isSafeInteger(input.dimension) || input.dimension <= 0) throw new Error('Invalid embedding dimension');
  const endpoint = input.endpoint.trim().replace(/\/+$/, '');
  if (!endpoint.startsWith('https://') || !input.deployment.trim()) throw new Error('Invalid embedding settings');
  const existing = input.id
    ? await ctx.db.select<{ configJson: string; displayName: string }>('SELECT config_json AS configJson, display_name AS displayName FROM providers WHERE id=$1', [input.id])
    : [];
  const id = input.id ?? ulid();
  const kind = input.kind ?? 'azure_openai';
  const configJson = existing[0]?.configJson ?? (kind === 'azure_openai' ? JSON.stringify({ apiMode: 'v1', authHeader: 'api-key' }) : '{}');
  const displayName = existing[0]?.displayName ?? (kind === 'azure_openai' ? 'Azure OpenAI' : providerNameFromUrl(endpoint));
  await ctx.db.transaction(async (db) => {
    if (input.onlyIfUnset && await getSetting(db, 'models.embedding')) throw new Error('An embedding model is already configured');
    await upsertProvider(db, { id, kind, displayName, baseUrl: endpoint, configJson, hasSecret: input.hasSecret, now: iso(ctx) });
    await db.execute("DELETE FROM provider_models WHERE provider_id=$1 AND purpose='embedding'", [id]);
    await db.execute(
      `INSERT INTO provider_models (provider_id, model_id, label, purpose, capabilities_json)
       VALUES ($1,$2,$2,'embedding',$3)`,
      [id, input.deployment.trim(), JSON.stringify({ ...CHAT_CAPS, dim: input.dimension, contextWindow: 8192, maxOutputTokens: 0 })],
    );
    await setSetting(db, 'models.embedding', { providerId: id, modelId: input.deployment.trim() });
  });
  return { providerId: id, modelId: input.deployment.trim() };
}

export async function saveCompatibleProvider(
  ctx: CoreCtx,
  input: CompatibleProviderInput & { id?: string; hasSecret: boolean; vision?: boolean },
): Promise<string> {
  const parsed = compatibleProviderSchema.parse(input);
  const id = input.id ?? ulid();
  await upsertProvider(ctx.db, {
    id,
    kind: 'openai_compatible',
    displayName: parsed.displayName,
    baseUrl: parsed.baseUrl.replace(/\/+$/, ''),
    hasSecret: input.hasSecret,
    now: iso(ctx),
  });
  // Azure and Nebius both expose the OpenAI Responses API; other compatible
  // servers (Ollama, LM Studio, vLLM, …) only speak Chat Completions.
  const name = providerNameFromUrl(parsed.baseUrl);
  const supportsResponses = name === 'Nebius' || name === 'Azure';
  await replaceModels(
    ctx.db,
    id,
    parsed.models.map((d) => {
      const interactive = d.purpose === 'chat' || d.purpose === 'any';
      return {
        modelId: d.modelId,
        label: d.label,
        purpose: d.purpose,
        capabilitiesJson: JSON.stringify({
          ...CHAT_CAPS,
          contextWindow: 8192,
          maxOutputTokens: 2048,
          jsonMode: false,
          vision: d.vision ?? (parsed.models.length === 1 && !!input.vision),
          ...(supportsResponses && interactive ? { responses: true } : {}),
        }),
      };
    }),
  );
  const firstChat = parsed.models.find((model) => model.purpose !== 'embedding');
  if (firstChat) await ctx.db.execute(
    `INSERT INTO settings (key, value_json) VALUES ('models.chat',$1) ON CONFLICT(key) DO NOTHING`,
    [JSON.stringify({ providerId: id, modelId: firstChat.modelId })],
  );
  await ctx.providers.reload();
  return id;
}

export async function listConfiguredProviders(ctx: CoreCtx): Promise<ProviderRecord[]> {
  return listProviders(ctx.db);
}

export async function setModelRole(ctx: CoreCtx, role: ModelRole, ref: ModelRef | null): Promise<void> {
  if (!ref) {
    await deleteSetting(ctx.db, `models.${role}`);
    return;
  }
  await setSetting(ctx.db, `models.${role}`, ref);
}

export async function readModelRoles(ctx: CoreCtx): Promise<Partial<Record<ModelRole, ModelRef>>> {
  const roles: ModelRole[] = ['chat', 'thread', 'fast', 'embedding'];
  const out: Partial<Record<ModelRole, ModelRef>> = {};
  for (const role of roles) {
    const value = await getSetting<ModelRef>(ctx.db, `models.${role}`);
    if (value) out[role] = value;
  }
  return out;
}
