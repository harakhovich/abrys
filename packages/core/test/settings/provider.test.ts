import { expect, test } from 'bun:test';
import { providerErrorCopy, validateAzureProvider, validateCompatibleProvider } from '../../src/settings/providerConfig';
import { saveEmbeddingModel, saveAzureProvider, saveCompatibleProvider, setModelRole } from '../../src/settings/saveProvider';
import { createRegistry } from '../../src/llm/registry';
import { activeMessages, createChat, sendMessage } from '../../src/chats/chatService';
import { ingestMaterial, resumeIndexQueue } from '../../src/materials/ingest';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { startAzureFake } from '../fakes/azureServer';
import { testCtx, testDb } from '../helpers';

test('azure and compatible provider configs are validated', () => {
  expect(validateAzureProvider({ displayName: 'Azure', endpoint: 'http://nope', deployments: [] }).success).toBe(false);
  const ok = validateAzureProvider({
    displayName: 'Azure',
    endpoint: 'https://demo.openai.azure.com',
    deployments: [{ modelId: 'gpt-chat', label: 'Chat', purpose: 'chat' }],
  });
  expect(ok.success).toBe(true);
  expect(validateCompatibleProvider({ displayName: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', models: [{ modelId: 'llama', label: 'Llama', purpose: 'chat' }] }).success).toBe(true);
  expect(providerErrorCopy('auth')).toContain('Ключ');
  expect(providerErrorCopy('not_found')).toContain('Deployment');
  expect(providerErrorCopy('rate_limit').length).toBeGreaterThan(0);
  expect(providerErrorCopy('network')).toContain('сети');
});

test.each(['azure_openai', 'openai_compatible'] as const)('%s sends immediately after saving and updating a provider', async (kind) => {
  const fake = startAzureFake();
  try {
    const ctx = testCtx(await testDb());
    const secrets = new Map<string, string>();
    ctx.providers = await createRegistry(ctx.db, {
      fetch: ((input, init) => fetch(String(input).replace('https://test.openai.azure.com', fake.url), init)) as typeof fetch,
      getSecret: async (id) => secrets.get(id) ?? null,
    });
    await expect(ctx.providers.resolve('chat')).rejects.toThrow('not_configured');
    const chat = await createChat(ctx, { title: 'Provider regression' });
    let id: string | undefined;
    for (const modelId of ['first-model', 'updated-model']) {
      const models = [{ modelId, label: modelId, purpose: 'chat' as const }];
      const common = { ...(id ? { id } : {}), displayName: 'Test provider', hasSecret: true };
      id = kind === 'azure_openai'
        ? await saveAzureProvider(ctx, { ...common, endpoint: 'https://test.openai.azure.com', deployments: models, apiMode: 'v1', authHeader: 'api-key' })
        : await saveCompatibleProvider(ctx, { ...common, baseUrl: `${fake.url}/v1`, models });
      secrets.set(id, 'test-only-key');
      await setModelRole(ctx, 'chat', { providerId: id, modelId });
      const events = [];
      for await (const event of sendMessage(ctx, { chatId: chat.id, text: 'Can you answer?' })) events.push(event);
      expect(events.some((event) => event.type === 'done')).toBe(true);
      expect(events.some((event) => event.type === 'error')).toBe(false);
      expect(fake.requests.at(-1)?.body).toMatchObject({ model: modelId, stream: true });
    }
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[0]?.headers[kind === 'azure_openai' ? 'api-key' : 'authorization'])
      .toBe(kind === 'azure_openai' ? 'test-only-key' : 'Bearer test-only-key');
    const messages = await activeMessages(ctx, chat.mainThreadId!);
    expect(messages.filter((message) => message.role === 'assistant').map((message) => message.content))
      .toEqual(['Hello world', 'Hello world']);
  } finally {
    fake.stop();
  }
});

test('embedding activation preserves chat models and resumes a waiting material with the persisted dimension', async () => {
  const db = await testDb();
  const secrets = new Map([['azure', 'bench-local-key']]);
  const deps = {
    getSecret: async (id: string) => secrets.get(id) ?? null,
    fetch: (async (input: Parameters<typeof fetch>[0]) => String(input).includes('/embeddings')
      ? Response.json({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] })
      : new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })) as typeof fetch,
  };
  const providers = await createRegistry(db, deps);
  const ctx = { db, providers, files: testCtx(db).files, now: () => new Date('2026-04-01T12:00:00.000Z') };
  await saveAzureProvider(ctx, {
    id: 'azure', displayName: 'Bench Azure', endpoint: 'https://bench.openai.azure.com', apiMode: 'v1', authHeader: 'api-key', hasSecret: true,
    deployments: [{ modelId: 'chat-model', label: 'Chat', purpose: 'chat' }],
  });
  const material = await ingestMaterial(ctx, { projectId: null, source: { kind: 'file', name: 'waiting.txt', bytes: new TextEncoder().encode('A waiting material') } });
  expect(material.status).toBe('embedding');
  expect((await db.select<{ spaceId: string }>('SELECT space_id AS spaceId FROM embed_queue WHERE material_id=$1', [material.id]))[0]?.spaceId).toBe('waiting');

  await saveEmbeddingModel(ctx, { id: 'azure', endpoint: 'https://bench.openai.azure.com', deployment: 'embedding-model', dimension: 4, hasSecret: true });
  const savedModels = await db.select<{ modelId: string; purpose: string }>('SELECT model_id AS modelId, purpose FROM provider_models WHERE provider_id=$1 ORDER BY model_id', ['azure']);
  expect(savedModels).toEqual([{ modelId: 'chat-model', purpose: 'chat' }, { modelId: 'embedding-model', purpose: 'embedding' }]);
  await providers.reload();
  await resumeIndexQueue(ctx);
  expect((await db.select<{ status: string; embedded: number }>('SELECT status, embedded FROM materials WHERE id=$1', [material.id]))[0]).toMatchObject({ status: 'ready', embedded: 1 });
  expect((await db.select<{ dim: number }>('SELECT dim FROM embedding_spaces WHERE provider_id=$1 AND model_id=$2', ['azure', 'embedding-model']))[0]?.dim).toBe(4);
});

test('embedding save rolls back its role when the transaction fails', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  await setModelRole(ctx, 'embedding', { providerId: 'old', modelId: 'old-embedding' });
  const original = db.transaction.bind(db);
  const failingDb: SqlDriver = {
    ...db,
    async transaction<R>(fn: (tx: SqlDriver) => Promise<R>): Promise<R> {
      return original((tx) => fn({
        ...tx,
        execute(sql, params) {
          if (sql.includes("purpose, capabilities_json")) throw new Error('injected embedding insert failure');
          return tx.execute(sql, params);
        },
      }));
    },
  };
  await expect(saveEmbeddingModel({ ...ctx, db: failingDb }, { id: 'new', endpoint: 'https://bench.openai.azure.com', deployment: 'new-embedding', dimension: 4, hasSecret: true })).rejects.toThrow('injected embedding insert failure');
  expect(await db.select<{ value: string }>('SELECT value_json AS value FROM settings WHERE key=$1', ['models.embedding'])).toEqual([{ value: JSON.stringify({ providerId: 'old', modelId: 'old-embedding' }) }]);
});

test('OpenAI-compatible embeddings use Bearer for the probe and the saved model', async () => {
  const db = await testDb();
  const endpoint = 'https://api.tokenfactory.eu-north1.nebius.com/v1';
  const deployment = 'Qwen/Qwen3-Embedding-8B';
  const requests: Array<{ url: string; auth: string | null; body: unknown }> = [];
  const deps = {
    getSecret: async () => 'fixture-key',
    fetch: (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      requests.push({
        url: String(input),
        auth: new Headers(init?.headers).get('Authorization'),
        body: JSON.parse(String(init?.body)) as unknown,
      });
      return Response.json({ data: [{ index: 0, embedding: [1, 0, 0] }] });
    }) as typeof fetch,
  };
  const ctx = { ...testCtx(db), providers: await createRegistry(db, deps) };
  const { testEmbeddingConnection } = await import('../../src/settings/testConnection');
  const probe = await testEmbeddingConnection(ctx, { source: 'draft', kind: 'openai_compatible', providerId: 'embedding', endpoint, modelId: deployment, apiKey: 'fixture-key' }, deps);
  expect(probe).toMatchObject({ ok: true, dimension: 3 });
  await saveEmbeddingModel(ctx, { id: 'embedding', kind: 'openai_compatible', endpoint, deployment, dimension: probe.dimension!, hasSecret: true });
  await ctx.providers.reload();
  const embedder = await ctx.providers.embedding();
  expect(embedder?.dim).toBe(3);
  expect(await embedder?.embed(['a passage'], 'passage')).toEqual([new Float32Array([1, 0, 0])]);
  expect(requests).toEqual(['ping', 'a passage'].map((input) => ({
    url: `${endpoint}/embeddings`, auth: 'Bearer fixture-key', body: { model: deployment, input: [input] },
  })));
  await expect(saveEmbeddingModel(ctx, {
    id: 'second-embedding', kind: 'openai_compatible', endpoint, deployment,
    dimension: 3, hasSecret: true, onlyIfUnset: true,
  })).rejects.toThrow('An embedding model is already configured');
  expect((await ctx.providers.embedding())?.id).toBe('embedding');
  const { listSelectableModels } = await import('../../src/db/repos/providersRepo');
  expect(await listSelectableModels(db)).toEqual([]);
});
