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
- The default context window is 32,768 tokens. The default maximum response is 16,384 tokens. The default supports streaming.
- Set the context window to 1,048,576 tokens for DeepSeek V4.1 Flash 1214 on Nebius Token Factory. Use 393,216 tokens as the model's maximum response. Nebius lists the context window. Alibaba Cloud publishes the response limit for the same model version. [Nebius model catalog](https://nebius.com/models/deepseek-ai/DeepSeek-V4.1-Flash-1214) · [Alibaba Cloud model limits](https://help.aliyun.com/en/model-studio/deepseek-v4-1-flash#context-limits)
- Same `sse.ts` and `retry.ts` as Azure. The same class will be used by `MlxProvider` in the future (mlxctl exposes an OpenAI-compatible API).
- A connection check for a base URL starts with Responses. If the check fails, Abrys checks Chat Completions. For messages, Abrys starts with the model's preferred API. If the server returns HTTP 400 or 404 for a base URL, Abrys tries the other API once.

---
Related: [[LLMProvider Interface]] · [[Provider Registry and Model Selection]] · [[Local Inference]] · ↑ [[Home]]
