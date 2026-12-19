---
title: "MockProvider and HashEmbedding"
tags: [abrys, llm, testing]
status: accepted
related: ["[[Testing Strategy]]", "[[LLMProvider Interface]]", "[[ADR-012 Tests without GPU and Network]]"]
updated: 2026-10-30
---
# MockProvider and HashEmbedding

- **`MockProvider`** — deterministic `LLMProvider`: scenarios (echo / scripted responses by `metadata.task` / JSON for map and compaction / delays between deltas / errors of any `LLMErrorCode`, incl. `content_filter`); records `calls: ChatRequest[]` for context verification; respects `signal`. Used in all tests, in `apps/cli`, and in the browser demo (`VITE_MOCK=1`); the app works fully without keys.
- **`HashEmbedding`** — deterministic `EmbeddingProvider`: dim 64, tokens → FNV-1a buckets, L2-normalized.
- **Fake Azure server** (`Bun.serve`) — contract tests for [[Azure OpenAI Provider]] and [[OpenAI-Compatible Provider]].

---
Related: [[Testing Strategy]] · [[LLMProvider Interface]] · [[ADR-012 Tests without GPU and Network]] · ↑ [[Home]]
