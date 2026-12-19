import { expect, test } from 'bun:test';
import { AzureEmbeddingProvider } from '../../src/llm/azureOpenAI';
import { OpenAICompatibleProvider } from '../../src/llm/openaiCompatible';
import type { ChatChunk, ModelCapabilities } from '../../src/llm/types';
import { startResponsesFake } from '../fakes/responsesServer';

const caps = new Map<string, ModelCapabilities>([
  ['local-chat', { streaming: true, contextWindow: 8000, maxOutputTokens: 200, tools: false, jsonMode: false, vision: false, reasoning: false }],
]);

test('OpenAI-compatible chat uses a bearer token and Azure embeddings hit /embeddings', async () => {
  const seen: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      seen.push(`${req.headers.get('authorization') ?? req.headers.get('api-key') ?? ''} ${new URL(req.url).pathname}`);
      if (new URL(req.url).pathname.endsWith('/embeddings')) {
        const body = (await req.json()) as { input: string[] };
        return Response.json({ data: body.input.map((_, index) => ({ index, embedding: [1, 0, 0] })) });
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  try {
    const base = `http://127.0.0.1:${server.port}/v1`;
    const provider = new OpenAICompatibleProvider(
      { id: 'compat', baseUrl: base, models: caps },
      { fetch, getSecret: async () => 'compat-key' },
    );
    const chunks: ChatChunk[] = [];
    for await (const chunk of provider.chat({ model: 'local-chat', messages: [{ role: 'user', content: 'ping' }] })) chunks.push(chunk);
    expect(chunks.some((chunk) => chunk.type === 'delta' && chunk.text === 'ok')).toBe(true);
    expect(seen.some((line) => line.includes('Bearer compat-key') && line.includes('/v1/chat/completions'))).toBe(true);

    const embeddings = new AzureEmbeddingProvider(
      { id: 'az', endpoint: `http://127.0.0.1:${server.port}`, deployment: 'embed', dim: 3 },
      { fetch, getSecret: async () => 'azure-key' },
    );
    const vectors = await embeddings.embed(['hello'], 'passage');
    expect(vectors[0]?.[0]).toBeCloseTo(1);
    expect(seen.some((line) => line.includes('azure-key') && line.includes('/openai/v1/embeddings'))).toBe(true);
  } finally {
    server.stop();
  }
});

test('a reasoning model that rejects temperature is retried with reasoning semantics', async () => {
  const requests: Array<Record<string, unknown>> = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as Record<string, unknown>;
      requests.push(body);
      if (body.temperature !== undefined) {
        return Response.json(
          { error: { code: 'unsupported_value', message: "Unsupported value: 'temperature' does not support 0.4 with this model. Only the default (1) value is supported." } },
          { status: 400 },
        );
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  try {
    const models = new Map<string, ModelCapabilities>([
      ['r', { streaming: true, contextWindow: 8000, maxOutputTokens: 200, tools: false, jsonMode: false, vision: false, reasoning: false }],
    ]);
    const provider = new OpenAICompatibleProvider(
      { id: 'c', baseUrl: `http://127.0.0.1:${server.port}/v1`, models },
      { fetch, getSecret: async () => 'k', sleep: async () => {} },
    );
    const chunks: ChatChunk[] = [];
    for await (const c of provider.chat({ model: 'r', messages: [{ role: 'user', content: 'ping' }], temperature: 0.4, maxOutputTokens: 32 })) chunks.push(c);
    expect(chunks.some((c) => c.type === 'delta' && c.text === 'ok')).toBe(true);
    expect(chunks.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
    // First request carried temperature (rejected); the retry dropped it and used max_completion_tokens.
    expect(requests[0]?.temperature).toBe(0.4);
    expect(requests[1]?.temperature).toBeUndefined();
    expect(requests[1]?.max_completion_tokens).toBe(32);
  } finally {
    server.stop(true);
  }
});

test('a compatible model with the responses capability hits /v1/responses and parses its stream', async () => {
  const fake = startResponsesFake();
  try {
    const models = new Map<string, ModelCapabilities>([
      ['nebius-chat', { streaming: true, contextWindow: 8000, maxOutputTokens: 200, tools: false, jsonMode: false, vision: false, reasoning: false, responses: true }],
    ]);
    const provider = new OpenAICompatibleProvider({ id: 'nebius', baseUrl: `${fake.url}/v1`, models }, { fetch, getSecret: async () => 'nebius-key' });
    const chunks: ChatChunk[] = [];
    for await (const c of provider.chat({ model: 'nebius-chat', messages: [{ role: 'user', content: 'ping' }], temperature: 0.4, maxOutputTokens: 32 })) chunks.push(c);
    expect(chunks.some((c) => c.type === 'delta' && c.text === 'Hello')).toBe(true);
    expect(chunks.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
    expect(fake.requests[0]?.url).toBe(`${fake.url}/v1/responses`);
    expect(fake.requests[0]?.headers.authorization).toBe('Bearer nebius-key');
    const body = fake.requests[0]?.body as Record<string, unknown>;
    expect(body.model).toBe('nebius-chat');
    expect(body.input).toEqual([{ type: 'message', role: 'user', content: 'ping' }]);
  } finally {
    fake.stop();
  }
});
