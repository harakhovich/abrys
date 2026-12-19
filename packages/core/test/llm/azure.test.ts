import { expect, test } from 'bun:test';
import { AzureOpenAIProvider, azureUrl, buildAzureChatBody } from '../../src/llm/azureOpenAI';
import type { ChatChunk, ModelCapabilities } from '../../src/llm/types';
import { parseSse } from '../../src/llm/sse';
import { startAzureFake, type AzureScenario } from '../fakes/azureServer';

const caps = new Map<string, ModelCapabilities>([
  ['gpt-chat', { streaming: true, contextWindow: 8000, maxOutputTokens: 1000, tools: false, jsonMode: true, vision: false, reasoning: false }],
  ['o1', { streaming: true, contextWindow: 8000, maxOutputTokens: 1000, tools: false, jsonMode: true, vision: false, reasoning: true }],
]);

async function collect(provider: AzureOpenAIProvider, model = 'gpt-chat') {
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

test('azure scenarios: ok, retry, filters, auth, missing, context length, abort', async () => {
  const fake = startAzureFake();
  const deps = { fetch, getSecret: async () => 'secret', sleep: async () => {} };
  try {
    const provider = new AzureOpenAIProvider({ id: 'az', endpoint: fake.url, models: caps }, deps);
    const ok = await collect(provider);
    expect(ok.some((c) => c.type === 'delta' && c.text === 'Hello')).toBe(true);
    expect(ok.some((c) => c.type === 'usage' && c.cachedTokens === 4)).toBe(true);
    expect(ok.at(-1)).toEqual({ type: 'done', finishReason: 'stop' });
    expect(fake.requests[0]?.url).toBe(`${fake.url}/openai/v1/chat/completions`);
    expect(fake.requests[0]?.url.includes('api-version')).toBe(false);
    expect(fake.requests[0]?.headers['api-key']).toBe('secret');
    const body = fake.requests[0]?.body as { temperature?: number; max_tokens?: number };
    expect(body.temperature).toBe(0.4);
    expect(body.max_tokens).toBe(32);

    fake.setScenario('429-then-ok');
    const retried = await collect(provider);
    expect(retried.some((c) => c.type === 'delta')).toBe(true);
    expect(fake.requests.filter((r) => r.url.includes('/chat/completions')).length).toBeGreaterThan(2);

    for (const scenario of ['400-content_filter', '401', '404', 'context_length_exceeded'] as AzureScenario[]) {
      fake.setScenario(scenario);
      const chunks = await collect(provider);
      const err = chunks.find((c) => c.type === 'error');
      expect(err && err.type === 'error' ? err.error.code : '').toBe(
        scenario === '400-content_filter' ? 'content_filter' : scenario === '401' ? 'auth' : scenario === '404' ? 'not_found' : 'context_length',
      );
    }

    fake.setScenario('stream-content_filter');
    const filtered = await collect(provider);
    expect(filtered.some((c) => c.type === 'delta' && c.text === 'partial')).toBe(true);
    expect(filtered.at(-1)).toEqual({ type: 'done', finishReason: 'content_filter' });

    fake.setScenario('prompt-filter-first');
    const skipped = await collect(provider);
    expect(skipped.some((c) => c.type === 'delta' && c.text === 'ok')).toBe(true);

    fake.setScenario('slow-stream');
    const ctrl = new AbortController();
    const aborted: ChatChunk[] = [];
    for await (const chunk of provider.chat({
      model: 'gpt-chat',
      messages: [{ role: 'user', content: 'ping' }],
      signal: ctrl.signal,
    })) {
      aborted.push(chunk);
      if (chunk.type === 'delta') ctrl.abort();
    }
    expect(aborted.at(-1)).toEqual({ type: 'done', finishReason: 'abort' });
  } finally {
    fake.stop();
  }
});

test('legacy URLs include api-version and bearer auth; reasoning omits temperature', async () => {
  const fake = startAzureFake();
  try {
    const provider = new AzureOpenAIProvider(
      { id: 'az', endpoint: `${fake.url}/openai/v1`, apiMode: 'legacy', apiVersion: '2024-10-21', authHeader: 'bearer', models: caps },
      { fetch, getSecret: async () => 'secret' },
    );
    await collect(provider, 'o1');
    const req = fake.requests[0];
    expect(req?.url).toContain('/openai/deployments/o1/chat/completions?api-version=2024-10-21');
    expect(req?.headers.authorization).toBe('Bearer secret');
    const body = req?.body as { temperature?: number; max_completion_tokens?: number; max_tokens?: number };
    expect(body.temperature).toBeUndefined();
    expect(body.max_completion_tokens).toBe(32);
    expect(body.max_tokens).toBeUndefined();
  } finally {
    fake.stop();
  }
});

test('azureUrl v1 has no api-version', () => {
  expect(azureUrl({ endpoint: 'https://x.openai.azure.com/', apiMode: 'v1' }, 'chat/completions', 'gpt')).toBe(
    'https://x.openai.azure.com/openai/v1/chat/completions',
  );
});

test('sse parser joins multiline data and CRLF', async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('data: hello\r\ndata: world\r\n\r\ndata: [DONE]\n\n'));
      controller.close();
    },
  });
  const out: string[] = [];
  for await (const data of parseSse(stream)) out.push(data);
  expect(out).toEqual(['hello\nworld', '[DONE]']);
});

test('reasoning body helper drops temperature', () => {
  const body = buildAzureChatBody(
    { model: 'o1', messages: [], temperature: 0.7, maxOutputTokens: 16 },
    { streaming: true, contextWindow: 100, maxOutputTokens: 50, tools: false, jsonMode: false, vision: false, reasoning: true },
  );
  expect(body.temperature).toBeUndefined();
  expect(body.max_completion_tokens).toBe(16);
});

test('Azure sends only the selected PNG with a vision turn and preserves plain text turns',async()=>{
  const fake=startAzureFake();
  try {
    const models=new Map([['vision',{...caps.get('gpt-chat')!,vision:true}]]);
    const provider=new AzureOpenAIProvider({id:'az',endpoint:fake.url,models},{fetch,getSecret:async()=>crypto.randomUUID()});
    const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Avj00QAAAABJRU5ErkJggg==';
    for await(const chunk of provider.chat({model:'vision',messages:[
      {role:'user',content:'Prior text'},{role:'user',content:'What is selected?',image},
    ]})) expect(chunk.type).not.toBe('error');
    expect(fake.requests[0]?.body).toMatchObject({messages:[
      {role:'user',content:'Prior text'},
      {role:'user',content:[{type:'text',text:'What is selected?'},{type:'image_url',image_url:{url:image}}]},
    ]});
  } finally { fake.stop(); }
});
