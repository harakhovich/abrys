import { expect, test } from 'bun:test';
import { createRegistry } from '../../src/llm/registry';
import { projectOverrides, withProjectChatModel } from '../../src/llm/modelOverrides';
import { MockProvider } from '../../src/llm/mock';
import { testDb } from '../helpers';

const CAPS = JSON.stringify({
  streaming: true,
  contextWindow: 4000,
  maxOutputTokens: 200,
  tools: false,
  jsonMode: false,
  vision: false,
  reasoning: false,
});

test('project model changes preserve legacy selections, chat parameters and other roles', () => {
  const ref = { providerId: 'old', modelId: 'chat' };
  const params = { temperature: 0.1 };
  const fast = { ref: { providerId: 'other', modelId: 'fast' } };
  const legacy = JSON.stringify({ ref, params, fast });
  expect(projectOverrides(legacy)).toEqual({ chat: { ref, params }, fast });
  const next = { providerId: 'new', modelId: 'chat' };
  const changed = withProjectChatModel(legacy, next);
  expect(projectOverrides(changed)).toEqual({ chat: { ref: next, params }, fast });
  expect(projectOverrides(withProjectChatModel(changed, null))).toEqual({ chat: { params }, fast });
});

test('resolve follows chat override, then project, then global settings', async () => {
  const db = await testDb();
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute(
    `INSERT INTO providers (id, kind, display_name, base_url, enabled, has_secret, created_at, updated_at) VALUES
     ('global','mock','Global','http://mock',1,0,'${now}','${now}'),
     ('project-p','mock','Project','http://mock',1,0,'${now}','${now}'),
     ('chat-p','mock','Chat','http://mock',1,0,'${now}','${now}')`,
  );
  for (const id of ['global', 'project-p', 'chat-p']) {
    await db.execute(
      `INSERT INTO provider_models (provider_id, model_id, label, purpose, capabilities_json) VALUES ($1,'m',$1,'chat',$2)`,
      [id, CAPS],
    );
  }
  await db.execute(`INSERT INTO settings (key, value_json) VALUES ('models.chat', '{"providerId":"global","modelId":"m"}')`);
  await db.execute(
    `INSERT INTO projects (id, title, model_overrides_json, created_at, updated_at) VALUES ('p','P',$1,'${now}','${now}')`,
    [JSON.stringify({ chat: { ref: { providerId: 'project-p', modelId: 'm' }, params: { temperature: 0.1 } } })],
  );
  await db.execute(
    `INSERT INTO chats (id, project_id, model_override, last_activity_at, created_at, updated_at) VALUES ('c','p',$1,'${now}','${now}','${now}')`,
    [JSON.stringify({ ref: { providerId: 'chat-p', modelId: 'm' }, params: { maxOutputTokens: 40 } })],
  );
  const registry = await createRegistry(db, { fetch, getSecret: async () => null });
  const chat = await registry.resolve('chat', { projectId: 'p', chatId: 'c' });
  expect(chat.provider.id).toBe('chat-p');
  expect(chat.params.maxOutputTokens).toBe(40);
  expect(chat.params.temperature).toBe(0.1);

  await db.execute(`UPDATE chats SET model_override = NULL WHERE id = 'c'`);
  await registry.reload();
  const fromProject = await registry.resolve('chat', { projectId: 'p', chatId: 'c' });
  expect(fromProject.provider.id).toBe('project-p');

  await db.execute(`UPDATE projects SET model_overrides_json = NULL WHERE id = 'p'`);
  await registry.reload();
  const fromGlobal = await registry.resolve('chat', { projectId: 'p', chatId: 'c' });
  expect(fromGlobal.provider.id).toBe('global');
});

test('azure without a secret is unavailable and mock records calls', async () => {
  const db = await testDb();
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute(
    `INSERT INTO providers (id, kind, display_name, base_url, enabled, has_secret, created_at, updated_at)
     VALUES ('az','azure_openai','Azure','https://x.openai.azure.com',1,0,'${now}','${now}')`,
  );
  await db.execute(
    `INSERT INTO provider_models (provider_id, model_id, label, purpose, capabilities_json) VALUES ('az','gpt','GPT','chat',$1)`,
    [CAPS],
  );
  await db.execute(`INSERT INTO settings (key, value_json) VALUES ('models.chat', '{"providerId":"az","modelId":"gpt"}')`);
  const registry = await createRegistry(db, { fetch, getSecret: async () => null });
  await expect(registry.resolve('chat')).rejects.toThrow(/no_secret/);

  const mock = new MockProvider({ id: 'mock' });
  const chunks = [];
  for await (const chunk of mock.chat({ model: 'mock-chat', messages: [{ role: 'user', content: 'Hi' }] })) chunks.push(chunk);
  expect(mock.calls).toHaveLength(1);
  const limited = [];
  for await (const chunk of mock.chat({ model: 'mock-chat', messages: [{ role: 'user', content: '[[429]] wait' }] })) {
    limited.push(chunk);
  }
  expect(limited[0]).toMatchObject({ type: 'error', error: { code: 'rate_limit' } });
  const filtered = [];
  for await (const chunk of mock.chat({
    model: 'mock-chat',
    messages: [{ role: 'user', content: '[[content_filter]] no' }],
  })) {
    filtered.push(chunk);
  }
  expect(filtered[0]).toMatchObject({ type: 'error', error: { code: 'content_filter' } });
  expect(mock.calls[0]?.messages[0]?.content).toBe('Hi');
  expect(chunks.some((c) => c.type === 'delta')).toBe(true);
});

test('installed inventory is authoritative and local chats keep background requests local', async () => {
  const db = await testDb();
  const local = new MockProvider({ id: 'local' });
  const list = local.listModels.bind(local);
  let installed = false;
  local.listModels = async () => installed ? list() : [];
  const registry = await createRegistry(db, { fetch, getSecret: async () => null }, { localProvider: local });
  await expect(registry.resolve('chat')).rejects.toThrow('not_configured');
  installed = true;
  expect((await registry.resolve('chat')).provider).toBe(local);

  const now = '2026-01-01T00:00:00.000Z';
  await db.execute(
    `INSERT INTO providers (id, kind, display_name, base_url, enabled, has_secret, created_at, updated_at)
     VALUES ('remote','mock','Remote','http://mock',1,0,$1,$1)`, [now],
  );
  await db.execute(`INSERT INTO provider_models (provider_id, model_id, label, purpose, capabilities_json)
    VALUES ('remote','chat','Remote','chat',$1)`, [CAPS]);
  await db.execute(`INSERT INTO settings (key, value_json) VALUES ('models.fast', '{"providerId":"remote","modelId":"chat"}')`);
  await registry.reload();
  expect((await registry.resolve('chat')).provider.id).toBe('remote');
  expect((await registry.resolve('fast')).provider.id).toBe('remote');

  await db.execute(
    `INSERT INTO chats (id, model_override, last_activity_at, created_at, updated_at) VALUES ('local-chat',$1,$2,$2,$2)`,
    [JSON.stringify({ ref: { providerId: local.id, modelId: 'mock-chat' } }), now],
  );
  for (const role of ['chat', 'thread', 'fast'] as const) {
    expect((await registry.resolve(role, { chatId: 'local-chat' })).provider).toBe(local);
  }
  installed = false;
  await expect(registry.resolve('fast', { chatId: 'local-chat' })).rejects.toThrow('disabled');
});
