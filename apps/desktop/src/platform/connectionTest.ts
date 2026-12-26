import type { LLMError, ProviderDeps } from '@abrys/core';
const isMockMode = import.meta.env.VITE_MOCK === '1';
import { memoryKeychain, tauriGetSecret } from './keychain';

function connectionFailureReason(error: LLMError): string {
  const { code, httpStatus, message } = error;
  if (code === 'auth') return 'The server rejected authentication.';
  if (code === 'not_found') return 'The server could not find the endpoint or deployment.';
  if (code === 'rate_limit') return 'The server rate limit was reached.';
  if (code === 'content_filter') return 'The provider content filter rejected the request.';
  if (code === 'context_length') return 'The request exceeded the model context limit.';
  if (code === 'aborted') return 'The connection check stopped.';
  if (message === 'missing client-config header') return 'The JavaScript and Rust HTTP plugins are incompatible.';
  if (/not allowed|not in (the )?(scope|allowlist)/i.test(message) && !httpStatus) return 'Tauri blocked the request.';
  if (/stream ended without completion|empty response body|unexpected token|json parse/i.test(message)) {
    return 'The server returned an invalid or incomplete stream.';
  }
  if (/timed? out|timeout/i.test(message)) return 'The request timed out.';
  if (/certificate|\bTLS\b/i.test(message)) return 'The TLS connection failed.';
  if (/\bDNS\b|resolve host/i.test(message)) return 'The host name could not be resolved.';
  if (/not supported|unsupported/i.test(message)) return 'The provider rejected the API or a request parameter.';
  if (code === 'server') return 'The provider reported a server error.';
  if (httpStatus) return 'The server rejected the request.';
  return 'The request failed before Abrys received a valid response.';
}

const logConnectionTestFailure: NonNullable<ProviderDeps['onConnectionTestFailure']> = (api, error) => {
  // Provider and transport errors can include credentials. Log only known values.
  const status = error.httpStatus === undefined ? '' : ` HTTP ${error.httpStatus}.`;
  const message = `[Abrys connection] ${api} (${error.code}).${status} ${connectionFailureReason(error)}`;
  console.warn(message);
  import.meta.hot?.send('abrys:connection-failure', message);
};

export async function connectionTestDeps(): Promise<ProviderDeps> {
  if (isMockMode) return {
    getSecret: memoryKeychain.getSecret,
    fetch: async (input) => {
      const url = String(input);
      const failed = /fail|401/.test(url);
      const responses = (() => {
        try { return /\/responses\/*$/.test(new URL(url).pathname); } catch { return false; }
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
  return { fetch, getSecret: tauriGetSecret, onConnectionTestFailure: logConnectionTestFailure };
}
