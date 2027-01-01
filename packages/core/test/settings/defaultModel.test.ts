import { expect, test } from 'bun:test';
import { compatibleModelConfig, providerNameFromUrl } from '../../src/settings/connectionConfig';
import { setDefaultChatModel } from '../../src/settings/defaultModel';
import { readModelRoles, saveAzureProvider, saveCompatibleProvider } from '../../src/settings/saveProvider';
import { createChat, createProject, updateChat } from '../../src/chats/chatService';
import { createRegistry } from '../../src/llm/registry';
import { testCtx, testDb } from '../helpers';

test('provider labels come from the hostname and both Azure v1 and Nebius use compatible configuration', () => {
  expect(compatibleModelConfig(' https://resource.openai.azure.com/ ', ' deployment ')).toMatchObject({ displayName: 'Azure', baseUrl: 'https://resource.openai.azure.com/openai/v1', models: [{ modelId: 'deployment' }] });
  expect(compatibleModelConfig('https://resource.services.ai.azure.com/openai/v1/', 'm').baseUrl).toBe('https://resource.services.ai.azure.com/openai/v1');
  expect(compatibleModelConfig('https://api.tokenfactory.eu-north1.nebius.com/v1/', 'm')).toMatchObject({ displayName: 'Nebius', baseUrl: 'https://api.tokenfactory.eu-north1.nebius.com/v1' });
  expect(providerNameFromUrl('http://127.0.0.1:1234/v1')).toBe('127.0.0.1:1234');
  expect(providerNameFromUrl('https://nebius.com.example.org/v1')).toBe('nebius.com.example.org');
  expect(compatibleModelConfig('https://custom.example.org/inference/v1', 'm').baseUrl).toBe('https://custom.example.org/inference/v1');
  for (const url of ['ftp://example.org/v1', 'https://user:test-only@example.org/v1', 'https://example.org/v1?api-key=test-only', 'https://example.org/v1#fragment']) expect(() => compatibleModelConfig(url, 'm')).toThrow();
});

test('only the first saved chat model becomes default; explicit changes preserve chat overrides', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-only-key' });
  const firstId = await saveCompatibleProvider(ctx, { ...compatibleModelConfig('https://api.tokenfactory.nebius.com/v1', 'same-model'), id: 'first', hasSecret: true });
  const first = { providerId: firstId, modelId: 'same-model' };
  const secondId = await saveCompatibleProvider(ctx, { ...compatibleModelConfig('https://api.tokenfactory.nebius.com/v1', 'same-model'), id: 'second', hasSecret: true });
  const second = { providerId: secondId, modelId: 'same-model' };
  await saveAzureProvider(ctx, { id: 'azure', displayName: 'Azure', endpoint: 'https://resource.openai.azure.com', apiMode: 'v1', authHeader: 'api-key', hasSecret: true, deployments: [{ modelId: 'other', label: 'Other', purpose: 'chat' }] });
  expect((await readModelRoles(ctx)).chat).toEqual(first);
  const project = await createProject(ctx, { title: 'Project' });
  const chat = await createChat(ctx, { projectId: project.id });
  await updateChat(ctx.db, chat.id, { modelOverride: JSON.stringify({ ref: first }), now: ctx.now().toISOString() });
  await setDefaultChatModel(ctx, second);
  expect((await readModelRoles(ctx)).chat).toEqual(second);
  expect((await ctx.providers.resolve('chat')).provider.id).toBe('second');
  expect((await ctx.providers.resolve('chat', { chatId: chat.id, projectId: project.id })).provider.id).toBe('first');
});

test('Azure and Nebius chat models use the Responses API; other compatible providers do not', async () => {
  const ctx = testCtx(await testDb());
  const nebiusId = await saveCompatibleProvider(ctx, { ...compatibleModelConfig('https://api.tokenfactory.nebius.com/v1', 'nebius-chat'), id: 'nebius', hasSecret: true });
  const azureId = await saveCompatibleProvider(ctx, { ...compatibleModelConfig('https://my-res.services.ai.azure.com/openai/v1', 'gpt-deploy'), id: 'azure', hasSecret: true });
  const ollamaId = await saveCompatibleProvider(ctx, { id: 'ollama', displayName: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', hasSecret: false, models: [{ modelId: 'llama', label: 'Llama', purpose: 'chat' }] });
  const caps = async (providerId: string, modelId: string) => {
    const [row] = await ctx.db.select<{ capabilities_json: string }>('SELECT capabilities_json FROM provider_models WHERE provider_id=$1 AND model_id=$2', [providerId, modelId]);
    return JSON.parse(row!.capabilities_json) as { responses?: boolean };
  };
  expect(await caps(nebiusId, 'nebius-chat')).toMatchObject({ responses: true });
  expect(await caps(azureId, 'gpt-deploy')).toMatchObject({ responses: true });
  expect(await caps(ollamaId, 'llama')).not.toHaveProperty('responses');
});

test('saved compatible models use the fallback token limits and the Nebius DeepSeek preset', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => null });
  const model = 'deepseek-ai/DeepSeek-V4.1-Flash-1214';
  const nebius = await saveCompatibleProvider(ctx, {
    ...compatibleModelConfig('https://api.tokenfactory.eu-south1.nebius.com/v1/chat/completions', model), hasSecret: false,
  });
  const other = await saveCompatibleProvider(ctx, {
    ...compatibleModelConfig('http://localhost:1234/v1', model), hasSecret: false,
  });
  expect(ctx.providers.get(nebius).capabilities(model)).toMatchObject({ contextWindow: 1_048_576, maxOutputTokens: 393_216 });
  expect(ctx.providers.get(other).capabilities(model)).toMatchObject({ contextWindow: 32_768, maxOutputTokens: 16_384 });
});

test('the shared chat default switches between installed local and remote models without database rows', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-only-key' });
  const remoteId = await saveCompatibleProvider(ctx, { ...compatibleModelConfig('https://api.tokenfactory.nebius.com/v1', 'remote-chat'), id: 'remote', hasSecret: true });
  const remote = { providerId: remoteId, modelId: 'remote-chat' };
  expect((await readModelRoles(ctx)).chat).toEqual(remote);
  const local = { providerId: 'local-provider', modelId: 'qwen3-4b-4bit' };
  const options = { localProviderId: 'local-provider', localModelIds: ['qwen3-4b-4bit', 'qwen3-0-6b-4bit'] };
  await setDefaultChatModel(ctx, local, options);
  expect((await readModelRoles(ctx)).chat).toEqual(local);
  await setDefaultChatModel(ctx, remote);
  expect((await readModelRoles(ctx)).chat).toEqual(remote);
  const providers = await ctx.db.select<{ id: string }>('SELECT id FROM providers');
  expect(providers.map((row) => row.id)).toEqual(['remote']);
});

test('a local model that is not installed cannot become the chat default', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-only-key' });
  await saveCompatibleProvider(ctx, { ...compatibleModelConfig('http://localhost:1234/v1', 'chat'), id: 'chat', hasSecret: false });
  const options = { localProviderId: 'local', localModelIds: ['installed'] };
  await expect(setDefaultChatModel(ctx, { providerId: 'local', modelId: 'missing' }, options)).rejects.toThrow('not available');
  await expect(setDefaultChatModel(ctx, { providerId: 'local', modelId: 'installed' }, { localProviderId: 'local' })).rejects.toThrow('not available');
  // Without the local option the ref stays on the database path and is rejected.
  await expect(setDefaultChatModel(ctx, { providerId: 'local', modelId: 'installed' })).rejects.toThrow('not available');
  expect((await readModelRoles(ctx)).chat).toEqual({ providerId: 'chat', modelId: 'chat' });
});

test('missing, disabled and embedding-only models cannot replace the chat default', async () => {
  const ctx = testCtx(await testDb());
  await saveCompatibleProvider(ctx, { ...compatibleModelConfig('http://localhost:1234/v1', 'chat'), id: 'chat', hasSecret: false });
  await saveCompatibleProvider(ctx, { id: 'embedding', displayName: 'Embedding', baseUrl: 'http://localhost:1234/v1', hasSecret: false, models: [{ modelId: 'embedding', label: 'Embedding', purpose: 'embedding' }] });
  await saveCompatibleProvider(ctx, { ...compatibleModelConfig('http://localhost:1234/v1', 'disabled'), id: 'disabled', hasSecret: false });
  await ctx.db.execute('UPDATE providers SET enabled=0 WHERE id=$1', ['disabled']);
  for (const ref of [{ providerId: 'missing', modelId: 'missing' }, { providerId: 'embedding', modelId: 'embedding' }, { providerId: 'disabled', modelId: 'disabled' }]) await expect(setDefaultChatModel(ctx, ref)).rejects.toThrow('not available');
  expect((await readModelRoles(ctx)).chat).toEqual({ providerId: 'chat', modelId: 'chat' });
});
