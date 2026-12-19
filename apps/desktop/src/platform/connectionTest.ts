import type { ProviderDeps } from '@abrys/core';
const isMockMode = import.meta.env.VITE_MOCK === '1';
import { memoryKeychain, tauriGetSecret } from './keychain';

export async function connectionTestDeps(): Promise<ProviderDeps> {
  if (isMockMode) return {
    getSecret: memoryKeychain.getSecret,
    fetch: async (input) => {
      const url = String(input);
      const failed = /fail|401/.test(url);
      const responses = (() => {
        try { return new URL(url).pathname.endsWith('/responses'); } catch { return false; }
      })();
      return failed
        ? Response.json({ error: { message: 'Mock authentication failure' } }, { status: 401 })
        : responses
          ? new Response(
            'data: {"type":"response.output_text.delta","delta":"ok"}\n\n' +
            'data: {"type":"response.completed","response":{"status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":1}}}\n\n',
            { headers: { 'Content-Type': 'text/event-stream' } },
          )
        : url.includes('/embeddings')
          ? Response.json({ data: [{ index: 0, embedding: [1, 0, 0, 0] }] })
        : new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    },
  };
  const { fetch } = await import('@tauri-apps/plugin-http');
  return { fetch, getSecret: tauriGetSecret };
}
