export type Role = 'system' | 'user' | 'assistant';
export interface ToolCall { id: string; name: string; arguments: string }
export interface ToolDefinition { name: string; description: string; parameters: Record<string, unknown> }
export type ChatMessage =
  | { role: 'system' | 'user'; content: string; image?: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[]; reasoningContent?: string }
  | { role: 'tool'; content: string; toolCallId: string };

export type TaskKind =
  | 'tutor'
  | 'thread'
  | 'summary'
  | 'compact'
  | 'knowledge_note'
  | 'document_plan'
  | 'document_write'
  | 'memory_extract'
  | 'map_extract'
  | 'where_else'
  | 'title';

export type ProviderKind = 'azure_openai' | 'openai_compatible' | 'mock' | (string & {});

export interface ModelCapabilities {
  streaming: boolean;
  contextWindow: number;
  maxOutputTokens: number;
  tools: boolean;
  /** False legacy defaults are checked once before search; transient failures are not cached. */
  toolsVerified?: boolean;
  jsonMode: boolean;
  vision: boolean;
  /** Reasoning models: no temperature/top_p; limit via max_completion_tokens. */
  reasoning: boolean;
  /** Call this model through the OpenAI/Azure Responses API (/v1/responses) instead of Chat Completions. */
  responses?: boolean;
}

export interface ModelInfo {
  id: string;
  label: string;
  capabilities: ModelCapabilities;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  responseFormat?: 'text' | 'json';
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'none' | { name: string };
  signal?: AbortSignal;
  metadata?: { task: TaskKind; chatId?: string; threadId?: string };
}

export type LLMErrorCode =
  | 'auth'
  | 'not_found'
  | 'rate_limit'
  | 'content_filter'
  | 'context_length'
  | 'bad_request'
  | 'server'
  | 'network'
  | 'aborted';

export interface LLMError {
  code: LLMErrorCode;
  message: string;
  retryable: boolean;
  httpStatus?: number;
  retryAfterMs?: number;
  details?: unknown;
}

export type FinishReason = 'stop' | 'length' | 'abort' | 'content_filter' | 'tool_calls';

export type ChatChunk =
  | { type: 'delta'; text: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'usage'; promptTokens: number; completionTokens: number; cachedTokens?: number }
  | { type: 'done'; finishReason: FinishReason; reasoningContent?: string }
  | { type: 'error'; error: LLMError };

export type ChatApi = 'responses' | 'chat/completions';

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  chatApi?: ChatApi;
  error?: LLMError;
}

export interface LLMProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  listModels(): Promise<ModelInfo[]>;
  capabilities(modelId: string): ModelCapabilities;
  chat(req: ChatRequest): AsyncIterable<ChatChunk>;
  testConnection(modelId?: string): Promise<ConnectionTestResult>;
  testToolSupport?(modelId: string, signal?: AbortSignal): Promise<boolean>;
}

export interface EmbeddingProvider {
  readonly id: string;
  readonly modelId: string;
  readonly dim: number;
  embed(texts: string[], kind: 'query' | 'passage', signal?: AbortSignal): Promise<Float32Array[]>;
}

export interface ProviderDeps {
  fetch: typeof fetch;
  getSecret(providerId: string): Promise<string | null>;
  sleep?(ms: number): Promise<void>;
  onConnectionTestFailure?(api: ChatApi, error: LLMError): void;
}

export class LLMRequestError extends Error {
  constructor(readonly error: LLMError) {
    super(error.message);
    this.name = 'LLMRequestError';
  }
}

export function isLLMError(e: unknown): e is LLMError {
  return Boolean(e && typeof e === 'object' && 'code' in e && 'retryable' in e && 'message' in e);
}

/** Collect a stream into a string (background tasks). */
export async function complete(
  p: LLMProvider,
  req: ChatRequest,
): Promise<{ text: string; finishReason: FinishReason; usage?: Extract<ChatChunk, { type: 'usage' }> }> {
  let text = '';
  let finishReason: FinishReason = 'stop';
  let usage: Extract<ChatChunk, { type: 'usage' }> | undefined;
  for await (const c of p.chat(req)) {
    if (c.type === 'delta') text += c.text;
    else if (c.type === 'usage') usage = c;
    else if (c.type === 'done') finishReason = c.finishReason;
    else if (c.type === 'error') throw new LLMRequestError(c.error);
    else throw new LLMRequestError({ code: 'bad_request', message: 'Unexpected tool call in a text completion.', retryable: false });
  }
  return usage ? { text, finishReason, usage } : { text, finishReason };
}
