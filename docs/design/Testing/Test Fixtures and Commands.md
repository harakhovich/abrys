---
title: "Test Fixtures and Commands"
tags: [abrys, testing]
status: accepted
related: ["[[Testing Strategy]]"]
updated: 2026-12-19
---
# Test Fixtures and Commands

Test data is generated in the test files or provided by fakes:

- `packages/core/test/fakes/azureServer.ts` and `responsesServer.ts` — local HTTP servers for provider protocols.
- `packages/core/test/evals/` — scripted book-search and document-plan evaluation harnesses.
- `apps/desktop/e2e/scenarios/` — Playwright scenarios.
- Reader and material tests generate PDFs and page geometry in the test setup.

## Commands

```bash
bun run check                          # lint + typecheck + all unit tests
bun test --cwd packages/core           # core only
bun run --filter @abrys/desktop test   # Vitest UI
bun run e2e                            # Playwright (Vite with VITE_MOCK=1)
bun run release:check                  # PDF import, citation, and side-chat gate
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
```

Playwright uses port `1421` by default; set `E2E_PORT` if it is occupied.

---
Related: [[Testing Strategy]] · ↑ [[Home]]
