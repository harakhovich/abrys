---
title: "LLMProvider Interface"
tags: [abrys, llm, interface]
status: accepted
related: ["[[Provider Registry and Model Selection]]", "[[Azure OpenAI Provider]]", "[[OpenAI-Compatible Provider]]", "[[MockProvider and HashEmbedding]]", "[[ADR-006 Unified LLMProvider Abstraction]]"]
updated: 2026-10-30
---
# LLMProvider Interface

Unified abstraction over all models ([[ADR-006 Unified LLMProvider Abstraction]]). **Provider-agnostic**: no core service or UI knows about Azure — only about `providerId` + `modelId` and capability flags. This is the "no refactoring" requirement for the future `MlxProvider` ([[Local Inference]]).

```ts
// packages/core/src/llm/types.ts
export type Role = 'system' | 'user' | 'assistant';
export interface ChatMessage { role: Role; content: string }

export type TaskKind =
  | 'tutor' | 'thread' | 'summary' | 'compact' | 'knowledge_note'
  | 'memory_extract' | 'map_extract' | 'where_else' | 'title';

export type ProviderKind = 'azure_openai' | 'openai_compatible' | 'mock';   // later: 'mlx', 'anthropic', 'openai', ...

export interface ModelCapabilities {
  streaming: boolean;
  contextWindow: number;        // input+output tokens the model accepts
  maxOutputTokens: number;      // response ceiling
  tools: boolean;               // function calling; #114 uses for web_search
  jsonMode: boolean;            // response_format json_object
  vision: boolean;
  reasoning: boolean;           // reasoning models: no temperature/top_p, max_completion_tokens
}

export interface ModelInfo { id: string; label: string; capabilities: ModelCapabilities }

export interface ChatRequest {
  model: string;                // for Azure — deployment name
  messages: ChatMessage[];
  temperature?: number;         // ignored if capabilities.reasoning
  maxOutputTokens?: number;
  responseFormat?: 'text' | 'json';
  signal?: AbortSignal;
  metadata?: { task: TaskKind; chatId?: string; threadId?: string };
}

export type ChatChunk =
  | { type: 'delta'; text: string }
  | { type: 'usage'; promptTokens: number; completionTokens: number; cachedTokens?: number }
  | { type: 'done'; finishReason: 'stop' | 'length' | 'abort' | 'content_filter' }
  | { type: 'error'; error: LLMError };

export type LLMErrorCode =
  | 'auth' | 'not_found' | 'rate_limit' | 'content_filter' | 'context_length'
  | 'bad_request' | 'server' | 'network' | 'aborted';
export interface LLMError { code: LLMErrorCode; message: string; retryable: boolean; retryAfterMs?: number; details?: unknown }

export interface ConnectionTestResult { ok: boolean; latencyMs: number; error?: LLMError; model?: string }

export interface LLMProvider {
  readonly id: string;              // providers.id
  readonly kind: ProviderKind;
  listModels(): Promise<ModelInfo[]>;            // Azure: from deployments config (no list API in data plane)
  capabilities(modelId: string): ModelCapabilities;
  chat(req: ChatRequest): AsyncIterable<ChatChunk>;   // always streamed; complete() collects deltas
  testConnection(modelId?: string): Promise<ConnectionTestResult>;
}

export interface EmbeddingProvider {
  readonly id: string; readonly modelId: string; readonly dim: number;
  embed(texts: string[], kind: 'query' | 'passage', signal?: AbortSignal): Promise<Float32Array[]>;
}

export interface ProviderDeps {
  fetch: typeof fetch;                                  // Tauri: plugin-http; tests: Bun fetch to fake server
  getSecret(providerId: string): Promise<string | null>;
  sleep?(ms: number): Promise<void>;                    // for retries (instant in tests)
}
export async function complete(p: LLMProvider, req: ChatRequest): Promise<{ text: string; usage?: ChatChunk; finishReason: string }>;
```

## MVP Implementations

| Class | Purpose |
|---|---|
| [[Azure OpenAI Provider]] | **default**; chat + embeddings |
| [[OpenAI-Compatible Provider]] | optional: Ollama, LM Studio, vLLM, any `/v1/chat/completions` |
| `MockProvider` | tests and the browser demo (`VITE_MOCK=1`) — [[MockProvider and HashEmbedding]] |
Shared code: `sse.ts` (parser for `data:` lines, `[DONE]`, `\r\n`, multi-line events), `errors.ts` (HTTP → `LLMError`), `retry.ts` (single retry location).

Budget and context assembly are not provider concerns: handled by [[Context Manager]] via [[Token Budgets by Model]].

---
Related: [[Provider Registry and Model Selection]] · [[Azure OpenAI Provider]] · [[OpenAI-Compatible Provider]] · [[MockProvider and HashEmbedding]] · [[ADR-006 Unified LLMProvider Abstraction]] · ↑ [[Home]]

## Supplement #114 — Tool Calling

`ChatRequest.tools` contains `{ name, description, parameters }`, `toolChoice` is `auto`/`none`. An assistant message may have `toolCalls: { id, name, arguments }[]`; result is passed as `role: tool` message with `toolCallId`. Stream emits a completed `tool_call`, then `done` with `finishReason: tool_calls`. Caller executes the allowed tool and continues the request; background text-only completions don't execute tools.

OpenAI-compatible/Azure adapt the contract to `tools`, `tool_calls`, `tool_call_id`. Parser accumulates arguments until completion boundary and rejects truncated calls; limited to 8 calls and lengths of ID/name (128)/arguments (16384). Search loop itself is bounded separately.
