---
title: "Stack and Reference Architecture"
tags: [abrys, architecture, stack]
status: accepted
related: ["[[Architecture Overview]]", "[[Repository Structure]]", "[[Clean Architecture and Boundaries]]", "[[ADR-001 Tauri 2 and React]]", "[[ADR-024 Monorepo with Bun Workspaces]]"]
updated: 2026-12-19
---
# Stack and Reference Architecture

The authoritative versions are in the package manifests: root `package.json`, `apps/desktop/package.json`, `packages/core/package.json`, and `apps/desktop/src-tauri/Cargo.toml`. This note explains the choices, not the exact patch versions.

## Desktop

| Area | Choice | Why |
|---|---|---|
| Shell | Tauri 2 | Small installer, Rust host, native menus and dialogs |
| UI | React 19 + TypeScript + Vite | Shared screens for desktop and browser demo |
| Router | TanStack Router in code | Typed params without file-based generation |
| Data in UI | TanStack Query + zustand | Cache for core results; UI and streaming state |
| Styling | Tailwind CSS 4 + design tokens | Shared tokens for light and dark themes |
| Markdown | `react-markdown`, `remark-gfm`, `remark-math`, `rehype-sanitize` | One AST for text, tables, and formulas |
| Formulas | KaTeX | Fast rendering without a full LaTeX build |
| Code | Shiki | Local grammars and themes, no WASM eval |
| Diagrams and charts | Mermaid, Vega-Lite, function-plot | Rendering with strict security settings |
| PDF | `pdfjs-dist` | Page text, geometry, and local rendering |
| Documents | `pdfmake` | PDF artifacts generated from chat |
| i18n | Custom catalogs | `ru`, `en`, `cs` without a runtime dependency |

## Core

Pure TypeScript with no UI dependencies. Current dependency: `zod`. SQLite access goes through `SqlDriver`; tests and the CLI use `bun:sqlite`, desktop uses `@tauri-apps/plugin-sql`. Vectors are base64-encoded `Float32Array` values with exact KNN in TypeScript.

## Rust host

Thin Tauri plugins for SQL, HTTP, files, and the opener, plus custom commands for the OS keychain and native platform icons. No learning logic lives in Rust.

## Tests

| Level | Tool |
|---|---|
| Core | `bun test` with `bun:sqlite` in memory, `MockProvider`, `HashEmbedding` |
| UI | Vitest, Testing Library, jsdom |
| E2E | Playwright against Vite with `VITE_MOCK=1` |
| Rust | `cargo check`, `cargo clippy`, `cargo test` |

## Out of scope

No server package, no accounts, no in-app model runtime. Future local inference is described in [[Local Inference]].

---
Related: [[Architecture Overview]] · [[Repository Structure]] · [[Clean Architecture and Boundaries]] · [[ADR-001 Tauri 2 and React]] · [[ADR-024 Monorepo with Bun Workspaces]] · ↑ [[Home]]
