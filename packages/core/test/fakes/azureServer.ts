export type AzureScenario =
  | 'ok-stream'
  | 'usage-last'
  | 'prompt-filter-first'
  | '429-then-ok'
  | '400-content_filter'
  | 'stream-content_filter'
  | '401'
  | '404'
  | 'context_length_exceeded'
  | 'slow-stream'
  | 'responses-unsupported';

export interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface AzureFake {
  url: string;
  requests: CapturedRequest[];
  setScenario(scenario: AzureScenario): void;
  stop(): void;
}

function sse(events: unknown[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        const data = typeof event === 'string' ? event : JSON.stringify(event);
        controller.enqueue(encoder.encode(`data: ${data}\r\n\r\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
}

export function startAzureFake(initial: AzureScenario = 'ok-stream'): AzureFake {
  let scenario = initial;
  let hits = 0;
  const requests: CapturedRequest[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const raw = await req.text();
      let body: unknown = raw;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        /* keep text */
      }
      const headers: Record<string, string> = {};
      req.headers.forEach((value, key) => {
        headers[key] = value;
      });
      requests.push({ url: req.url, method: req.method, headers, body });
      const current = scenario;
      if (current === 'responses-unsupported' && req.url.includes('/responses')) {
        return Response.json({ error: { code: 'ModelNotFound', message: 'The model does not support the responses API' } }, { status: 400 });
      }
      if (current === '401') {
        return Response.json({ error: { code: '401', message: 'unauthorized' } }, { status: 401 });
      }
      if (current === '404') {
        return Response.json({ error: { code: 'DeploymentNotFound', message: 'deployment not found' } }, { status: 404 });
      }
      if (current === '400-content_filter') {
        return Response.json(
          { error: { code: 'content_filter', message: 'blocked', innererror: { content_filter_results: { hate: { filtered: true } } } } },
          { status: 400 },
        );
      }
      if (current === 'context_length_exceeded') {
        return Response.json({ error: { code: 'context_length_exceeded', message: 'too long' } }, { status: 400 });
      }
      if (current === '429-then-ok') {
        hits += 1;
        if (hits === 1) {
          return Response.json({ error: { code: '429', message: 'slow down' } }, { status: 429, headers: { 'retry-after-ms': '5' } });
        }
      }
      if (current === 'stream-content_filter') {
        return sse([
          { choices: [{ delta: { content: 'partial' }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: 'content_filter' }] },
          '[DONE]',
        ]);
      }
      if (current === 'prompt-filter-first') {
        return sse([
          { choices: [], prompt_filter_results: [] },
          { choices: [{ delta: { content: 'ok' }, finish_reason: null }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 2, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 1 } } },
          '[DONE]',
        ]);
      }
      if (current === 'slow-stream') {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"A"}}]}\n\n'));
            await new Promise((r) => setTimeout(r, 300));
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"B"},"finish_reason":"stop"}]}\n\n'));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
      }
      // Chat/thread models now use the Responses API; serve its event format for /responses.
      if (req.url.includes('/responses')) {
        return sse([
          { type: 'response.created', response: { status: 'in_progress' } },
          { type: 'response.output_text.delta', delta: 'Hello' },
          { type: 'response.output_text.delta', delta: ' world' },
          { type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hello world' }] }], usage: { input_tokens: 5, output_tokens: 2, input_tokens_details: { cached_tokens: 4 } } } },
        ]);
      }
      return sse([
        { choices: [{ delta: { content: 'Hello' }, finish_reason: null }] },
        { choices: [{ delta: { content: ' world' }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 4 } } },
        '[DONE]',
      ]);
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    setScenario(next) {
      scenario = next;
      hits = 0;
    },
    stop() {
      server.stop(true);
    },
  };
}
