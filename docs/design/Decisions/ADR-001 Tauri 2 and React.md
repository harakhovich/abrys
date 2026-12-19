---
title: "ADR-001 Tauri 2 and React"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Architecture Overview]]", "[[Stack and Reference Architecture]]"]
updated: 2026-10-30
---
# ADR-001 Tauri 2 and React

> [!note] ADR · status: accepted · 2026-10-30 · topic: Desktop platform (vs Electron)

## Context
Cross-platform desktop (macOS/Windows/Linux) with rich UI (Markdown, KaTeX, Mermaid, PDF, graphs), OS keychain and file access; later — sidecar local engine.

## Decision
**Tauri 2 + React 19 + TypeScript + Vite** (confirmed by founder). Electron rejected.

## Why

| Criterion | Tauri 2 | Electron |
|---|---|---|
| Installer size | single-digit MB (measured 2026, Windows: ~1 MB NSIS for a simple app) | ~100+ MB (Chromium + Node bundled in each app; same measurement: 106 MB) |
| Memory | close to Electron on Windows (WebView2 is also Chromium); noticeably lower on macOS with multiple windows | separate renderer process per window |
| Rendering engine | system: WKWebView (macOS), WebView2 (Windows), WebKitGTK (Linux) — **differences across OSes** | single Chromium everywhere — predictable |
| Backend | Rust: official sql, http, fs, dialog, deep-link, sidecar plugins | Node.js: huge npm ecosystem |
| Security | capabilities/permissions deny everything by default; CSP | need to manually enable contextIsolation, sandbox |
| Future sidecar mlxctl | `bundle.externalBin` + shell plugin | `child_process`, manual packaging |
| Mobile (later) | iOS/Android in the same codebase | none |
| Build | slower (Rust compilation) | faster |

## Consequences and Trade-offs
- WebView differences → all logic in TS core ([[ADR-002 Logic in TS Core]]), UI tested on macOS and Windows; Linux — WebKitGTK (KaTeX/Mermaid verified in e2e).
- Rust toolchain required (≥ 1.90) — described in Local Development.
- Revisit if blocking WebKitGTK bugs appear or Chromium-only API is required.

---
Related: [[Architecture Overview]] · [[Stack and Reference Architecture]] · ↑ [[Home]]
