---
title: "OpenAI-Compatible Provider"
tags: [abrys, llm, provider, optional]
status: accepted
related: ["[[LLMProvider Interface]]", "[[Provider Registry and Model Selection]]", "[[Local Inference]]"]
updated: 2026-10-30
---
# OpenAI-Compatible Provider

**Optional** in MVP. Connect any OpenAI-compatible endpoint: Ollama (`http://127.0.0.1:11434/v1`), LM Studio (`http://127.0.0.1:1234/v1`), vLLM, corporate gateway.
- Abrys sends a streaming POST request to the full `/chat/completions` or `/responses` URL when the configured URL includes that path.
- `GET {baseUrl}/models` → `listModels()`; if 404 — model entered manually.
- Key optional (`Authorization: Bearer` if set; stored in keychain).
- Default model capabilities: `contextWindow 8192`, `maxOutputTokens 2048`, `streaming true`, rest `false`; user edits in [[Model Settings (UX)]].
- Same `sse.ts` and `retry.ts` as Azure. The same class will be used by `MlxProvider` in the future (mlxctl exposes an OpenAI-compatible API).
- A connection check for a base URL starts with Responses. If the check fails, Abrys checks Chat Completions. For messages, Abrys starts with the model's preferred API. If the server returns HTTP 400 or 404 for a base URL, Abrys tries the other API once.

---
Related: [[LLMProvider Interface]] · [[Provider Registry and Model Selection]] · [[Local Inference]] · ↑ [[Home]]
