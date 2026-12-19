import { expect, test } from 'bun:test';
import { createRegistry } from '../../src/llm/registry';
import { createChat, sendMessage } from '../../src/chats/chatService';
import { openThread } from '../../src/chats/threads';
import { readSnapshot } from '../../src/context/snapshot';
import { setSetting } from '../../src/db/repos/settingsRepo';
import { MockProvider, MOCK_CAPS } from '../../src/llm/mock';
import { testCtx, testDb } from '../helpers';

test('without an API output limit, history that exceeded the old default reserve reaches the provider', async () => {
  const ctx = testCtx(await testDb());
  const now = ctx.now().toISOString();
  await ctx.db.execute(`INSERT INTO providers (id,kind,display_name,base_url,enabled,has_secret,created_at,updated_at)
    VALUES ('mock','mock','Mock','http://mock',1,0,$1,$1)`, [now]);
  await ctx.db.execute(`INSERT INTO provider_models (provider_id,model_id,label,purpose,capabilities_json)
    VALUES ('mock','mock-chat','Mock','chat',$1)`, [JSON.stringify(MOCK_CAPS)]);
  await setSetting(ctx.db, 'models.chat', { providerId: 'mock', modelId: 'mock-chat' });
  ctx.providers = await createRegistry(ctx.db, { fetch, getSecret: async () => null });
  const chat = await createChat(ctx, {});
  const eventTypes: string[] = [];
  // ~7.3k estimated input tokens: below the window, above the old default reserve.
  for await (const event of sendMessage(ctx, { chatId: chat.id, text: 'history '.repeat(3200) })) eventTypes.push(event.type);
  expect(eventTypes).not.toContain('error');
  expect(eventTypes).toContain('done');
});

test('optional registry ceiling applies to main and side answers, while default requests remain unlimited', async () => {
  const ctx = testCtx(await testDb());
  const now = ctx.now().toISOString();
  await ctx.db.execute(`INSERT INTO providers (id,kind,display_name,base_url,enabled,has_secret,created_at,updated_at)
    VALUES ('mock','mock','Mock','http://mock',1,0,$1,$1)`, [now]);
  await ctx.db.execute(`INSERT INTO provider_models (provider_id,model_id,label,purpose,capabilities_json)
    VALUES ('mock','mock-chat','Mock','chat',$1)`, [JSON.stringify(MOCK_CAPS)]);
  await setSetting(ctx.db, 'models.chat', { providerId: 'mock', modelId: 'mock-chat' });
  const deps = { fetch, getSecret: async () => null };
  for (const maxOutputTokens of [undefined, 80, undefined]) {
    ctx.providers = await createRegistry(ctx.db, deps, { maxOutputTokens });
    expect((await ctx.providers.resolve('fast')).params.maxOutputTokens).toBe(600);
    const provider = ctx.providers.get('mock') as MockProvider;
    const chat = await createChat(ctx, {});
    let replyId = '';
    for await (const event of sendMessage(ctx, { chatId: chat.id, text: 'Explain a group' })) {
      if (event.type === 'done') replyId = event.messageId;
    }
    expect(provider.calls.filter((request) => request.metadata?.task === 'tutor').at(-1)?.maxOutputTokens).toBe(maxOutputTokens);
    expect((await readSnapshot(ctx.db, replyId))?.reserveOutput).toBe(maxOutputTokens ?? 0);
    const side = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: replyId } });
    for await (const _event of sendMessage(ctx, { chatId: chat.id, threadId: side.id, text: 'Explain inverses' })) { /* Drain the reply. */ }
    expect(provider.calls.filter((request) => request.metadata?.task === 'tutor').at(-1)?.maxOutputTokens).toBe(maxOutputTokens);
  }
  ctx.providers = await createRegistry(ctx.db, deps, { maxOutputTokens: 80 });
  await setSetting(ctx.db, 'models.params.chat', { maxOutputTokens: 40 });
  expect((await ctx.providers.resolve('chat')).params.maxOutputTokens).toBe(40);
  await expect(createRegistry(ctx.db, deps, { maxOutputTokens: 0 })).rejects.toThrow(RangeError);
});
