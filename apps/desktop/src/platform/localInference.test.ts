import { beforeEach, expect, it, vi } from 'vitest';
import { installLocalModel, localInferenceProvider, removeLocalModel } from './localInference';

type Event = { type: string; [key: string]: unknown };
const ipc = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args: { requestId?: string; events?: { onmessage: (event: Event) => void }; body?: unknown; modelId?: string }) => Promise<unknown>>(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: ipc.invoke,
  Channel: class { constructor(readonly onmessage: (event: Event) => void) {} },
}));

beforeEach(() => { ipc.invoke.mockReset(); });

it('streams worker bytes through the OpenAI-compatible provider, including UTF-8 split across IPC frames', async () => {
  const provider = localInferenceProvider();
  ipc.invoke.mockImplementation(async (command, { body, events }) => {
    expect(command).toBe('local_inference_chat');
    expect(body).toMatchObject({ stream: true, stream_options: { include_usage: true }, model: 'model' });
    events?.onmessage({ type: 'started' });
    events?.onmessage({ type: 'response', status: 200 });
    const bytes = new TextEncoder().encode(
      'data: {"choices":[{"delta":{"content":"čau"},"finish_reason":"stop"}]}\n\n'
      + 'data: {"usage":{"prompt_tokens":4,"completion_tokens":2}}\n\n'
      + 'data: [DONE]\n\n',
    );
    const boundary = bytes.indexOf(0xc4) + 1;
    events?.onmessage({ type: 'chunk', bytes: Array.from(bytes.slice(0, boundary)) });
    events?.onmessage({ type: 'chunk', bytes: Array.from(bytes.slice(boundary)) });
    events?.onmessage({ type: 'end' });
  });
  const chunks = [];
  for await (const chunk of provider.chat({ model: 'model', messages: [{ role: 'user', content: 'Say hello.' }] })) chunks.push(chunk);
  expect(chunks).toEqual([
    { type: 'delta', text: 'čau' },
    { type: 'usage', promptTokens: 4, completionTokens: 2 },
    { type: 'done', finishReason: 'stop' },
  ]);
});

it('forwards install progress and cancels even if the signal fires before Rust registers the request', async () => {
  const abort = new AbortController();
  const progress = vi.fn();
  let accept: (() => void) | undefined;
  let cancel: (() => void) | undefined;
  ipc.invoke.mockImplementation((command, { events }) => {
    if (command === 'local_inference_cancel') {
      cancel?.();
      return Promise.resolve();
    }
    return new Promise((_, reject) => {
      cancel = () => reject({ code: 'aborted' });
      events?.onmessage({ type: 'progress', value: { state: 'downloading', downloadedBytes: 1, totalBytes: 2 } });
      accept = () => events?.onmessage({ type: 'started' });
    });
  });
  const result = installLocalModel({ repository: 'mlx-community/model', label: 'Model', revision: 'revision', downloadBytes: 2 }, abort.signal, progress);
  expect(progress).toHaveBeenCalledWith({ state: 'downloading', downloadedBytes: 1, totalBytes: 2 });
  abort.abort();
  expect(ipc.invoke).toHaveBeenCalledTimes(1);
  accept?.();
  await expect(result).rejects.toMatchObject({ code: 'aborted' });
  expect(ipc.invoke).toHaveBeenLastCalledWith('local_inference_cancel', { requestId: ipc.invoke.mock.calls[0]?.[1].requestId });
});

it('removes an installed model through the native command', async () => {
  ipc.invoke.mockResolvedValue({ removed: true });
  await expect(removeLocalModel('qwen3-4b-4bit')).resolves.toEqual({ removed: true });
  expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith('local_inference_remove', { modelId: 'qwen3-4b-4bit' });
});
