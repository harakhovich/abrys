import { expect, test } from 'bun:test';
import { deleteConfiguredModel, deleteLocalModel } from '../../src/settings/deleteModel';
import { readModelRoles, saveCompatibleProvider, setModelRole } from '../../src/settings/saveProvider';
import { setDefaultChatModel } from '../../src/settings/defaultModel';
import { compatibleModelConfig } from '../../src/settings/connectionConfig';
import { listConfiguredModels, listProviders } from '../../src/db/repos/providersRepo';
import { createChat, createProject, getChat, getProject, updateChat, updateProject } from '../../src/chats/chatService';
import { createRegistry } from '../../src/llm/registry';
import { testCtx, testDb } from '../helpers';
import { listPendingSecretDeletions, retrySecretDeletions } from '../../src/settings/secretCleanup';

async function setup() {
  const ctx = testCtx(await testDb());
  const providerId = await saveCompatibleProvider(ctx, {
    displayName: 'Test connection', baseUrl: 'http://127.0.0.1:1234/v1', hasSecret: true,
    models: ['first', 'second'].map((modelId) => ({ modelId, label: modelId, purpose: 'chat' as const })),
  });
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  return { ctx, first: { providerId, modelId: 'first' }, second: { providerId, modelId: 'second' } };
}

test('deleting one model clears only its references, preserves history and parameters, and keeps shared credentials', async () => {
  const { ctx, first, second } = await setup();
  const project = await createProject(ctx, { title: 'Keep project' });
  await updateProject(ctx.db, project.id, { modelOverridesJson: JSON.stringify({ chat: { ref: first, params: { temperature: 0.2 } }, fast: { ref: second } }), now: ctx.now().toISOString() });
  const chat = await createChat(ctx, { projectId: project.id, title: 'Keep chat' });
  await updateChat(ctx.db, chat.id, { modelOverride: JSON.stringify({ ref: first, params: { maxOutputTokens: 128 } }), now: ctx.now().toISOString() });
  await setModelRole(ctx, 'chat', first);
  await setModelRole(ctx, 'fast', second);
  let deletes = 0;
  await deleteConfiguredModel(ctx, first, async () => { deletes++; });
  expect(deletes).toBe(0);
  expect((await listConfiguredModels(ctx.db)).map((model) => model.modelId)).toEqual(['second']);
  expect(await readModelRoles(ctx)).toEqual({ chat: second, fast: second });
  const keptChat = (await getChat(ctx.db, chat.id))!;
  expect(keptChat.title).toBe('Keep chat');
  expect(JSON.parse(keptChat.modelOverride!)).toEqual({ params: { maxOutputTokens: 128 } });
  expect(JSON.parse((await getProject(ctx.db, project.id))!.modelOverridesJson!)).toEqual({ chat: { params: { temperature: 0.2 } }, fast: { ref: second } });
  expect((await ctx.providers.resolve('chat', { chatId: chat.id, projectId: project.id })).model).toBe('second');
  expect(await listProviders(ctx.db)).toHaveLength(1);
});

test('deleting the last model removes its key and connection and leaves no stale roles', async () => {
  const { ctx, first, second } = await setup();
  const deleted: string[] = [];
  const remove = async (id: string) => { deleted.push(id); };
  await deleteConfiguredModel(ctx, first, remove);
  await setModelRole(ctx, 'chat', second);
  await deleteConfiguredModel(ctx, second, remove);
  expect(deleted).toEqual([second.providerId]);
  expect(await listProviders(ctx.db)).toEqual([]);
  expect(await listConfiguredModels(ctx.db)).toEqual([]);
  expect(await readModelRoles(ctx)).toEqual({});
  await expect(ctx.providers.resolve('chat')).rejects.toThrow('not_configured');
});

test('Keychain denial after commit leaves a durable cleanup job and a successful model deletion', async () => {
  const { ctx, first, second } = await setup();
  await deleteConfiguredModel(ctx, first, async () => {});
  await setModelRole(ctx, 'chat', second);
  await deleteConfiguredModel(ctx, second, async () => { throw new Error('access denied'); });
  expect(await listConfiguredModels(ctx.db)).toEqual([]);
  expect(await readModelRoles(ctx)).toEqual({});
  expect(await listPendingSecretDeletions(ctx)).toEqual([second.providerId]);
  // A fresh service context reads the persisted job, without an in-memory retry list.
  const reopened = testCtx(ctx.db);
  const removed: string[] = [];
  await retrySecretDeletions(reopened, async (id) => { removed.push(id); });
  expect(removed).toEqual([second.providerId]);
  expect(await listPendingSecretDeletions(reopened)).toEqual([]);
});

test('SQL failure rolls back the model and cleanup job without touching its key', async () => {
  const { ctx, first, second } = await setup();
  await deleteConfiguredModel(ctx, first, async () => {});
  await setModelRole(ctx, 'chat', second);
  await ctx.db.execute("CREATE TRIGGER fail_model_delete BEFORE DELETE ON provider_models BEGIN SELECT RAISE(ABORT, 'SQL failed'); END");
  let deleted = false;
  await expect(deleteConfiguredModel(ctx, second, async () => { deleted = true; })).rejects.toThrow('SQL failed');
  expect(deleted).toBe(false);
  expect((await listConfiguredModels(ctx.db)).map((model) => model.modelId)).toEqual(['second']);
  expect((await readModelRoles(ctx)).chat).toEqual(second);
  expect(await listPendingSecretDeletions(ctx)).toEqual([]);
});

test('failure at the commit boundary never deletes the key', async () => {
  const { ctx, first, second } = await setup();
  await deleteConfiguredModel(ctx, first, async () => {});
  await setModelRole(ctx, 'chat', second);
  const database = ctx.db;
  ctx.db = {
    ...database,
    transaction: (fn) => database.transaction(async (tx) => { await fn(tx); throw new Error('COMMIT failed'); }),
  };
  let deleted = false;
  await expect(deleteConfiguredModel(ctx, second, async () => { deleted = true; })).rejects.toThrow('COMMIT failed');
  expect(deleted).toBe(false);
  expect((await listConfiguredModels(ctx.db)).map((model) => model.modelId)).toEqual(['second']);
  expect((await readModelRoles(ctx)).chat).toEqual(second);
  expect(await listPendingSecretDeletions(ctx)).toEqual([]);
});

test('a failed cleanup acknowledgement can safely repeat deletion of an absent key', async () => {
  const { ctx, first, second } = await setup();
  await deleteConfiguredModel(ctx, first, async () => {});
  const database = ctx.db;
  let transactions = 0;
  ctx.db = { ...database, transaction: (fn) => {
    if (++transactions === 2) return Promise.reject(new Error('cleanup acknowledgement failed'));
    return database.transaction(fn);
  } };
  let deletions = 0;
  await deleteConfiguredModel(ctx, second, async () => { deletions++; });
  expect(await listConfiguredModels(ctx.db)).toEqual([]);
  expect(deletions).toBe(1);
  expect(await listPendingSecretDeletions(ctx)).toEqual([second.providerId]);
  await retrySecretDeletions(ctx, async () => { deletions++; });
  expect(deletions).toBe(2);
  expect(await listPendingSecretDeletions(ctx)).toEqual([]);
});

test('pending cleanup never deletes credentials belonging to a restored connection', async () => {
  const { ctx, first, second } = await setup();
  await deleteConfiguredModel(ctx, first, async () => {});
  await deleteConfiguredModel(ctx, second, async () => { throw new Error('access denied'); });
  await saveCompatibleProvider(ctx, { id: second.providerId, displayName: 'Restored', baseUrl: 'http://127.0.0.1:1234/v1', hasSecret: true, models: [{ modelId: 'restored', label: 'Restored', purpose: 'chat' }] });
  let deleted = false;
  await retrySecretDeletions(ctx, async () => { deleted = true; });
  expect(deleted).toBe(false);
  expect(await listPendingSecretDeletions(ctx)).toEqual([]);
  expect((await listConfiguredModels(ctx.db)).map((model) => model.modelId)).toEqual(['restored']);
});

test('deleting a remote default with no remote remaining falls back to an installed local model', async () => {
  const ctx = testCtx(await testDb());
  const remoteId = await saveCompatibleProvider(ctx, { ...compatibleModelConfig('http://127.0.0.1:1234/v1', 'remote-chat'), id: 'remote', hasSecret: false });
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  expect((await readModelRoles(ctx)).chat).toEqual({ providerId: remoteId, modelId: 'remote-chat' });
  await deleteConfiguredModel(ctx, { providerId: remoteId, modelId: 'remote-chat' }, async () => {}, { localProviderId: 'local-provider', modelIds: ['qwen'] });
  expect((await readModelRoles(ctx)).chat).toEqual({ providerId: 'local-provider', modelId: 'qwen' });
});

test('deleting the local default falls back to a remaining remote model and writes no provider row', async () => {
  const ctx = testCtx(await testDb());
  const remoteId = await saveCompatibleProvider(ctx, { ...compatibleModelConfig('http://127.0.0.1:1234/v1', 'remote-chat'), id: 'remote', hasSecret: false });
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  const local = { providerId: 'local-provider', modelId: 'qwen' };
  await setDefaultChatModel(ctx, local, { localProviderId: 'local-provider', localModelIds: ['qwen', 'other'] });
  expect((await readModelRoles(ctx)).chat).toEqual(local);
  const removed: string[] = [];
  await deleteLocalModel(ctx, 'qwen', {
    localProviderId: 'local-provider',
    modelIds: ['other'],
    removeFiles: async (id) => { removed.push(id); return { removed: true }; },
  });
  expect(removed).toEqual(['qwen']);
  expect((await readModelRoles(ctx)).chat).toEqual({ providerId: remoteId, modelId: 'remote-chat' });
  const providers = await ctx.db.select<{ id: string }>('SELECT id FROM providers');
  expect(providers.map((provider) => provider.id)).toEqual(['remote']);
});

test('deleting the local default with no remote remaining falls back to the first installed local model', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  const local = { providerId: 'local-provider', modelId: 'qwen' };
  await setDefaultChatModel(ctx, local, { localProviderId: 'local-provider', localModelIds: ['qwen', 'other'] });
  await deleteLocalModel(ctx, 'qwen', { localProviderId: 'local-provider', modelIds: ['other'], removeFiles: async () => ({ removed: true }) });
  expect((await readModelRoles(ctx)).chat).toEqual({ providerId: 'local-provider', modelId: 'other' });
});

test('deleting a non-default local model preserves the current default', async () => {
  const ctx = testCtx(await testDb());
  await saveCompatibleProvider(ctx, { ...compatibleModelConfig('http://127.0.0.1:1234/v1', 'remote-chat'), id: 'remote', hasSecret: false });
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  const other = { providerId: 'local-provider', modelId: 'other' };
  await setDefaultChatModel(ctx, other, { localProviderId: 'local-provider', localModelIds: ['qwen', 'other'] });
  await deleteLocalModel(ctx, 'qwen', { localProviderId: 'local-provider', modelIds: ['other'], removeFiles: async () => ({ removed: true }) });
  expect((await readModelRoles(ctx)).chat).toEqual(other);
});

test('deleting a local model preserves chats and clears its references while keeping parameters', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  const local = { providerId: 'local-provider', modelId: 'qwen' };
  const project = await createProject(ctx, { title: 'Keep project' });
  await updateProject(ctx.db, project.id, { modelOverridesJson: JSON.stringify({ chat: { ref: local, params: { temperature: 0.2 } } }), now: ctx.now().toISOString() });
  const chat = await createChat(ctx, { projectId: project.id, title: 'Keep chat' });
  await updateChat(ctx.db, chat.id, { modelOverride: JSON.stringify({ ref: local, params: { maxOutputTokens: 128 } }), now: ctx.now().toISOString() });
  await setDefaultChatModel(ctx, local, { localProviderId: 'local-provider', localModelIds: ['qwen'] });
  await deleteLocalModel(ctx, 'qwen', { localProviderId: 'local-provider', modelIds: [], removeFiles: async () => ({ removed: true }) });
  const keptChat = (await getChat(ctx.db, chat.id))!;
  expect(keptChat.title).toBe('Keep chat');
  expect(JSON.parse(keptChat.modelOverride!)).toEqual({ params: { maxOutputTokens: 128 } });
  expect(JSON.parse((await getProject(ctx.db, project.id))!.modelOverridesJson!)).toEqual({ chat: { params: { temperature: 0.2 } } });
  expect(await readModelRoles(ctx)).toEqual({});
});

test('a busy native removal leaves every reference intact', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  const local = { providerId: 'local-provider', modelId: 'qwen' };
  await setDefaultChatModel(ctx, local, { localProviderId: 'local-provider', localModelIds: ['qwen'] });
  await expect(deleteLocalModel(ctx, 'qwen', {
    localProviderId: 'local-provider',
    modelIds: [],
    removeFiles: async () => { throw { code: 'busy' }; },
  })).rejects.toMatchObject({ code: 'busy' });
  expect((await readModelRoles(ctx)).chat).toEqual(local);
});

test('an already-absent model completes the reconciliation without a native error', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  const local = { providerId: 'local-provider', modelId: 'qwen' };
  await setDefaultChatModel(ctx, local, { localProviderId: 'local-provider', localModelIds: ['qwen'] });
  await deleteLocalModel(ctx, 'qwen', { localProviderId: 'local-provider', modelIds: [], removeFiles: async () => ({ removed: false }) });
  expect(await readModelRoles(ctx)).toEqual({});
});

test('a database failure after file removal is retryable and idempotent', async () => {
  const ctx = testCtx(await testDb());
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => 'test-key' });
  const local = { providerId: 'local-provider', modelId: 'qwen' };
  await setDefaultChatModel(ctx, local, { localProviderId: 'local-provider', localModelIds: ['qwen'] });
  const database = ctx.db;
  let failTransaction = true;
  let removals = 0;
  ctx.db = { ...database, transaction: (fn) => failTransaction ? Promise.reject(new Error('COMMIT failed')) : database.transaction(fn) };
  const options = {
    localProviderId: 'local-provider',
    modelIds: [] as string[],
    removeFiles: async () => { removals++; return { removed: removals > 1 }; },
  };
  await expect(deleteLocalModel(ctx, 'qwen', options)).rejects.toThrow('COMMIT failed');
  expect((await readModelRoles(ctx)).chat).toEqual(local);
  failTransaction = false;
  await deleteLocalModel(ctx, 'qwen', options);
  expect(removals).toBe(2);
  expect(await readModelRoles(ctx)).toEqual({});
});
