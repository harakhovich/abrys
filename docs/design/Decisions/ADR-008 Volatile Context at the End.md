---
title: "ADR-008 Volatile Context at the End"
tags: [abrys, adr, decision]
status: accepted
related: ["[[KV Prefix Cache]]", "[[Thread Context Assembly]]", "[[Context Manager]]"]
updated: 2026-10-30
---
# ADR-008 Volatile Context at the End

> [!note] ADR · status: accepted · 2026-10-30 · topic: Prompt assembly for prefix cache

## Context
Threads on the same message and successive turns should reuse the common-prefix cache (Azure prompt caching: matching first ≥ 1024 tokens; future — KV-cache of local engines).

## Decision
Layer order fixed; system prompt stable within a chat; fragment, sources, style — only in the last user turn; compaction — in blocks.

## Why
- Cheaper and faster thread replies.

## Consequences and Trade-offs
Changing profile/project instructions invalidates the cache (rare).

---
Related: [[KV Prefix Cache]] · [[Thread Context Assembly]] · [[Context Manager]] · ↑ [[Home]]
