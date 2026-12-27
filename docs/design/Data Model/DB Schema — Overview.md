---
title: "DB Schema — Overview"
tags: [abrys, data-model]
status: accepted
related: ["[[Schema — Profile and Settings]]", "[[Schema — FTS and Vectors]]", "[[Schema — Projects and Memory]]", "[[Schema — Materials and Chunks]]", "[[Schema — Knowledge Map]]", "[[Schema — Chats, Threads, Messages]]", "[[Schema — Compaction and Knowledge Notes]]", "[[Schema — Providers and Models]]", "[[ADR-003 SQLite, FTS5 and Vectors in TS]]"]
updated: 2026-10-30
---
# DB Schema — Overview

**Local** application database (SQLite). Server DB (accounts only) — Server Schema (Postgres).
- IDs are ULID (TEXT), except `chunks.id` (INTEGER rowid — FTS5 key and `chunk_vectors`). Time — ISO-8601 UTC. `PRAGMA foreign_keys=ON; journal_mode=WAL`. File `<appDataDir>/abrys.db`; blobs — `<appDataDir>/blobs/` ([[File Storage]]).
- Migrations — `packages/core/migrations/*.sql` (single source of truth; Rust — `include_str!` in `tauri_plugin_sql::Migration`, tests and CLI — from disk via core `migrate()`).
- The desktop SQL plugin opens the connection at startup. The main window starts the SQLx migrations after it loads the localized confirmation text.
- The browser upgrades a copy under the database lock. It saves the copy only after all migrations succeed.

**`0001_init.sql`** = DDL blocks from notes in order:
1. [[Schema — Profile and Settings]] · 2. [[Schema — FTS and Vectors]] (embedding_spaces) · 3. [[Schema — Projects and Memory]] · 4. [[Schema — Materials and Chunks]] · 5. [[Schema — Knowledge Map]] · 6. [[Schema — Chats, Threads, Messages]] · 7. [[Schema — Compaction and Knowledge Notes]] · 8. [[Schema — Providers and Models]]

**`0002_fts.sql`** — FTS5 blocks from [[Schema — FTS and Vectors]].

```mermaid
erDiagram
  projects ||--o{ chats : contains
  projects ||--o{ materials : has
  materials ||--o{ pages : has
  materials ||--o{ chunks : has
  blobs ||--o{ materials : "sha256"
  chats ||--o{ threads : has
  threads ||--o{ threads : "sub-threads"
  threads ||--o{ messages : contains
  messages ||--o{ threads : "anchor (many)"
  chats ||--o{ chat_summaries : compaction
  chats ||--o{ materials : "knowledge notes"
  messages ||--o{ context_snapshots : "what model saw"
  concepts ||--o{ concept_edges : ""
```

---
Related: [[Schema — Profile and Settings]] · [[Schema — FTS and Vectors]] · [[Schema — Projects and Memory]] · [[Schema — Materials and Chunks]] · [[Schema — Knowledge Map]] · [[Schema — Chats, Threads, Messages]] · [[Schema — Compaction and Knowledge Notes]] · [[Schema — Providers and Models]] · [[ADR-003 SQLite, FTS5 and Vectors in TS]] · ↑ [[Home]]
