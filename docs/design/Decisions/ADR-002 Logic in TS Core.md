---
title: "ADR-002 Logic in TS Core"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Clean Architecture and Boundaries]]", "[[Repository Structure]]"]
updated: 2026-12-12
---
# ADR-002 Logic in TS Core

> [!note] ADR · status: accepted · 2026-10-30 · topic: Where business logic lives

## Context
Logic must live separately from UI and be testable without GUI and Tauri; the founder is against architectural ceremony.

## Clarification 2026-12-12

The local client calls core functions directly at the application-operations wiring boundary. The shared desktop/web UI works through these operations. A future web client can attach a server API at the same boundary. Current rules and checks are described in [[Clean Architecture and Boundaries]].

## Original Decision
All logic — in `@abrys/core` package (pure TS). UI imports core functions **directly**. **No DI container and composition root**: functions take a simple `ctx = { db, providers, files, now }` object. Interfaces only where multiple implementations truly exist: `LLMProvider`, `EmbeddingProvider`, `SqlDriver` (tauri-plugin-sql / bun:sqlite / sqlite-wasm). Single boundary rule: core does not import `react*`, `@tauri-apps/*`, `apps/*` (ESLint `no-restricted-imports`).

## Why
- Fast tests under `bun test`; headless `apps/cli` proves portability.
- Minimal abstractions → easier for agents to write and read code.

## Consequences and Trade-offs
If the number of implementations grows (sync storage in 2.0) — add interfaces surgically. Details — [[Clean Architecture and Boundaries]].

---
Related: [[Clean Architecture and Boundaries]] · [[Repository Structure]] · ↑ [[Home]]
