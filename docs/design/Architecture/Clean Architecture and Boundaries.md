---
title: "Clean Architecture and Boundaries"
tags: [abrys, architecture, core, boundaries]
status: accepted
related: ["[[ADR-002 Logic in TS Core]]", "[[Repository Structure]]", "[[LLMProvider Interface]]"]
updated: 2026-12-12
---
# Clean Architecture and Boundaries

> [!abstract] Active contract
> [ARCHITECTURE.md](../../../ARCHITECTURE.md) defines application operation boundaries, functional style rules, and UI modularity. Mandatory AI self-check — [AGENTS.md](../../../AGENTS.md).

## Dependencies

```mermaid
flowchart TB
  UI["Shared React UI for desktop and web"] --> OPS["Application Operations"]
  UI --> OS["Platform menus and dialogs"]
  OPS --> LOCAL["Local connection"]
  OPS -. "future web" .-> API["Server API client"]
  RN["Potential React Native UI"] -.-> OPS
  LOCAL --> CORE["@abrys/core scenarios"]
  CLI["CLI demo"] --> CORE
  CORE --> RULES["Pure rules and types"]
  CORE --> IO["Repositories, files, and providers"]
```

Components display data and dispatch actions. Hooks manage view state. The local implementation wires core functions to `CoreCtx` in the application. Shared screens do not choose between SQLite and HTTP. For materials, see `projectMaterials` in core, `materialsFor` in `app.ts`, and `useMaterials`. Legacy screens are migrated as scenarios change.

In tests and CLI, the core runs without a browser. Interfaces are introduced where multiple implementations exist, e.g., `SqlDriver`, `LLMProvider`, and `EmbeddingProvider`. ESLint checks cover core imports, browser globals, and direct SQL calls via `ctx.db` in components and hooks. Remaining boundaries are verified during diff review.

## What lives where
- Business rules, SQL, prompts, context budget, SSE parsing, settings validation — **core**.
- Rendering, screen state, hotkeys, Tauri plugins, keychain commands — **apps/desktop**.
- Secrets are read in `apps/desktop/src/platform/keychain.ts` and passed to the provider as a `getSecret(providerId)` function.



---
Related: [[ADR-002 Logic in TS Core]] · [[Repository Structure]] · [[LLMProvider Interface]] · ↑ [[Home]]
