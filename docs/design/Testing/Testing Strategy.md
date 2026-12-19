---
title: "Testing Strategy"
tags: [abrys, testing]
status: accepted
related: ["[[MockProvider and HashEmbedding]]", "[[Test Fixtures and Commands]]", "[[Context Budget Tests]]", "[[ADR-012 Tests without GPU and Network]]"]
updated: 2026-12-19
---
# Testing Strategy

All tests run without a GPU, network, or real keys ([[ADR-012 Tests without GPU and Network]]).

| Level | Where | Tool | What |
|---|---|---|---|
| Core | `packages/core/test` | `bun test` + `bun:sqlite` in memory | migrations, chats, threads, context budgets, compaction, materials and reader, hybrid search on `HashEmbedding`, prompts, providers against fake HTTP servers, profile, settings |
| Headless demo | `apps/cli` | `bun test` and `bun apps/cli/src/main.ts demo` | project → material → chat → thread → compaction on `MockProvider` |
| UI | `apps/desktop/src/**/*.test.tsx` | Vitest, Testing Library, jsdom | component states, Markdown and diagrams, settings forms, i18n catalogs |
| E2E | `apps/desktop/e2e` | Playwright with Vite and `VITE_MOCK=1` | onboarding, projects, materials and reader, chats, threads, documents, models, web search, errors, layout |
| Rust | `apps/desktop/src-tauri` | `cargo check`, `cargo clippy`, `cargo test` | SQL setup, keychain, native icons; keychain tests use `--features memory-keychain` |

Fake providers use `Bun.serve` in `packages/core/test/fakes/`; browser tests use `wasmSqlDriver` and `MockProvider`. Real model quality is checked manually before a release.

---
Related: [[MockProvider and HashEmbedding]] · [[Test Fixtures and Commands]] · [[Context Budget Tests]] · [[ADR-012 Tests without GPU and Network]] · ↑ [[Home]]
