---
title: "ADR-024 Monorepo with Bun Workspaces"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Repository Structure]]"]
updated: 2026-10-30
---
# ADR-024 Monorepo with Bun Workspaces

> [!note] ADR · status: accepted · 2026-10-30 · topic: Monorepo

## Context
One codebase for core, app and CLI with simple commands for Codex.

## Decision
Single repository, **Bun workspaces** (`apps/*`, `packages/*`), shared `tsconfig.base.json`, root scripts `dev/build/test/lint/typecheck/check` via `bun run --filter`; Cargo only in `apps/desktop/src-tauri`; design in `docs/design/`, `AGENTS.md` at root. **Without Turborepo**.

## Why
- Bun is package manager, test runtime and CLI at once.
- Turborepo not justified for 3 packages (task cache not needed); can be added later without structural change.

## Consequences and Trade-offs
If CI > 10 min — reconsider (turbo or `--filter` by changed packages).

---
Related: [[Repository Structure]] · ↑ [[Home]]
