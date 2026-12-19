---
title: "File Storage"
tags: [abrys, materials, storage]
status: accepted
related: ["[[Materials — Import and Indexing]]", "[[Schema — Materials and Chunks]]", "[[ADR-017 Materials by SHA-256 and Knowledge Notes]]"]
updated: 2026-10-30
---
# File Storage

- Root: `<appDataDir>/blobs/` (Tauri `appDataDir()`; in tests — in-memory `Map` via `ctx.files`).
- Path: `blobs/<sha[0..2]>/<sha[2..4]>/<sha256>` (no extension; MIME — in `blobs.mime`).
- Atomic write: `blobs/tmp/<ulid>` → rename. Hash is computed in TS (`crypto.subtle.digest('SHA-256')`) — works both in WebView and Bun.
- `ctx.files = { write(sha, bytes), read(sha), remove(sha), exists(sha) }` — implementation in `apps/desktop/src/platform/files.ts` (`@tauri-apps/plugin-fs`, scope `$APPDATA/blobs/**`).
- GC on startup: blobs without rows in `blobs` and rows without files → log + fix.

---
Related: [[Materials — Import and Indexing]] · [[Schema — Materials and Chunks]] · [[ADR-017 Materials by SHA-256 and Knowledge Notes]] · ↑ [[Home]]
