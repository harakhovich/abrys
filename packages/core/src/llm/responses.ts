import { normalizeThrown } from './errors';
import { parseSse } from './sse';
import type { ChatChunk, ChatRequest, LLMError, ModelCapabilities, ToolCall } from './types';

/**
 * Build a Responses API (/v1/responses) request body from the provider-agnostic
 * ChatRequest. The internal ChatChunk contract is unchanged; only the wire format
 * differs from Chat Completions: `input` items instead of `messages`, `instructions`
 * for the system prompt, top-level function tools, and `max_output_tokens`.
 */
export function buildResponsesBody(req: ChatRequest, caps: ModelCapabilities): Record<string, unknown> {
  const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const input = req.messages
    .filter((m) => m.role !== 'system')
    .flatMap((m): Array<Record<string, unknown>> => {
      if (m.role === 'tool') return [{ type: 'function_call_output', call_id: m.toolCallId, output: m.content }];
      if (m.role === 'assistant' && m.toolCalls?.length) {
        const items: Array<Record<string, unknown>> = m.content
          ? [{ type: 'message', role: 'assistant', content: m.content }]
          : [];
        for (const call of m.toolCalls) items.push({ type: 'function_call', call_id: call.id, name: call.name, arguments: call.arguments });
        return items;
      }
      if (m.role === 'user' && m.image) {
        return [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: m.content }, { type: 'input_image', image_url: m.image }] }];
      }
      return [{ type: 'message', role: m.role, content: m.content }];
    });
  const max = req.maxOutputTokens === undefined ? undefined : Math.min(req.maxOutputTokens, caps.maxOutputTokens);
  return {
    model: req.model,
    input,
    ...(system ? { instructions: system } : {}),
    stream: true,
    ...(req.tools?.length ? {
      tools: req.tools.map(({ name, description, parameters }) => ({ type: 'function', name, description, parameters })),
      tool_choice: typeof req.toolChoice === 'object' ? { type: 'function', name: req.toolChoice.name } : req.toolChoice ?? 'auto',
    } : {}),
    ...(max === undefined ? {} : { max_output_tokens: max }),
    ...(!caps.reasoning && req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.responseFormat === 'json' && caps.jsonMode ? { text: { format: { type: 'text', format: { type: 'json_object' } } } } : {}),
  };
}

interface ResponsesItem {
  type?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
}
interface ResponsesEvent {
  type?: string;
  delta?: string;
  response?: {
    status?: string;
    output?: ResponsesItem[];
    usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
    error?: { code?: string; message?: string };
  };
}

const MAX_CALLS = 8;
const MAX_ID = 128;
const MAX_NAME = 128;
const MAX_ARGS = 16_384;

function toolCallsFromOutput(output: ResponsesItem[] | undefined): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const item of output ?? []) {
    if (item.type !== 'function_call') continue;
    const call: ToolCall = { id: item.call_id ?? '', name: item.name ?? '', arguments: item.arguments ?? '' };
    if (!call.id || !call.name || call.id.length > MAX_ID || call.name.length > MAX_NAME || call.arguments.length > MAX_ARGS) {
      throw { code: 'bad_request', message: 'Invalid or incomplete tool call from the model.', retryable: false } satisfies LLMError;
    }
    calls.push(call);
  }
  if (calls.length > MAX_CALLS) throw { code: 'bad_request', message: 'Too many tool calls from the model.', retryable: false } satisfies LLMError;
  return calls;
}

/** Read a Responses API SSE stream into the provider-agnostic ChatChunk contract. */
export async function* readResponsesStream(res: Response, signal?: AbortSignal): AsyncGenerator<ChatChunk> {
  let terminal: ResponsesEvent | null = null;
  try {
    if (!res.body) throw { code: 'network', message: 'Empty response body', retryable: true } satisfies LLMError;
    for await (const data of parseSse(res.body, signal)) {
      if (signal?.aborted) break;
      const ev = JSON.parse(data) as ResponsesEvent;
      if (ev.type === 'response.output_text.delta' && ev.delta) {
        yield { type: 'delta', text: ev.delta };
      } else if (ev.type === 'response.completed' || ev.type === 'response.incomplete' || ev.type === 'response.failed') {
        terminal = ev;
        break;
      }
    }
    if (signal?.aborted) { yield { type: 'done', finishReason: 'abort' }; return; }
    if (!terminal) throw { code: 'network', message: 'The model stream ended without completion.', retryable: true } satisfies LLMError;
    yield* finishResponses(terminal);
  } catch (error) {
    if (signal?.aborted) yield { type: 'done', finishReason: 'abort' };
    else yield { type: 'error', error: normalizeThrown(error, signal) };
  }
}

function* finishResponses(terminal: ResponsesEvent): Generator<ChatChunk> {
  const resp = terminal.response;
  if (terminal.type === 'response.failed') {
    const code = resp?.error?.code ?? '';
    const message = resp?.error?.message ?? 'The model response failed.';
    const error: LLMError = /content_filter|filter/i.test(`${code} ${message}`)
      ? { code: 'content_filter', message, retryable: false }
      : { code: 'server', message, retryable: false };
    yield { type: 'error', error };
    return;
  }
  const usage = resp?.usage;
  if (usage) {
    const cached = usage.input_tokens_details?.cached_tokens;
    yield { type: 'usage', promptTokens: usage.input_tokens ?? 0, completionTokens: usage.output_tokens ?? 0, ...(cached !== undefined ? { cachedTokens: cached } : {}) };
  }
  const calls = toolCallsFromOutput(resp?.output);
  for (const call of calls) yield { type: 'tool_call', call };
  const finishReason = terminal.type === 'response.incomplete' ? 'length' : calls.length ? 'tool_calls' : 'stop';
  yield { type: 'done', finishReason };
}
