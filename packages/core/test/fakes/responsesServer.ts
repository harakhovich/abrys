export type ResponsesScenario =
  | 'ok-stream'
  | 'tool-call'
  | 'incomplete'
  | 'failed'
  | 'content-filter'
  | '429-then-ok'
  | '401'
  | '404'
  | 'slow-stream';

export interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface ResponsesFake {
  url: string;
  requests: CapturedRequest[];
  setScenario(scenario: ResponsesScenario): void;
  stop(): void;
}

/** Emit Responses API SSE events (each carries an `event:` line and a `data:` JSON with a matching `type`). */
function sse(events: unknown[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        const type = (event as { type?: string }).type ?? 'message';
        const data = typeof event === 'string' ? event : JSON.stringify(event);
        controller.enqueue(encoder.encode(`event: ${type}\ndata: ${data}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
}

export function startResponsesFake(initial: ResponsesScenario = 'ok-stream'): ResponsesFake {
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
      if (current === '401') {
        return Response.json({ error: { code: '401', message: 'unauthorized' } }, { status: 401 });
      }
      if (current === '404') {
        return Response.json({ error: { code: 'NotFound', message: 'deployment not found' } }, { status: 404 });
      }
      if (current === '429-then-ok') {
        hits += 1;
        if (hits === 1) {
          return Response.json({ error: { code: '429', message: 'slow down' } }, { status: 429, headers: { 'retry-after-ms': '5' } });
        }
      }
      if (current === 'content-filter') {
        return sse([
          { type: 'response.created', response: { status: 'in_progress' } },
          { type: 'response.in_progress', response: { status: 'in_progress' } },
          { type: 'response.failed', response: { status: 'failed', error: { code: 'content_filter', message: 'blocked by the content filter' } } },
        ]);
      }
      if (current === 'failed') {
        return sse([
          { type: 'response.created', response: { status: 'in_progress' } },
          { type: 'response.failed', response: { status: 'failed', error: { code: 'server_error', message: 'internal error' } } },
        ]);
      }
      if (current === 'incomplete') {
        return sse([
          { type: 'response.created', response: { status: 'in_progress' } },
          { type: 'response.output_text.delta', delta: 'partial' },
          { type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage: { input_tokens: 3, output_tokens: 2 } } },
        ]);
      }
      if (current === 'tool-call') {
        return sse([
          { type: 'response.created', response: { status: 'in_progress' } },
          { type: 'response.in_progress', response: { status: 'in_progress' } },
          { type: 'response.output_item.added', item: { type: 'function_call', call_id: 'call_1', name: 'web_search', arguments: '' }, output_index: 0 },
          { type: 'response.function_call_arguments.delta', delta: '{"que' },
          { type: 'response.function_call_arguments.delta', delta: 'ry":"docs"}' },
          { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call_1', name: 'web_search', arguments: '{"query":"docs"}' }, output_index: 0 },
          { type: 'response.completed', response: { status: 'completed', output: [{ type: 'function_call', call_id: 'call_1', name: 'web_search', arguments: '{"query":"docs"}' }], usage: { input_tokens: 10, output_tokens: 5 } } },
        ]);
      }
      if (current === 'slow-stream') {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(encoder.encode('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"A"}\n\n'));
            await new Promise((r) => setTimeout(r, 300));
            controller.enqueue(encoder.encode('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"B"}\n\n'));
            controller.enqueue(encoder.encode('event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":2}}}\n\n'));
            controller.close();
          },
        });
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
      }
      return sse([
        { type: 'response.created', response: { status: 'in_progress' } },
        { type: 'response.in_progress', response: { status: 'in_progress' } },
        { type: 'response.output_item.added', item: { type: 'message', role: 'assistant', content: [] }, output_index: 0 },
        { type: 'response.content_part.added', content_part: { type: 'output_text', text: '' }, output_index: 0, content_index: 0 },
        { type: 'response.output_text.delta', delta: 'Hello' },
        { type: 'response.output_text.delta', delta: ' world' },
        { type: 'response.output_text.done', text: 'Hello world', output_index: 0, content_index: 0 },
        { type: 'response.output_item.done', item: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hello world' }] }, output_index: 0 },
        { type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hello world' }] }], usage: { input_tokens: 5, output_tokens: 2, input_tokens_details: { cached_tokens: 4 } } } },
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
