---
title: "Non-Functional Requirements"
tags: [abrys, nfr]
status: accepted
related: ["[[KV Prefix Cache]]", "[[Keyboard Shortcuts]]"]
updated: 2026-10-30
---
# Non-Functional Requirements

| Category | Requirement |
|---|---|
| Performance | Import 300-page PDF: extraction + chunking ≤ 30s; embeddings via Azure (batch 64) ≤ 2 min with available quota; KNN over 50k chunks ≤ 50ms; UI 60fps during streaming (delta batching 30ms); cold app start ≤ 2s (without model loading) |
| Prefix cache | Second thread from same anchor on Azure: `cached_tokens > 0` with shared prefix ≥ 1024 tokens (manual check recorded in the release notes); first K messages of two threads byte-equal (auto-test) |
| Reliability | Thread panel open ≤ 100ms; `💬 N` button doesn't jank layout. Provider retries only before first token; transactional migrations; `streaming` → `stopped` on startup; resumable import (by status) |
| Offline | Everything except cloud model responses, embeddings, and compaction (queue) works without network; FTS search offline |
| Size | Installer without models ≤ 25 MB |
| Accessibility | Keyboard navigation; Cmd/Ctrl+N and Cmd/Ctrl+Backslash; Escape closes overlays and dialogs; WCAG AA contrast; font scaling |
| Compatibility | macOS 13+ (Apple Silicon and Intel), Windows 10+ (WebView2), Ubuntu 22.04+ (WebKitGTK 4.1) |
| Observability | `<appData>/logs/app.log`, rotation 5 × 5 MB, no message content (only ids, lengths, timings, errors) |
| Code | TS strict, no `any` in public core APIs; Rust without `unwrap()` in commands |

---
Related: [[KV Prefix Cache]] · [[Keyboard Shortcuts]] · ↑ [[Home]]
