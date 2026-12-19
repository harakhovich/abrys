import { expect, test } from 'bun:test';
import { DEFAULT_CAPS, AzureOpenAIProvider } from '../../src/llm/azureOpenAI';
import { OpenAICompatibleProvider } from '../../src/llm/openaiCompatible';
import type { ChatChunk, ChatRequest } from '../../src/llm/types';

function sse(events: unknown[]) {
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  });
}

for (const kind of ['compatible', 'azure'] as const) test(`${kind} assembles streamed tool calls and serializes their results`, async () => {
  const requests: Record<string, unknown>[] = [];
  const server = Bun.serve({ port: 0, async fetch(req) {
    requests.push(await req.json() as Record<string, unknown>);
    if (requests.length > 1) return sse([{ choices: [{ delta: { content: 'Answer' }, finish_reason: 'stop' }] }]);
    return sse([
      { choices: [{ delta: { reasoning_content: 'I need current documentation.' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'web_search', arguments: '{"que' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ry":"latest docs"}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ]);
  } });
  try {
    const deps = { fetch, getSecret: async () => 'fake-key' };
    const models = new Map([['model', { ...DEFAULT_CAPS, tools: true }]]);
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const provider = kind === 'compatible'
      ? new OpenAICompatibleProvider({ id: kind, baseUrl, models }, deps)
      : new AzureOpenAIProvider({ id: kind, endpoint: baseUrl, models }, deps);
    const request: ChatRequest = { model: 'model', messages: [{ role: 'user', content: 'Find docs' }] };
    request.tools = [{ name: 'web_search', description: 'Search', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }];
    const chunks: ChatChunk[] = [];
    for await (const c of provider.chat(request)) chunks.push(c);
    expect(chunks).toEqual([
      { type: 'tool_call', call: { id: 'call_1', name: 'web_search', arguments: '{"query":"latest docs"}' } },
      { type: 'done', finishReason: 'tool_calls', reasoningContent: 'I need current documentation.' },
    ]);
    expect(requests[0]?.tools).toEqual([{ type: 'function', function: { name: 'web_search', description: 'Search', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } }]);
    const followUp: ChatRequest = { ...request, messages: [
      ...request.messages,
      { role: 'assistant', content: '', reasoningContent: chunks.find((chunk) => chunk.type === 'done')?.reasoningContent, toolCalls: [{ id: 'call_1', name: 'web_search', arguments: '{"query":"latest docs"}' }] },
      { role: 'tool', toolCallId: 'call_1', content: '{"results":[]}' },
    ] };
    for await (const _ of provider.chat(followUp)) { /* consume */ }
    expect((requests[1]?.messages as unknown[]).slice(-2)).toEqual([
      { role: 'assistant', content: '', reasoning_content: 'I need current documentation.', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'web_search', arguments: '{"query":"latest docs"}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: '{"results":[]}' },
    ]);
  } finally { server.stop(true); }
});

test('a truncated tool call is never emitted as executable', async () => {
  const provider = new OpenAICompatibleProvider({ id: 'test', baseUrl: 'http://unused', models: new Map() }, {
    getSecret: async () => null,
    fetch: (async () => sse([
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call', function: { name: 'web_search', arguments: '{"query":' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'length' }] },
    ])) as unknown as typeof fetch,
  });
  const chunks: ChatChunk[] = [];
  for await (const c of provider.chat({ model: 'model', messages: [] })) chunks.push(c);
  expect(chunks.some((c) => c.type === 'error')).toBe(true);
  expect(chunks.some((c) => c.type === 'tool_call')).toBe(false);
});

test('a disconnected text stream is reported as incomplete rather than successfully finished', async () => {
  const provider = new OpenAICompatibleProvider({ id: 'test', baseUrl: 'http://unused', models: new Map() }, {
    getSecret: async () => null,
    fetch: (async () => sse([{ choices: [{ delta: { content: 'Partial answer' } }] }])) as unknown as typeof fetch,
  });
  const chunks: ChatChunk[] = [];
  for await (const chunk of provider.chat({ model: 'model', messages: [] })) chunks.push(chunk);
  expect(chunks).toContainEqual({ type: 'delta', text: 'Partial answer' });
  expect(chunks.some((chunk) => chunk.type === 'error' && chunk.error.code === 'network')).toBe(true);
  expect(chunks.some((chunk) => chunk.type === 'done')).toBe(false);
});
