import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { OpenAICompatibleProvider, type LLMProvider, type ModelCapabilities, type LLMError } from '@abrys/core';

export const localProviderId = 'abrys-local-mlx';

export type LocalCandidate = {
  repository: string;
  revision: string;
  label: string;
  downloadBytes: number | null;
  estimatedRuntimeBytes?: number;
};
export type LocalModel = {
  id: string;
  label: string;
  /** Stable install identity: repository and exact revision. */
  repository: string;
  revision: string;
  contextWindow: number;
  maxOutputTokens: number;
};
export type InstallProgress = {
  state: 'queued' | 'downloading' | 'verifying' | 'complete' | 'cancelled' | 'failed';
  downloadedBytes: number;
  totalBytes: number;
};

type ModelCommand =
  | { command: 'list' }
  | { command: 'search'; query: string; recommendation: 'automatic' | 'off' }
  | ({ command: 'install' } & Pick<LocalCandidate, 'repository' | 'revision'>);
type ProgressEvent = { type: 'progress'; value: InstallProgress };
type ChatEvent = { type: 'response'; status: number } | { type: 'chunk'; bytes: number[] } | { type: 'end' };
type Started = { type: 'started' };

function cancellable(signal?: AbortSignal) {
  const requestId = crypto.randomUUID();
  let started = false;
  let cancelled = false;
  const cancel = () => {
    if (!started || cancelled) return;
    cancelled = true;
    void invoke('local_inference_cancel', { requestId }).catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel);
  return {
    requestId,
    started() {
      started = true;
      if (signal?.aborted) cancel();
    },
    cancel,
    dispose() { signal?.removeEventListener('abort', cancel); },
  };
}

export async function localInferenceAvailable(): Promise<boolean> {
  if (!isTauri() || import.meta.env.VITE_MOCK === '1') return false;
  return invoke<boolean>('local_inference_available').catch(() => false);
}

async function modelCommand<T>(request: ModelCommand, signal?: AbortSignal, progress?: (value: InstallProgress) => void) {
  signal?.throwIfAborted();
  const pending = cancellable(signal);
  let finished = false;
  const events = new Channel<ProgressEvent | Started>((event) => {
    if (event.type === 'started') pending.started();
    else if (!finished) progress?.(event.value);
  });
  try {
    return await invoke<T>('local_inference_models', { requestId: pending.requestId, request, events });
  } finally {
    finished = true;
    pending.dispose();
  }
}

export async function installedLocalModels(signal?: AbortSignal): Promise<LocalModel[]> {
  return (await modelCommand<{ models: LocalModel[] }>({ command: 'list' }, signal)).models;
}

// Remove one installed model. The native side unloads a loaded model under
// the worker lock and reports busy while files are in use.
export async function removeLocalModel(modelId: string): Promise<{ removed: boolean }> {
  return invoke<{ removed: boolean }>('local_inference_remove', { modelId });
}

export async function searchLocalModels(query: string, recommended: boolean, signal?: AbortSignal): Promise<LocalCandidate[]> {
  return (await modelCommand<{ models: LocalCandidate[] }>({
    command: 'search', query, recommendation: recommended ? 'automatic' : 'off',
  }, signal)).models;
}

export function installLocalModel({ repository, revision }: LocalCandidate, signal: AbortSignal, progress: (value: InstallProgress) => void) {
  return modelCommand<InstallProgress>({ command: 'install', repository, revision }, signal, progress);
}

const fetchLocalChat: typeof fetch = (_input, init) => {
  const signal = init?.signal ?? undefined;
  const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : 'null');
  return new Promise<Response>((resolve, reject) => {
    signal?.throwIfAborted();
    const pending = cancellable(signal);
    let writer: ReadableStreamDefaultController<Uint8Array> | undefined;
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { writer = controller; },
      cancel() { closed = true; pending.cancel(); },
    });
    const events = new Channel<ChatEvent | Started>((event) => {
      if (event.type === 'started') { pending.started(); return; }
      if (closed) return;
      switch (event.type) {
        case 'response': resolve(new Response(stream, { status: event.status })); break;
        case 'chunk': writer?.enqueue(Uint8Array.from(event.bytes)); break;
        case 'end': closed = true; writer?.close(); break;
      }
    });
    void invoke('local_inference_chat', { requestId: pending.requestId, body, events }).catch((error: unknown) => {
      if (closed) return;
      closed = true;
      const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message : 'Local inference failed.';
      const failure: LLMError = { code: signal?.aborted ? 'aborted' : 'server', message, retryable: false };
      writer?.error(failure);
      reject(failure);
    }).finally(pending.dispose);
  });
};

export function localInferenceProvider(): LLMProvider {
  const models = new Map<string, ModelCapabilities>();
  const provider = new OpenAICompatibleProvider(
    { id: localProviderId, baseUrl: 'abrys-local:/v1', models },
    { fetch: fetchLocalChat, getSecret: async () => null },
  );
  async function* chat(request: Parameters<LLMProvider['chat']>[0]) {
    const scope = new AbortController();
    const abort = () => scope.abort();
    if (request.signal?.aborted) abort();
    request.signal?.addEventListener('abort', abort);
    try {
      yield* provider.chat({ ...request, signal: scope.signal });
    } finally {
      request.signal?.removeEventListener('abort', abort);
      abort();
    }
  }
  return {
    id: provider.id,
    kind: provider.kind,
    capabilities: (id) => provider.capabilities(id),
    async listModels() {
      const installed = await installedLocalModels();
      models.clear();
      return installed.map(({ id, label, contextWindow, maxOutputTokens }) => {
        const capabilities: ModelCapabilities = {
          streaming: true, contextWindow, maxOutputTokens, tools: false, toolsVerified: true,
          jsonMode: false, vision: false, reasoning: false,
        };
        models.set(id, capabilities);
        return { id, label, capabilities };
      });
    },
    chat,
    async testConnection(id) {
      const started = Date.now();
      const model = id ?? (await installedLocalModels())[0]?.id;
      if (model) {
        for await (const event of chat({ model, messages: [{ role: 'user', content: 'ping' }], maxOutputTokens: 16 })) {
          if (event.type === 'error') return { ok: false, latencyMs: Date.now() - started, model, error: event.error };
          if (event.type === 'delta' || event.type === 'done') return { ok: true, latencyMs: Date.now() - started, model };
        }
      }
      return { ok: false, latencyMs: Date.now() - started };
    },
  };
}
