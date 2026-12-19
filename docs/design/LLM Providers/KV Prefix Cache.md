---
title: "KV Prefix Cache"
tags: [abrys, llm, cache, threads]
status: accepted
related: ["[[ADR-008 Volatile Context at the End]]", "[[Thread Context Assembly]]", "[[Context Manager]]", "[[Azure OpenAI Provider]]"]
updated: 2026-10-30
---
# KV Prefix Cache

Goal — cheap and fast threads: multiple threads from one message share a long common prefix.
- **Azure OpenAI (MVP)**: automatic prompt caching for supported models — requires ≥ 1024 tokens and **byte-identical first 1024 tokens**; hits visible in `usage.prompt_tokens_details.cached_tokens`; cache lives ~5–10 min idle (max 1 hour). Nothing to configure — don't break the prefix.
- **Future local engines** (mlxctl, llama-server) — explicit KV cache by common prefix ([[Local Inference]]).

Assembly rules (mandatory, see [[ADR-008 Volatile Context at the End]]):
1. Layer order is fixed: system → project instructions → project memory → summaries → message path → last user turn.
2. All mutable content (fragment anchor, retrieved sources, style operation) — **only** in the last user turn.
3. System prompt contains no time, counters, or other changing values.
4. Compaction changes the prefix — therefore done in blocks (not on every turn), see [[Compaction]].
`cachedTokens` is stored in `messages.usage_json` and shown in "What the model saw".

---
Related: [[ADR-008 Volatile Context at the End]] · [[Thread Context Assembly]] · [[Context Manager]] · [[Azure OpenAI Provider]] · ↑ [[Home]]
