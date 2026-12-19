---
title: "ADR-019 Compaction Replaces Instead of Deleting"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Compaction]]", "[[Context Manager]]"]
updated: 2026-10-30
---
# ADR-019 Compaction Replaces Instead of Deleting

> [!note] ADR · status: accepted · 2026-10-30 · topic: Compaction

## Context
Long chats do not fit the budget.

## Decision
Sliding summaries replace old blocks **in context**; originals remain in DB and feed; pinned content is not summarized; summaries are idempotent and recreated on edits.

## Why
- Nothing is lost; user sees what was compressed.

## Consequences and Trade-offs
Summary quality is critical — prompt must preserve conditions and formulas verbatim.

---
Related: [[Compaction]] · [[Context Manager]] · ↑ [[Home]]
