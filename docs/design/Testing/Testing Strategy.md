---
title: "Testing Strategy"
tags: [abrys, testing]
status: accepted
related: ["[[MockProvider and HashEmbedding]]", "[[Test Fixtures and Commands]]", "[[Context Budget Tests]]", "[[ADR-012 Tests without GPU and Network]]"]
updated: 2026-12-23
---
# Testing Strategy

All tests run without a GPU, network, or real keys ([[ADR-012 Tests without GPU and Network]]).

| Level | Where | Tool | What |
|---|---|---|---|
| Core | `packages/core/test` | `bun test` + `bun:sqlite` in memory | migrations, chats, threads, context budgets, compaction, materials and reader, hybrid search on `HashEmbedding`, prompts, providers against fake HTTP servers, profile, settings |
| Headless demo | `apps/cli` | `bun test` and `bun apps/cli/src/main.ts demo` | project → material → chat → thread → compaction on `MockProvider` |
| UI | `apps/desktop/src/**/*.test.tsx` | Vitest, Testing Library, jsdom | component states, Markdown and diagrams, settings forms, i18n catalogs |
| E2E | `apps/desktop/e2e` | Playwright with Vite and `VITE_MOCK=1` | onboarding, projects, materials and reader, chats, threads, documents, models, web search, errors, layout |
| Native local (opt-in) | `apps/desktop/scripts/nativeLocalE2e.ts` | Bun, macOS Accessibility, packaged app, fixture server | local model catalog, install progress, cancel, retry, installed inventory |
| Rust | `apps/desktop/src-tauri` | `cargo check`, `cargo clippy`, `cargo test` | SQL setup, keychain, native icons; keychain tests use `--features memory-keychain` |

Fake providers use `Bun.serve` in `packages/core/test/fakes/`; browser tests use `wasmSqlDriver` and `MockProvider`. Real model quality is checked manually before a release.

The native local check is opt-in. It does not run in `bun run check` or `bun run e2e`. It needs macOS on Apple Silicon, a packaged `Abrys.app` with local inference resources, Xcode Command Line Tools, and Accessibility permission. It launches the app with a temporary HOME and a fixture server on `127.0.0.1`. It does not use the real profile or download model weights. Run it with `bun run e2e:native-local`. To select another app, run `bun run e2e:native-local -- --app /path/to/Abrys.app`.

---
Related: [[MockProvider and HashEmbedding]] · [[Test Fixtures and Commands]] · [[Context Budget Tests]] · [[ADR-012 Tests without GPU and Network]] · ↑ [[Home]]
