---
title: "ADR-018 Layered Context Manager with Budgets"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Context Manager]]", "[[Token Budgets by Model]]", "[[Context Indicator]]", "[[Context Budget Tests]]"]
updated: 2026-10-30
---
# ADR-018 Layered Context Manager with Budgets

> [!note] ADR · status: accepted · 2026-10-30 · topic: Context management

## Context
Naive truncation by token count is dangerous:
- loses **beginning of conversation** — often contains the task statement and notation agreements;
- cuts **definitions, conditions, proofs in the middle** — the model gets a distorted statement and reasons confidently about it;
- model **answers from partial context without knowing it** — errors invisible to the user;
- truncation breaks the stable prefix → more expensive and slower.

## Decision
Layered assembly ([[Context Manager]]): elements are indivisible (never cut a message in the middle); pinned — system prompt, project instructions, thread anchor, task statement/pinned definitions, last N turns; eviction order — least relevant fragments first, then unpinned memory and neighboring summaries, then old turns that are **replaced by a summary**; reserve for answer; limits per model; indicator "Context compressed" and "What the model saw".

## Why
- Predictability and transparency; testable invariants ([[Context Budget Tests]]).

## Consequences and Trade-offs
Summaries cost a `fast` model call; if pinned content does not fit — explicit error instead of silent corruption.

---
Related: [[Context Manager]] · [[Token Budgets by Model]] · [[Context Indicator]] · [[Context Budget Tests]] · ↑ [[Home]]
