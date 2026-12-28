import { MOCK_CAPS } from '../../src/llm/mock';
import type { ChatRequest, LLMError } from '../../src/llm/types';
import type { SendEvent, ToolCall } from '../../src/index';
import { testCtx } from '../helpers';

export type Step =
  | { calls: ToolCall[]; effect?: () => Promise<void> }
  | { text: string; effect?: () => Promise<void> }
  | { error: LLMError; effect?: () => Promise<void> };

export function toolResult(id: string, name: string, args: unknown): ToolCall {
  return { id, name, arguments: JSON.stringify(args) };
}

export function scriptProvider(ctx: ReturnType<typeof testCtx>, steps: Step[], options?: { contextWindow?: number }) {
  const requests: ChatRequest[] = [];
  let index = 0;
  ctx.provider.capabilities = () => ({ ...MOCK_CAPS, tools: true, ...(options?.contextWindow ? { contextWindow: options.contextWindow } : {}) });
  ctx.provider.chat = async function* (request: ChatRequest) {
    requests.push(request);
    const step = steps[index++] ?? { text: 'Answer' };
    if ('effect' in step && step.effect) await step.effect();
    if ('error' in step) {
      yield { type: 'error', error: step.error };
      return;
    }
    if ('calls' in step) {
      for (const call of step.calls) yield { type: 'tool_call', call };
      yield { type: 'done', finishReason: 'tool_calls' };
    } else {
      yield { type: 'delta', text: step.text };
      yield { type: 'done', finishReason: 'stop' };
    }
  };
  return requests;
}

export async function drain(stream: AsyncIterable<SendEvent>): Promise<SendEvent[]> {
  const events: SendEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

export async function run(stream: AsyncIterable<SendEvent>) {
  const events = await drain(stream);
  const error = events.find((event): event is Extract<SendEvent, { type: 'error' }> => event.type === 'error');
  if (error) throw new Error(`turn failed: ${error.error.code} ${error.error.message}`);
  const started = events.find((event): event is Extract<SendEvent, { type: 'started' }> => event.type === 'started');
  const done = events.find((event): event is Extract<SendEvent, { type: 'done' }> => event.type === 'done');
  return { events, userId: started?.userMessageId ?? '', assistantId: done?.messageId ?? started?.assistantMessageId ?? '' };
}

export function toolMessages(request: ChatRequest) {
  return request.messages.filter((message) => message.role === 'tool');
}
