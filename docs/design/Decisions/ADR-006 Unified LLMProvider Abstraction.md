---
title: "ADR-006 Unified LLMProvider Abstraction"
tags: [abrys, adr, decision]
status: accepted
related: ["[[LLMProvider Interface]]", "[[Provider Registry and Model Selection]]", "[[Azure OpenAI Provider]]"]
updated: 2026-10-30
---
# ADR-006 Unified LLMProvider Abstraction

> [!note] ADR · status: accepted · 2026-10-30 · topic: Cloud and local models

## Context
MVP — Azure OpenAI, but OpenAI, Anthropic, MLX and others will follow; core must not be tied to one provider.

## Decision
Single `LLMProvider` interface (always streaming), provider registry in DB, model = `providerId + modelId`, model roles, capability flags, configurable `baseUrl`.

## Why
- New provider = new class + factory registry entry; core and UI unchanged.

## Consequences and Trade-offs
Provider specifics (reasoning params, content filter) — inside adapter and via `capabilities`.

---
Related: [[LLMProvider Interface]] · [[Provider Registry and Model Selection]] · [[Azure OpenAI Provider]] · ↑ [[Home]]
