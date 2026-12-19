import { expect, test } from 'bun:test';
import { AzureOpenAIProvider } from '../../src/llm/azureOpenAI';
import { buildResponsesBody } from '../../src/llm/responses';
import type { ChatChunk, ModelCapabilities } from '../../src/llm/types';
import { startResponsesFake, type ResponsesScenario } from '../fakes/responsesServer';
import { startAzureFake } from '../fakes/azureServer';

const caps = new Map<string, ModelCapabilities>([
  ['gpt-resp', { streaming: true, contextWindow: 8000, maxOutputTokens: 1000, tools: true, jsonMode: true, vision: false, reasoning: false, responses: true }],
]);

async function collect(provider: AzureOpenAIProvider, model = 'gpt-resp') {
  const chunks: ChatChunk[] = [];
  for await (const chunk of provider.chat({
    model,
    messages: [{ role: 'user', content: 'ping' }],
    temperature: 0.4,
    maxOutputTokens: 32,
  })) {
    chunks.push(chunk);
  }
  return chunks;
}

test('responses ok-stream: deltas, usage, done; hits /responses with no api-version', async () => {
  const fake = startResponsesFake();
  const deps = { fetch, getSecret: async () => 'secret', sleep: async () => {} };
  try {
    const provider = new AzureOpenAIProvider({ id: 'az', endpoint: fake.url, models: caps }, deps);
    const ok = await collect(provider);
    expect(ok.some((c) => c.type === 'delta' && c.text === 'Hello')).toBe(true);
    expect(ok.some((c) => c.type === 'usage' && c.cachedTokens === 4)).toBe(true);
    expect(ok.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
    expect(fake.requests[0]?.url).toBe(`${fake.url}/openai/v1/responses`);
    expect(fake.requests[0]?.url.includes('api-version')).toBe(false);
    expect(fake.requests[0]?.headers['api-key']).toBe('secret');
    const body = fake.requests[0]?.body as Record<string, unknown>;
    expect(body.model).toBe('gpt-resp');
    expect(body.stream).toBe(true);
    expect(body.temperature).toBe(0.4);
    expect(body.max_output_tokens).toBe(32);
    expect(body.input).toEqual([{ type: 'message', role: 'user', content: 'ping' }]);
  } finally {
    fake.stop();
  }
});

test('responses tool-call: emits a complete call and a tool_calls finish', async () => {
  const fake = startResponsesFake('tool-call');
  try {
    const provider = new AzureOpenAIProvider({ id: 'az', endpoint: fake.url, models: caps }, { fetch, getSecret: async () => 'secret' });
    const chunks = await collect(provider);
    expect(chunks).toContainEqual({ type: 'tool_call', call: { id: 'call_1', name: 'web_search', arguments: '{"query":"docs"}' } });
    expect(chunks.at(-1)).toEqual({ type: 'done', finishReason: 'tool_calls' });
  } finally {
    fake.stop();
  }
});

test('responses error scenarios map to LLMError codes', async () => {
  const fake = startResponsesFake();
  const deps = { fetch, getSecret: async () => 'secret', sleep: async () => {} };
  // A fresh provider per scenario so the Responses-unsupported fallback cache
  // (populated by the 404 case) does not leak into later scenarios.
  const fresh = () => new AzureOpenAIProvider({ id: 'az', endpoint: fake.url, models: caps }, deps);
  try {
    for (const [scenario, code] of [
      ['content-filter', 'content_filter'],
      ['401', 'auth'],
      ['404', 'not_found'],
    ] as Array<[ResponsesScenario, string]>) {
      fake.setScenario(scenario);
      const chunks = await collect(fresh());
      const err = chunks.find((c) => c.type === 'error');
      expect(err && err.type === 'error' ? err.error.code : '').toBe(code);
    }
    fake.setScenario('incomplete');
    const inc = await collect(fresh());
    expect(inc.some((c) => c.type === 'delta' && c.text === 'partial')).toBe(true);
    expect(inc.at(-1)).toEqual({ type: 'done', finishReason: 'length' });
  } finally {
    fake.stop();
  }
});

test('responses abort yields done abort', async () => {
  const fake = startResponsesFake('slow-stream');
  try {
    const provider = new AzureOpenAIProvider({ id: 'az', endpoint: fake.url, models: caps }, { fetch, getSecret: async () => 'secret' });
    const ctrl = new AbortController();
    const aborted: ChatChunk[] = [];
    for await (const chunk of provider.chat({ model: 'gpt-resp', messages: [{ role: 'user', content: 'ping' }], signal: ctrl.signal })) {
      aborted.push(chunk);
      if (chunk.type === 'delta') ctrl.abort();
    }
    expect(aborted.at(-1)).toEqual({ type: 'done', finishReason: 'abort' });
  } finally {
    fake.stop();
  }
});

test('a responses model that rejects temperature is retried with reasoning semantics on the same endpoint', async () => {
  const requests: Array<Record<string, unknown>> = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as Record<string, unknown>;
      requests.push(body);
      if (body.temperature !== undefined) {
        return Response.json(
          { error: { code: 'unsupported_parameter', message: "Unsupported parameter: 'temperature' is not supported with this model." } },
          { status: 400 },
        );
      }
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"ok"}\n\n'));
          controller.enqueue(encoder.encode('data: {"type":"response.completed","response":{"status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":1}}}\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  try {
    const models = new Map<string, ModelCapabilities>([
      ['r', { streaming: true, contextWindow: 8000, maxOutputTokens: 200, tools: false, jsonMode: false, vision: false, reasoning: false, responses: true }],
    ]);
    const provider = new AzureOpenAIProvider(
      { id: 'az', endpoint: `http://127.0.0.1:${server.port}`, models },
      { fetch, getSecret: async () => 'k', sleep: async () => {} },
    );
    const chunks: ChatChunk[] = [];
    for await (const c of provider.chat({ model: 'r', messages: [{ role: 'user', content: 'ping' }], temperature: 0.4, maxOutputTokens: 32 })) chunks.push(c);
    expect(chunks.some((c) => c.type === 'delta' && c.text === 'ok')).toBe(true);
    expect(chunks.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
    // Both requests hit /responses; the retry dropped temperature and used max_output_tokens.
    expect(requests.length).toBe(2);
    expect(requests[0]?.temperature).toBe(0.4);
    expect(requests[1]?.temperature).toBeUndefined();
    expect(requests[1]?.max_output_tokens).toBe(32);
  } finally {
    server.stop(true);
  }
});

test('buildResponsesBody maps system to instructions and tools to top-level function', () => {
  const body = buildResponsesBody(
    {
      model: 'm',
      messages: [
        { role: 'system', content: 'You are a tutor.' },
        { role: 'user', content: 'hi' },
      ],
      temperature: 0.4,
      maxOutputTokens: 100,
      tools: [{ name: 'web_search', description: 'Search', parameters: { type: 'object' } }],
      toolChoice: { name: 'web_search' },
    },
    { streaming: true, contextWindow: 100, maxOutputTokens: 50, tools: true, jsonMode: true, vision: false, reasoning: false },
  );
  expect(body.instructions).toBe('You are a tutor.');
  expect(body.input).toEqual([{ type: 'message', role: 'user', content: 'hi' }]);
  expect(body.max_output_tokens).toBe(50);
  expect(body.tools).toEqual([{ type: 'function', name: 'web_search', description: 'Search', parameters: { type: 'object' } }]);
  expect(body.tool_choice).toEqual({ type: 'function', name: 'web_search' });
});

test('azure falls back to chat/completions when the deployment lacks the Responses API', async () => {
  const fake = startAzureFake('responses-unsupported');
  try {
    const provider = new AzureOpenAIProvider({ id: 'az', endpoint: fake.url, models: caps }, { fetch, getSecret: async () => 'secret', sleep: async () => {} });
    const chunks: ChatChunk[] = [];
    for await (const c of provider.chat({ model: 'gpt-resp', messages: [{ role: 'user', content: 'ping' }], temperature: 0.4, maxOutputTokens: 32 })) chunks.push(c);
    const urls = fake.requests.map((r) => r.url);
    expect(urls[0]).toBe(`${fake.url}/openai/v1/responses`);
    expect(urls[1]).toBe(`${fake.url}/openai/v1/chat/completions`);
    expect(chunks.some((c) => c.type === 'delta' && c.text === 'Hello')).toBe(true);
    expect(chunks.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
    // The unsupported model is remembered: the next request skips /responses.
    const before = fake.requests.length;
    for await (const _ of provider.chat({ model: 'gpt-resp', messages: [{ role: 'user', content: 'again' }] })) { /* consume */ }
    expect(fake.requests.slice(before).every((r) => r.url.endsWith('/chat/completions'))).toBe(true);
  } finally {
    fake.stop();
  }
});

test('buildResponsesBody serializes assistant tool calls and tool outputs', () => {
  const body = buildResponsesBody(
    {
      model: 'm',
      messages: [
        { role: 'user', content: 'find docs' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'call_1', name: 'web_search', arguments: '{"query":"docs"}' }] },
        { role: 'tool', toolCallId: 'call_1', content: '{"results":[]}' },
      ],
    },
    { streaming: true, contextWindow: 100, maxOutputTokens: 50, tools: true, jsonMode: true, vision: false, reasoning: false },
  );
  expect(body.input).toEqual([
    { type: 'message', role: 'user', content: 'find docs' },
    { type: 'function_call', call_id: 'call_1', name: 'web_search', arguments: '{"query":"docs"}' },
    { type: 'function_call_output', call_id: 'call_1', output: '{"results":[]}' },
  ]);
});
