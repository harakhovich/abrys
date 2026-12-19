import { expect, test } from 'bun:test';
import {
  activeMessages,
  compatibleModelConfig,
  createChat,
  createRegistry,
  saveCompatibleProvider,
  sendMessage,
  testModelConnection,
} from '../../src';
import { testCtx, testDb } from '../helpers';

test('one URL field covers Azure, Nebius, CoreWeave, and generic compatible hosts', () => {
  expect(compatibleModelConfig('https://resource.openai.azure.com', 'gpt-chat')).toMatchObject({
    displayName: 'Azure',
    baseUrl: 'https://resource.openai.azure.com/openai/v1',
  });
  expect(compatibleModelConfig('https://resource.services.ai.azure.com/openai/v1', 'gpt-chat')).toMatchObject({
    displayName: 'Azure',
    baseUrl: 'https://resource.services.ai.azure.com/openai/v1',
  });
  expect(compatibleModelConfig('https://api.tokenfactory.nebius.com/v1', 'gpt-oss-120b')).toMatchObject({
    displayName: 'Nebius',
    baseUrl: 'https://api.tokenfactory.nebius.com/v1',
  });
  expect(compatibleModelConfig('https://api.coreweave.com/v1', 'qwen3-coder')).toMatchObject({
    displayName: 'api.coreweave.com',
    baseUrl: 'https://api.coreweave.com/v1',
  });
  expect(compatibleModelConfig('http://127.0.0.1:11434/v1', 'llama')).toMatchObject({
    displayName: '127.0.0.1:11434',
    baseUrl: 'http://127.0.0.1:11434/v1',
  });
});

test('a compatible URL can be saved, connection-checked, then used to send a chat message', async () => {
  const requests: Array<{ authorization: string | null; body: Record<string, unknown> }> = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      if (new URL(req.url).pathname !== '/v1/chat/completions') return new Response('Not found', { status: 404 });
      requests.push({
        authorization: req.headers.get('authorization'),
        body: (await req.json()) as Record<string, unknown>,
      });
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"pong"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  try {
    const baseUrl = `http://127.0.0.1:${server.port}/v1`;
    const deps = {
      fetch,
      getSecret: async (id: string) => (id === 'coreweave' ? 'test-only-key' : null),
    };
    const config = compatibleModelConfig(baseUrl, 'qwen3-coder');
    const ctx = testCtx(await testDb());
    await saveCompatibleProvider(ctx, { id: 'coreweave', ...config, hasSecret: true, vision: true });
    ctx.providers = await createRegistry(ctx.db, deps);

    const connection = await testModelConnection(ctx, {
      source: 'saved',
      ref: { providerId: 'coreweave', modelId: 'qwen3-coder' },
    }, deps);
    expect(connection.ok).toBe(true);

    const chat = await createChat(ctx, { title: 'Saved connection' });
    const events = [];
    for await (const event of sendMessage(ctx, { chatId: chat.id, text: 'ping' })) events.push(event);
    expect(events.some((event) => event.type === 'error')).toBe(false);
    expect(events.some((event) => event.type === 'done')).toBe(true);
    const messages = await activeMessages(ctx, chat.mainThreadId!);
    expect(messages.filter((message) => message.role === 'assistant').at(-1)?.content).toBe('pong');

    expect(requests).toHaveLength(2);
    expect(requests[0]?.authorization).toBe('Bearer test-only-key');
    expect(requests[0]?.body).toMatchObject({ model: 'qwen3-coder', stream: true });
    expect(requests[1]?.authorization).toBe('Bearer test-only-key');
    expect(requests[1]?.body).toMatchObject({ model: 'qwen3-coder', stream: true });
  } finally {
    server.stop(true);
  }
});
