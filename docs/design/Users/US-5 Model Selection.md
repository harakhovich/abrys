---
title: "US-5 Model Selection"
tags: [abrys, story, llm]
status: accepted
related: ["[[LLMProvider Interface]]", "[[Provider Registry and Model Selection]]", "[[Model Settings (UX)]]", "[[Azure OpenAI Provider]]"]
updated: 2026-10-30
---
# US-5 Model Selection

**As** a user, **I** connect Azure OpenAI (or my own OpenAI-compatible endpoint) and choose a model for chat, threads, background tasks, and embeddings **so that** I can control quality and cost.

**Acceptance criteria**
- AC1: MVP providers — **Azure OpenAI (default)** and **OpenAI-compatible endpoint** (optional); others come later.
- AC2: "Test connection" ≤ 10 s with a clear error (key, deployment, network, quota) — [[Model Settings (UX)]].
- AC3: keys live only in the OS keychain ([[Model Settings (UX)]]).
- AC4: model is assigned by role (chat, threads, compaction/background, embeddings); project and chat can override ([[Provider Registry and Model Selection]]).
- AC5: each model has a known **effective context budget** ([[Token Budgets by Model]]).

---
Related: [[LLMProvider Interface]] · [[Provider Registry and Model Selection]] · [[Model Settings (UX)]] · [[Azure OpenAI Provider]] · ↑ [[Home]]
