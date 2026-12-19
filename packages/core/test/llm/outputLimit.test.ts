import { expect, test } from 'bun:test';
import { buildAzureChatBody, DEFAULT_CAPS } from '../../src/llm/azureOpenAI';
import { OpenAICompatibleProvider } from '../../src/llm/openaiCompatible';
import { complete } from '../../src/llm/types';

test('chat and reasoning requests omit output-limit fields by default and bound only explicit limits', () => {
  for (const reasoning of [false, true]) {
    const caps = { ...DEFAULT_CAPS, maxOutputTokens: 200, reasoning };
    const request = { model: 'model', messages: [], temperature: 0.4 };
    const automatic = buildAzureChatBody(request, caps);
    expect(automatic).not.toHaveProperty('max_tokens');
    expect(automatic).not.toHaveProperty('max_completion_tokens');
    expect(automatic.temperature).toBe(reasoning ? undefined : 0.4);
    for (const limit of [40, 500]) {
      const body = buildAzureChatBody({ ...request, maxOutputTokens: limit }, caps);
      expect(body[reasoning ? 'max_completion_tokens' : 'max_tokens']).toBe(Math.min(limit, 200));
      expect(body).not.toHaveProperty(reasoning ? 'max_tokens' : 'max_completion_tokens');
    }
  }
});

test('compatible provider sends no implicit limit and carries a provider length stop through streaming', async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const provider = new OpenAICompatibleProvider({
    id: 'test', baseUrl: 'http://fake/v1', models: new Map([['model', { ...DEFAULT_CAPS, maxOutputTokens: 200 }]]),
  }, {
    getSecret: async () => null,
    fetch: Object.assign(async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response('data: {"choices":[{"delta":{"content":"unfinished"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } });
    }, { preconnect: fetch.preconnect }),
  });
  expect(await complete(provider, { model: 'model', messages: [] })).toMatchObject({ text: 'unfinished', finishReason: 'length' });
  expect(bodies[0]).not.toHaveProperty('max_tokens');
  expect(bodies[0]).not.toHaveProperty('max_completion_tokens');
  await complete(provider, { model: 'model', messages: [], maxOutputTokens: 80 });
  expect(bodies[1]?.max_tokens).toBe(80);
});
