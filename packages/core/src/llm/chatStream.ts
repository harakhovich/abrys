import { normalizeThrown } from './errors';
import { parseSse } from './sse';
import type { ChatChunk, ToolCall } from './types';

interface StreamChunk {
  choices?: Array<{
    delta?: { content?: string | null; reasoning_content?: string | null; tool_calls?: Array<{ index: number; id?: string; type?: string; function?: { name?: string; arguments?: string } }> };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
}

const invalid = () => ({ code: 'bad_request' as const, message: 'Invalid or incomplete tool call from the model.', retryable: false });

/** Emit executable calls only after the complete tool_calls finish boundary. */
export async function* readChatStream(res: Response, signal?: AbortSignal): AsyncGenerator<ChatChunk> {
  let finish: string | null = null;
  let reasoning = '';
  const calls = new Map<number, ToolCall>();
  try {
    if (!res.body) throw { code: 'network', message: 'Empty response body', retryable: true };
    for await (const data of parseSse(res.body, signal)) {
      if (signal?.aborted) break;
      if (data === '[DONE]') break;
      const chunk = JSON.parse(data) as StreamChunk;
      const choice = chunk.choices?.[0];
      if (choice?.delta?.reasoning_content) reasoning += choice.delta.reasoning_content;
      if (choice?.delta?.content) yield { type: 'delta', text: choice.delta.content };
      for (const part of choice?.delta?.tool_calls ?? []) {
        if (finish || !Number.isInteger(part.index) || part.index < 0 || part.index >= 8 || (part.type && part.type !== 'function')) throw invalid();
        const call = calls.get(part.index) ?? { id: '', name: '', arguments: '' };
        call.id += part.id ?? '';
        call.name += part.function?.name ?? '';
        call.arguments += part.function?.arguments ?? '';
        if (call.id.length > 128 || call.name.length > 128 || call.arguments.length > 16_384) throw invalid();
        calls.set(part.index, call);
      }
      if (choice?.finish_reason) finish = choice.finish_reason;
      if (chunk.usage) {
        const cached = chunk.usage.prompt_tokens_details?.cached_tokens;
        yield { type: 'usage', promptTokens: chunk.usage.prompt_tokens, completionTokens: chunk.usage.completion_tokens, ...(cached !== undefined ? { cachedTokens: cached } : {}) };
      }
    }
    if (signal?.aborted) { yield { type: 'done', finishReason: 'abort' }; return; }
    if (!finish) throw { code: 'network', message: 'The model stream ended without completion.', retryable: true };
    if (calls.size || finish === 'tool_calls') {
      if (!calls.size || finish !== 'tool_calls') throw invalid();
      const ordered = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
      if (new Set(ordered.map((call) => call.id)).size !== ordered.length || ordered.some((call) => !call.id || !call.name)) throw invalid();
      for (const call of ordered) yield { type: 'tool_call', call };
    }
    yield { type: 'done', finishReason: finish === 'tool_calls' ? 'tool_calls' : finish === 'length' ? 'length' : finish === 'content_filter' ? 'content_filter' : 'stop', ...(finish === 'tool_calls' && reasoning ? { reasoningContent: reasoning } : {}) };
  } catch (error) {
    if (signal?.aborted) yield { type: 'done', finishReason: 'abort' };
    else yield { type: 'error', error: normalizeThrown(error, signal) };
  }
}
