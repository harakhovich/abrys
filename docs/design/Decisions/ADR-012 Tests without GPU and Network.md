---
title: "ADR-012 Tests without GPU and Network"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Testing Strategy]]", "[[MockProvider and HashEmbedding]]"]
updated: 2026-10-30
---
# ADR-012 Tests without GPU and Network

> [!note] ADR · status: accepted · 2026-10-30 · topic: Testing strategy

## Context
Codex and CI run without network (Codex agent phase is offline by default) and without keys.

## Decision
`MockProvider`, `HashEmbedding`, fake Azure server on `Bun.serve`, `bun:sqlite` in-memory, `wasmSqlDriver` for e2e.

## Why
- Deterministic fast tests; context verification via `MockProvider.calls`.

## Consequences and Trade-offs
Real model quality — manual checklist.

---
Related: [[Testing Strategy]] · [[MockProvider and HashEmbedding]] · ↑ [[Home]]
