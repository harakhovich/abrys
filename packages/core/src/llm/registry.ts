import type { SqlDriver } from '../db/sqlDriver';
import { AzureEmbeddingProvider, AzureOpenAIProvider, type AzureConfig } from './azureOpenAI';
import { HashEmbedding } from './hashEmbedding';
import { projectOverrides } from './modelOverrides';
import { MockProvider, type MockOptions } from './mock';
import { OpenAICompatibleEmbeddingProvider, OpenAICompatibleProvider } from './openaiCompatible';
import type { EmbeddingProvider, LLMProvider, ModelCapabilities, ProviderDeps } from './types';

export type ModelRole = 'chat' | 'thread' | 'fast' | 'embedding';
export interface ModelRef {
  providerId: string;
  modelId: string;
}
export interface ModelParams {
  temperature?: number;
  maxOutputTokens?: number;
  contextBudget?: number | 'auto';
}
export interface Resolved {
  provider: LLMProvider;
  model: string;
  params: ModelParams;
  caps: ModelCapabilities;
  role: ModelRole;
}

export class ModelUnavailableError extends Error {
  constructor(
    readonly role: ModelRole,
    readonly reason: 'not_configured' | 'disabled' | 'no_secret',
  ) {
    super(`Model for role ${role} unavailable: ${reason}`);
    this.name = 'ModelUnavailableError';
  }
}

interface ProviderRow {
  id: string;
  kind: string;
  base_url: string;
  config_json: string;
  enabled: number;
  has_secret: number;
  display_name: string;
}
interface ModelRow {
  provider_id: string;
  model_id: string;
  label: string;
  purpose: string;
  capabilities_json: string;
}

export interface ProviderSummary {
  id: string;
  kind: string;
  displayName: string;
  enabled: boolean;
  hasSecret: boolean;
}

const DEFAULT_PARAMS: Record<ModelRole, ModelParams> = {
  chat: { temperature: 0.4, contextBudget: 'auto' },
  thread: { temperature: 0.4, contextBudget: 'auto' },
  fast: { temperature: 0.2, maxOutputTokens: 600, contextBudget: 'auto' },
  embedding: {},
};

function createProvider(row: ProviderRow, models: ModelRow[], deps: ProviderDeps): LLMProvider {
  const caps = new Map(models.map((m) => [m.model_id, JSON.parse(m.capabilities_json) as ModelCapabilities]));
  switch (row.kind) {
    case 'azure_openai':
      return new AzureOpenAIProvider(
        {
          id: row.id,
          endpoint: row.base_url,
          ...(JSON.parse(row.config_json) as Omit<AzureConfig, 'id' | 'endpoint' | 'models'>),
          models: caps,
        },
        deps,
      );
    case 'openai_compatible':
      return new OpenAICompatibleProvider({ id: row.id, baseUrl: row.base_url, models: caps }, deps);
    case 'mock':
      return new MockProvider({ id: row.id });
    default:
      throw new Error(`Unknown provider kind: ${row.kind}`);
  }
}

export interface ProviderRegistry {
  get(providerId: string): LLMProvider;
  resolve(role: Exclude<ModelRole, 'embedding'>, scope?: { projectId?: string; chatId?: string }): Promise<Resolved>;
  embedding(): Promise<EmbeddingProvider | null>;
  reload(): Promise<void>;
  list(): Promise<ProviderSummary[]>;
}

export interface RegistryOptions {
  /** Optional application ceiling for tutor answers; undefined sends no default limit. */
  maxOutputTokens?: number;
  /** App-owned text inference. Its inventory is authoritative and lives outside the database. */
  localProvider?: LLMProvider;
}

export async function createRegistry(db: SqlDriver, deps: ProviderDeps, options: RegistryOptions = {}): Promise<ProviderRegistry> {
  if (options.maxOutputTokens !== undefined && (!Number.isSafeInteger(options.maxOutputTokens) || options.maxOutputTokens <= 0)) {
    throw new RangeError('Expected a positive output token limit.');
  }
  let providers = new Map<string, LLMProvider>();
  let rows: ProviderRow[] = [];
  let models: ModelRow[] = [];

  async function reload() {
    rows = await db.select<ProviderRow>(
      'SELECT id, kind, base_url, config_json, enabled, has_secret, display_name FROM providers WHERE enabled = 1 ORDER BY sort',
    );
    models = await db.select<ModelRow>('SELECT provider_id, model_id, label, purpose, capabilities_json FROM provider_models');
    providers = new Map(rows.map((r) => [r.id, createProvider(r, models.filter((m) => m.provider_id === r.id), deps)]));
  }

  async function setting<T>(key: string): Promise<T | null> {
    const found = await db.select<{ value_json: string }>('SELECT value_json FROM settings WHERE key = $1', [key]);
    const row = found[0];
    return row ? (JSON.parse(row.value_json) as T) : null;
  }

  async function pick(role: ModelRole, scope: { projectId?: string; chatId?: string }) {
    const layers: Array<{ ref?: ModelRef; params?: ModelParams } | null> = [];
    if (scope.chatId && role !== 'fast' && role !== 'embedding') {
      const found = await db.select<{ model_override: string | null }>('SELECT model_override FROM chats WHERE id = $1', [
        scope.chatId,
      ]);
      const raw = found[0]?.model_override;
      layers.push(raw ? (JSON.parse(raw) as { ref?: ModelRef; params?: ModelParams }) : null);
    }
    if (scope.projectId) {
      const found = await db.select<{ model_overrides_json: string | null }>(
        'SELECT model_overrides_json FROM projects WHERE id = $1',
        [scope.projectId],
      );
      const raw = found[0]?.model_overrides_json;
      layers.push(projectOverrides(raw ?? null)[role] ?? null);
    }
    layers.push({
      ref: (await setting<ModelRef>(`models.${role}`)) ?? undefined,
      params: (await setting<ModelParams>(`models.params.${role}`)) ?? undefined,
    });
    const ref = layers.find((l) => l?.ref)?.ref;
    const params = Object.assign({}, DEFAULT_PARAMS[role], ...layers.slice().reverse().map((l) => l?.params ?? {})) as ModelParams;
    return { ref, params };
  }

  const registry: ProviderRegistry = {
    get(id) {
      if (options.localProvider?.id === id) return options.localProvider;
      const p = providers.get(id);
      if (!p) throw new Error(`Provider not found: ${id}`);
      return p;
    },
    async resolve(role, scope = {}) {
      const local = options.localProvider;
      let picked = await pick(role, scope);
      if (!picked.ref && role === 'thread') picked = await pick('chat', scope);
      if (role === 'fast' && (!picked.ref || local)) {
        let chatScope = scope;
        if (local && scope.chatId && !scope.projectId) {
          const [chat] = await db.select<{ project_id: string | null }>('SELECT project_id FROM chats WHERE id = $1', [scope.chatId]);
          if (chat?.project_id) chatScope = { ...scope, projectId: chat.project_id };
        }
        const chat = await pick('chat', chatScope);
        // Keep conversation-derived background requests on the selected local model.
        if (!picked.ref || (local && chat.ref?.providerId === local.id)) {
          picked = { ref: chat.ref, params: picked.params };
        }
      }
      let ref = picked.ref;
      const params = picked.params;
      if ((role === 'chat' || role === 'thread') && options.maxOutputTokens !== undefined) {
        params.maxOutputTokens = Math.min(options.maxOutputTokens, params.maxOutputTokens ?? Infinity);
      }
      if (!ref) {
        const first = models.find((m) => m.purpose === 'chat' || m.purpose === 'any');
        if (first) ref = { providerId: first.provider_id, modelId: first.model_id };
        else if (local) {
          const [installed] = await local.listModels();
          if (installed) return { provider: local, model: installed.id, params, caps: installed.capabilities, role };
        }
        if (!ref) throw new ModelUnavailableError(role, 'not_configured');
      }
      if (local?.id === ref.providerId) {
        const model = (await local.listModels()).find((item) => item.id === ref.modelId);
        if (!model) throw new ModelUnavailableError(role, 'disabled');
        return { provider: local, model: model.id, params, caps: model.capabilities, role };
      }
      const row = rows.find((r) => r.id === ref.providerId);
      if (!row) throw new ModelUnavailableError(role, 'disabled');
      if (row.kind === 'azure_openai' && !row.has_secret) throw new ModelUnavailableError(role, 'no_secret');
      const provider = registry.get(ref.providerId);
      return { provider, model: ref.modelId, params, caps: provider.capabilities(ref.modelId), role };
    },
    async embedding() {
      const ref = await setting<ModelRef>('models.embedding');
      if (!ref) return null;
      const row = rows.find((r) => r.id === ref.providerId);
      const m = models.find((x) => x.provider_id === ref.providerId && x.model_id === ref.modelId);
      if (!row || !m) return null;
      const dim = (JSON.parse(m.capabilities_json) as { dim?: number }).dim ?? 1536;
      if (row.kind === 'azure_openai') {
        return new AzureEmbeddingProvider(
          {
            id: row.id,
            endpoint: row.base_url,
            ...(JSON.parse(row.config_json) as Omit<AzureConfig, 'id' | 'endpoint' | 'models'>),
            deployment: ref.modelId,
            dim,
          },
          deps,
        );
      }
      if (row.kind === 'openai_compatible') return new OpenAICompatibleEmbeddingProvider(row.id, ref.modelId, dim, row.base_url, deps);
      if (row.kind === 'mock') return new HashEmbedding(row.id);
      return null;
    },
    reload,
    async list() {
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        displayName: r.display_name,
        enabled: r.enabled === 1,
        hasSecret: r.has_secret === 1,
      }));
    },
  };

  await reload();
  return registry;
}

/** In-memory registry around one MockProvider. Used by the CLI, tests, and the browser mock mode. */
export function mockRegistry(opts: MockOptions & { embedding?: boolean } = {}): ProviderRegistry & { provider: MockProvider } {
  const provider = new MockProvider(opts);
  const embedding = opts.embedding === false ? null : new HashEmbedding(provider.id);
  const registry: ProviderRegistry & { provider: MockProvider } = {
    provider,
    get(id) {
      if (id !== provider.id && id !== 'mock') throw new Error(`Provider not found: ${id}`);
      return provider;
    },
    async resolve(role) {
      const params: ModelParams = { ...DEFAULT_PARAMS[role] };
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
  return registry;
}
