---
title: "Repository Structure"
tags: [abrys, architecture, repo, monorepo]
status: accepted
related: ["[[ADR-024 Monorepo with Bun Workspaces]]", "[[Clean Architecture and Boundaries]]"]
updated: 2026-12-19
---
# Repository Structure

Single monorepo on **Bun workspaces** ([[ADR-024 Monorepo with Bun Workspaces]]). The design specification lives in `docs/design/`. Rust/Cargo exists only in `apps/desktop/src-tauri`.

```text
abrys/
├── AGENTS.md  README.md  ARCHITECTURE.md  DESIGN.md  CONTRIBUTING.md
├── package.json  bun.lock  tsconfig.base.json  eslint.config.js  .env.example
├── docs/
│   ├── design/                      product and design specification
│   ├── roadmap/                     future work
│   └── DEVIATIONS.md
├── packages/core/                   @abrys/core — all logic, pure TypeScript
│   ├── migrations/                  numbered SQL migrations
│   ├── bun-sqlite/                  bun:sqlite driver for tests and CLI
│   ├── src/
│   │   ├── chats/                   chats, threads, anchors, merge, titles
│   │   ├── compaction/              rolling summaries and context records
│   │   ├── context/                 assembleContext, budgets, snapshots
│   │   ├── db/                      SqlDriver, migrations, repos
│   │   ├── domain/                  entity types, ULID, errors
│   │   ├── files/                   in-memory file storage for tests
│   │   ├── llm/                     providers, registry, SSE, retry, mock
│   │   ├── map/                     concept extraction and maps
│   │   ├── materials/               ingest, readers, chunking, book tools
│   │   ├── profile/                 local profile
│   │   ├── projects/                projects and project memory
│   │   ├── prompts/                 tutor, turn, formatting, summaries
│   │   ├── render/                  response block parsing (no React)
│   │   ├── search/                  FTS, vectors, hybrid search, citations
│   │   ├── settings/                providers, roles, web search, secrets
│   │   └── web/                     optional web search and tool loop
│   └── test/                        bun test suites and fixtures
├── apps/desktop/                    Tauri 2 + React 19 + Vite
│   ├── src/
│   │   ├── app.ts  router.tsx  session.tsx
│   │   ├── components/              chat, reader, projects, settings, render
│   │   ├── hooks/                   send, branching, materials, menus
│   │   ├── i18n/                    ru.json, en.json, cs.json
│   │   ├── lib/                     routing, selection, grouping helpers
│   │   ├── platform/                Tauri SQL, keychain, files, PDF, menus
│   │   ├── stores/                  streaming and unread state
│   │   └── styles/                  tokens, globals, chat, reader, ui
│   ├── e2e/                         Playwright with VITE_MOCK=1
│   └── src-tauri/                   Rust host: SQL, keychain, icons
└── apps/cli/                        headless core demo on Bun
```

## Root scripts

`dev`, `dev:web`, `build`, `test`, `lint`, `typecheck`, `e2e`, `release:check`, `check`. Each package has its own `build`, `test`, and `typecheck`; the root invokes them with `bun run --filter`.

## Boundaries

- `packages/core` contains rules, application scenarios, SQL access, and provider adapters. It does not import React, DOM, or Tauri.
- `apps/desktop/src/platform` contains desktop or browser implementations of SQL, storage, keys, PDF, files, and native menus.
- `apps/desktop/src/components` renders and collects input. Screens call application operations, not SQL or provider SDKs.
- `apps/cli` wires the same core to Bun SQLite and `MockProvider`.

There is no `apps/auth-server` and no server package in the current product. Future backend work is not designed yet.

---
Related: [[ADR-024 Monorepo with Bun Workspaces]] · [[Clean Architecture and Boundaries]] · ↑ [[Home]]
