---
title: "OpenAI-Compatible Provider"
tags: [abrys, llm, provider, optional]
status: accepted
related: ["[[LLMProvider Interface]]", "[[Provider Registry and Model Selection]]", "[[Local Inference]]"]
updated: 2026-10-30
---
# OpenAI-Compatible Provider

**Optional** in MVP. Connect any OpenAI-compatible endpoint: Ollama (`http://127.0.0.1:11434/v1`), LM Studio (`http://127.0.0.1:1234/v1`), vLLM, corporate gateway.
- `POST {baseUrl}/chat/completions`, `stream: true`, `stream_options.include_usage` (if server doesn't support it — usage is estimated).
- `GET {baseUrl}/models` → `listModels()`; if 404 — model entered manually.
- Key optional (`Authorization: Bearer` if set; stored in keychain).
- Default model capabilities: `contextWindow 8192`, `maxOutputTokens 2048`, `streaming true`, rest `false`; user edits in [[Model Settings (UX)]].
- Same `sse.ts` and `retry.ts` as Azure. The same class will be used by `MlxProvider` in the future (mlxctl exposes an OpenAI-compatible API).
- **Exception — Nebius Token Factory** (`*.nebius.com` / `*.nebius.ai`): supports native `POST {baseUrl}/responses`. When saving the provider, interactive models (`purpose: chat|any`) get `capabilities.responses = true` and are called via Responses API (see [[Azure OpenAI Provider]] → "Responses API"); other compatible servers (Ollama, LM Studio, vLLM) remain on Chat Completions.

---
Related: [[LLMProvider Interface]] · [[Provider Registry and Model Selection]] · [[Local Inference]] · ↑ [[Home]]
