import { expect, test } from 'bun:test';
import { createRegistry } from '../../src/llm/registry';
import { compatibleModelConfig } from '../../src/settings/connectionConfig';
import { saveCompatibleProvider } from '../../src/settings/saveProvider';
import { checkSearchToolSupport } from '../../src/web/toolCapability';
import { testCtx, testDb } from '../helpers';

for (const supported of [true, false]) test(`legacy capability is detected once and saved (${supported})`, async () => {
  const ctx = testCtx(await testDb());
  await saveCompatibleProvider(ctx, { ...compatibleModelConfig('https://example.com/v1', 'model'), id: 'p', hasSecret: true });
  let calls = 0;
  const deps = { getSecret: async () => 'test-key', fetch: (async (_url: string, init: RequestInit) => {
    calls++;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.tool_choice).toEqual({ type: 'function', function: { name: 'web_search' } });
    const event = supported
      ? { choices: [{ delta: { tool_calls: [{ index: 0, id: 'probe', function: { name: 'web_search', arguments: '{"query":"public docs"}' } }] }, finish_reason: 'tool_calls' }] }
      : { choices: [{ delta: { content: 'no tools' }, finish_reason: 'stop' }] };
    return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch };
  ctx.providers = await createRegistry(ctx.db, deps);
  expect(await checkSearchToolSupport(ctx, ctx.providers.get('p'), 'model')).toBe(supported);
  expect(await checkSearchToolSupport(ctx, ctx.providers.get('p'), 'model')).toBe(supported);
  expect(calls).toBe(1);
  expect(ctx.providers.get('p').capabilities('model')).toMatchObject({ tools: supported, toolsVerified: true });
});

test('temporary capability errors are not persisted as unsupported', async () => {
  const ctx = testCtx(await testDb());
  await saveCompatibleProvider(ctx, { ...compatibleModelConfig('https://example.com/v1', 'model'), id: 'p', hasSecret: true });
  ctx.providers = await createRegistry(ctx.db, { getSecret: async () => 'test', fetch: (async () => Response.json({ error: { message: 'Unauthorized' } }, { status: 401 })) as unknown as typeof fetch });
  await expect(checkSearchToolSupport(ctx, ctx.providers.get('p'), 'model')).rejects.toThrow();
  expect(ctx.providers.get('p').capabilities('model').toolsVerified).toBeUndefined();
});

test('a probe stopped by its output budget does not permanently disable tools', async () => {
  const ctx = testCtx(await testDb());
  await saveCompatibleProvider(ctx, { ...compatibleModelConfig('https://example.com/v1', 'model'), id: 'p', hasSecret: true });
  ctx.providers = await createRegistry(ctx.db, { getSecret: async () => 'test', fetch: (async () => new Response('data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n')) as unknown as typeof fetch });
  await expect(checkSearchToolSupport(ctx, ctx.providers.get('p'), 'model')).rejects.toThrow();
  expect(ctx.providers.get('p').capabilities('model').toolsVerified).toBeUndefined();
});
