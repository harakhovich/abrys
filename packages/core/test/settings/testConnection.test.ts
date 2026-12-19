import { expect, test } from 'bun:test';
import { testEmbeddingConnection, testModelConnection } from '../../src/settings/testConnection';
import { saveAzureProvider, saveCompatibleProvider } from '../../src/settings/saveProvider';
import type { ProviderDeps } from '../../src/llm/types';
import { testCtx, testDb } from '../helpers';

function transport(keys = new Map<string, string>()) {
  const reads: string[] = [];
  const requests: Array<{ url: string; auth: string | null; apiKey: string | null; model: string }> = [];
  const deps: ProviderDeps = {
    getSecret: async (id) => { reads.push(id); return keys.get(id) ?? null; },
    fetch: (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const headers = new Headers(init?.headers);
      const u = String(url);
      requests.push({ url: u, auth: headers.get('authorization'), apiKey: headers.get('api-key'), model: (JSON.parse(String(init?.body)) as { model: string }).model });
      if (u.includes('/responses')) {
        return new Response('data: {"type":"response.output_text.delta","delta":"ok"}\n\ndata: {"type":"response.completed","response":{"status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":1}}}\n\n');
      }
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
    }) as typeof fetch,
  };
  return { deps, reads, requests };
}

const sameEndpoint = 'https://example.invalid/v1';
const sameModel = { modelId: 'same-model', label: 'Same name', purpose: 'chat' as const };

test('identical endpoints, model IDs and labels use the key of the explicitly selected provider ID', async () => {
  const ctx = testCtx(await testDb());
  for (const id of ['account-a', 'account-b']) {
    await saveCompatibleProvider(ctx, { id, displayName: 'Same connection name', baseUrl: sameEndpoint, models: [sameModel], hasSecret: true });
  }
  const { deps, reads, requests } = transport(new Map([['account-a', 'test-key-a'], ['account-b', 'test-key-b']]));
  for (const providerId of ['account-b', 'account-a']) {
    expect((await testModelConnection(ctx, { source: 'saved', ref: { providerId, modelId: sameModel.modelId } }, deps)).ok).toBe(true);
  }
  expect(reads).toEqual(['account-b', 'account-a']);
  expect(requests.map((request) => request.auth)).toEqual(['Bearer test-key-b', 'Bearer test-key-a']);
  expect(requests.map((request) => request.url)).toEqual([`${sameEndpoint}/chat/completions`, `${sameEndpoint}/chat/completions`]);
});

test('a draft at an existing endpoint uses only its typed key and never consults stored accounts', async () => {
  const ctx = testCtx(await testDb());
  await saveCompatibleProvider(ctx, { id: 'saved', displayName: 'Existing', baseUrl: sameEndpoint, models: [sameModel], hasSecret: true });
  const { deps, reads, requests } = transport(new Map([['saved', 'stored-test-key']]));
  for (const apiKey of ['', 'draft-test-key']) {
    expect((await testModelConnection(ctx, { source: 'draft', providerId: 'draft-id', endpoint: sameEndpoint, modelId: sameModel.modelId, apiKey }, deps)).ok).toBe(true);
  }
  expect(reads).toEqual([]);
  expect(requests.map((request) => request.auth)).toEqual([null, 'Bearer draft-test-key']);
});

test('missing provider or model IDs fail before reading credentials or sending HTTP', async () => {
  const ctx = testCtx(await testDb());
  await saveCompatibleProvider(ctx, { id: 'saved', displayName: 'Existing', baseUrl: sameEndpoint, models: [sameModel], hasSecret: true });
  const { deps, reads, requests } = transport();
  for (const ref of [{ providerId: 'missing', modelId: sameModel.modelId }, { providerId: 'saved', modelId: 'missing' }]) {
    expect(await testModelConnection(ctx, { source: 'saved', ref }, deps)).toMatchObject({ ok: false, error: { code: 'not_found' } });
  }
  expect(reads).toEqual([]);
  expect(requests).toEqual([]);
});

test('saved Azure checks preserve the selected connection protocol configuration', async () => {
  const ctx = testCtx(await testDb());
  await saveAzureProvider(ctx, { id: 'azure', displayName: 'Azure', endpoint: 'https://example.openai.azure.com', apiMode: 'legacy', apiVersion: '2024-10-21', authHeader: 'bearer', deployments: [sameModel], hasSecret: true });
  const { deps, reads, requests } = transport(new Map([['azure', 'azure-test-key']]));
  expect((await testModelConnection(ctx, { source: 'saved', ref: { providerId: 'azure', modelId: sameModel.modelId } }, deps)).ok).toBe(true);
  expect(reads).toEqual(['azure']);
  expect(requests[0]).toMatchObject({ auth: 'Bearer azure-test-key', apiKey: null });
  expect(requests[0]?.url).toContain('/openai/deployments/same-model/responses?api-version=2024-10-21');
});

test('an Azure draft without a typed key never falls back to a saved key at that URL', async () => {
  const ctx = testCtx(await testDb());
  await saveAzureProvider(ctx, { id: 'azure', displayName: 'Azure', endpoint: 'https://example.openai.azure.com', apiMode: 'v1', authHeader: 'api-key', deployments: [sameModel], hasSecret: true });
  const { deps, reads, requests } = transport(new Map([['azure', 'stored-test-key']]));
  deps.fetch = Object.assign(async () => Response.json({ error: { message: 'Unauthorized' } }, { status: 401 }), { preconnect: () => {} });
  expect(await testModelConnection(ctx, { source: 'draft', providerId: 'draft', endpoint: 'https://example.openai.azure.com', modelId: sameModel.modelId, apiKey: '' }, deps)).toMatchObject({ ok: false, error: { code: 'auth' } });
  expect(reads).toEqual([]);
  expect(requests).toEqual([]);
});

test('Azure embedding draft probes the embeddings endpoint and reports its dimension', async () => {
  const ctx = testCtx(await testDb());
  let seen = '';
  const deps: ProviderDeps = {
    getSecret: async () => 'probe-key',
    fetch: (async (url, init) => { seen = `${String(url)} ${String(init?.body)}`; return Response.json({ data: [{ index: 0, embedding: [1, 2, 3, 4] }] }); }) as typeof fetch,
  };
  const result = await testEmbeddingConnection(ctx, { source: 'draft', providerId: 'draft', endpoint: 'https://example.openai.azure.com', modelId: 'emb', apiKey: 'probe-key' }, deps);
  expect(result).toMatchObject({ ok: true, dimension: 4 });
  expect(seen).toContain('/openai/v1/embeddings');
  expect(seen).toContain('"model":"emb"');
});

test('Azure embedding rejects endpoint query and missing key without a request', async () => {
  const ctx = testCtx(await testDb()); let calls = 0;
  const deps: ProviderDeps = { getSecret: async () => null, fetch: (async () => { calls++; return Response.json({}); }) as unknown as typeof fetch };
  const result = await testEmbeddingConnection(ctx, { source: 'draft', providerId: 'draft', endpoint: 'https://example.openai.azure.com?x=1', modelId: 'emb', apiKey: '' }, deps);
  expect(result.ok).toBe(false); expect(result.error?.code).toBe('bad_request'); expect(calls).toBe(0);
});
