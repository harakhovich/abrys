---
title: "Azure OpenAI Provider"
tags: [abrys, llm, azure, provider]
status: accepted
related: ["[[LLMProvider Interface]]", "[[Provider Registry and Model Selection]]", "[[Model Settings (UX)]]", "[[ADR-023 Azure OpenAI — Default Cloud]]"]
updated: 2026-10-30
---
# Azure OpenAI Provider

**Default provider** ([[ADR-023 Azure OpenAI — Default Cloud]]). GPT-family models are deployed by the user in an Azure OpenAI or Microsoft Foundry resource.

> [!info] Facts verified against Microsoft Learn on 2026-10-30. If the installed API behaves differently, follow the API and record it in `docs/DEVIATIONS.md`.

## Configuration

| Field | Example | Stored in |
|---|---|---|
| `endpoint` | `https://my-res.openai.azure.com` | `providers.base_url` |
| `apiMode` | `v1` (default) \| `legacy` | `providers.config_json` |
| `apiVersion` | only for `legacy`, default `2024-10-21` (GA) | `config_json` |
| `authHeader` | `api-key` (default) \| `bearer` | `config_json` |
| `deployments[]` | `{ name: 'gpt-chat', label: 'GPT (chat)', capabilities: {...} }` | `provider_models` |
| API key | — | **OS keychain** (`abrys` / `provider:<id>`), never in SQLite or logs |
Env for development/CI (dev build only, read by `apps/cli` and e2e): `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_CHAT_DEPLOYMENT`, `AZURE_OPENAI_FAST_DEPLOYMENT`, `AZURE_OPENAI_EMBEDDING_DEPLOYMENT`. Not read in release build.

## URLs and Headers
- **v1 API (default)**: `POST {endpoint}/openai/v1/chat/completions`, body contains `"model": "<deployment name>"`. Parameter `api-version` is **not sent** (v1 is implicitly versioned). Embeddings: `POST {endpoint}/openai/v1/embeddings` with `model: <embedding deployment>`.
- **legacy**: `POST {endpoint}/openai/deployments/{deployment}/chat/completions?api-version={apiVersion}` (for resources/regions where v1 is unavailable).
- **Authentication**: resource key in header `api-key: <key>`; `bearer` mode sends `Authorization: Bearer <key>` (as OpenAI SDK does with v1). **Entra ID** (tokens via MSAL) is a future enterprise option; the current desktop flow requires an interactive Azure login.
- Always: `Content-Type: application/json`, `Accept: text/event-stream` when streaming.

## Request
```json
{ "model": "gpt-chat", "messages": [...], "stream": true,
  "stream_options": { "include_usage": true },
  "temperature": 0.4, "max_tokens": 1200 }
```
For `capabilities.reasoning = true` (reasoning models): **don't** send `temperature`/`top_p`, use `max_completion_tokens` instead of `max_tokens`. `responseFormat: 'json'` → `response_format: { "type": "json_object" }` only if `jsonMode`.

## Responses API (interactive roles chat/thread)

Models with `capabilities.responses = true` (set when saving provider for `purpose: chat|any`) are called via **Responses API** instead of Chat Completions:
- **v1**: `POST {endpoint}/openai/v1/responses`; **legacy**: `POST {endpoint}/openai/deployments/{deployment}/responses?api-version={v}`.
- Body: `input` (array of `message` / `function_call` / `function_call_output` elements) instead of `messages`; system prompt in `instructions`; limit — `max_output_tokens` (unified for all models); JSON mode — `text.format`; tools — top-level `{ type: 'function', name, description, parameters }`.
- Stream — Responses events: `response.output_text.delta` → `delta`; terminal `response.completed` / `incomplete` / `failed` → `usage` / `done` / `error`. Internal `ChatChunk` contract unchanged (`packages/core/src/llm/responses.ts`).
- `fast` and `embedding` remain on Chat Completions / embeddings.
- **Not all deployments support Responses API.** If a `/responses` request is rejected (400 "model not supported" or 404 in legacy mode), the provider automatically retries via Chat Completions and remembers it for that model (no further redundant requests).

## Stream
SSE chunks in Chat Completions format: `choices[0].delta.content` → `delta`; final chunk with `usage` (due to `include_usage`) → `usage` (`prompt_tokens_details.cached_tokens` → `cachedTokens`); `finish_reason` → `done`. Azure may send a chunk with empty `choices` and `prompt_filter_results` first — skip it.

## Errors

| Situation | Signal | `LLMError.code` | UI behavior |
|---|---|---|---|
| Invalid key / no access | 401, 403 | `auth` | "Azure key not accepted" → Settings |
| Invalid endpoint / deployment | 404 | `not_found` | "Deployment not found: gpt-chat" |
| Rate limit / capacity | 429 | `rate_limit`, `retryAfterMs` from `retry-after-ms` (or `retry-after` sec) | auto-retry, then "Retry" |
| Prompt blocked by filter | 400, `error.code = "content_filter"` (details in `innererror.content_filter_results`) | `content_filter` | no response created; message "Request rejected by Azure content filter" + category |
| Response filtered mid-stream | 200, `finish_reason: "content_filter"` | `done{content_filter}` | partial text kept with "Response interrupted by content filter" |
| Context exceeded | 400, `code: context_length_exceeded` | `context_length` | context manager rebuilds with budget −20% once |
| 500/502/503/504 | — | `server` | retry |
| No network | `TypeError` fetch | `network` | "No network" + "Retry" |
| Stop | `AbortError` | `aborted` → `done{abort}` | partial text kept |

## Retries (single location — `retry.ts`)
- Retry only **before the first token**: 429, 5xx, network errors. After streaming starts — no retry (otherwise duplicate text).
- Delay: `retry-after-ms` if present, otherwise exponential `min(30s, 1s·2^n) + jitter(0..250ms)`; max 3 attempts; respects `signal`.
- 4xx errors (except 429) — no retries.

## testConnection
`POST chat/completions` with `messages:[{role:'user',content:'ping'}]`, `max_tokens: 1` (or `max_completion_tokens: 16` for reasoning), 10s timeout; for embedding deployment — `embeddings` with `input: ["ping"]`, verify `dim`. Result: `ok`, latency, clear error (see table).

## Prefix Cache
Azure caches prompts automatically (≥ 1024 tokens, byte-identical first 1024 tokens; cached tokens in `usage.prompt_tokens_details.cached_tokens`). Hence layer order is stable, mutable content at the end ([[KV Prefix Cache]]).

## Tests (no network or keys)
Fake `Bun.serve` server in `packages/core/test/fakes/azureServer.ts`: scenarios `ok-stream`, `usage-last`, `prompt-filter-first`, `429-then-ok` (with `retry-after-ms: 10`), `400-content_filter`, `stream-content_filter`, `401`, `404`, `context_length_exceeded`, `slow-stream` (for abort). Verifies URLs (v1 vs legacy), headers (`api-key` vs bearer), no `api-version` in v1, no `temperature` for reasoning.

---
Related: [[LLMProvider Interface]] · [[Provider Registry and Model Selection]] · [[Model Settings (UX)]] · [[ADR-023 Azure OpenAI — Default Cloud]] · ↑ [[Home]]
