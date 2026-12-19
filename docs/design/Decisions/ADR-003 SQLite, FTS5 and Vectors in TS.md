---
title: "ADR-003 SQLite, FTS5 and Vectors in TS"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Schema — FTS and Vectors]]", "[[RAG — Hybrid Search]]"]
updated: 2026-10-30
---
# ADR-003 SQLite, FTS5 and Vectors in TS

> [!note] ADR · status: accepted · 2026-10-30 · topic: Storage and search

## Context
Offline-first, single file, full-text + vector search. DB access from WebView — via official `tauri-plugin-sql` (sqlx), which does not allow loading extensions like sqlite-vec.

## Decision
SQLite (WAL) + **FTS5** (bundled in sqlx/libsqlite3-sys and `bun:sqlite`) + **vectors as base64 Float32 in `chunk_vectors` table**, exact KNN in TS over project cache; hybrid via RRF.

## Why
- Zero native code for DB; same SQL in app and tests.
- Exact KNN for ≤ 100k chunks is faster than it seems (tens of ms).

## Consequences and Trade-offs
- Memory: 50k × 1536 × 4 B ≈ 300 MB if holding everything — cache **only the active project**, LRU.
- As it scales — sqlite-vec via custom Rust command (LATER), `search/vectors.ts` interface unchanged.

---
Related: [[Schema — FTS and Vectors]] · [[RAG — Hybrid Search]] · ↑ [[Home]]
