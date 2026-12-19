---
title: "Schema — FTS and Vectors"
tags: [abrys, data-model, rag]
status: accepted
related: ["[[DB Schema — Overview]]", "[[RAG — Hybrid Search]]", "[[ADR-003 SQLite, FTS5 and Vectors in TS]]"]
updated: 2026-10-30
---
# Schema — FTS and Vectors

```sql
-- 0001_init.sql (2/8)
CREATE TABLE embedding_spaces (               -- one "coordinate system" per embedding model
  id TEXT PRIMARY KEY,                        -- '<providerId>:<modelId>:<dim>'
  provider_id TEXT NOT NULL, model_id TEXT NOT NULL,
  dim INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,          -- exactly one active space
  created_at TEXT NOT NULL
);
CREATE TABLE chunk_vectors (
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL REFERENCES embedding_spaces(id) ON DELETE CASCADE,
  vec TEXT NOT NULL,                          -- base64(Float32Array, little-endian), L2-normalized
  PRIMARY KEY (chunk_id, space_id)
);
CREATE TABLE embed_queue (                    -- materials awaiting embeddings (offline / no provider)
  material_id TEXT PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, next_at TEXT NOT NULL
);
```

```sql
-- 0002_fts.sql
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  text, heading_path, content='chunks', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, text, heading_path) VALUES (new.id, new.text, new.heading_path); END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text, heading_path) VALUES ('delete', old.id, old.text, old.heading_path); END;

CREATE VIRTUAL TABLE messages_fts USING fts5(
  content, content='messages', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content); END;
CREATE TRIGGER messages_au AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content); END;
CREATE TRIGGER messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content); END;
```
- Vectors are stored as base64 text: `@tauri-apps/plugin-sql` passes parameters via JSON, BLOB is inconvenient; a 1536-dim vector ≈ 8 KB of text. Search is exact KNN in TS over the project's `Float32Array` cache ([[RAG — Hybrid Search]]). sqlite-vec — LATER ([[ADR-003 SQLite, FTS5 and Vectors in TS]]).
- `messages_fts` is updated on stream finalization (`messagesRepo.finalize`), not on every delta.

---
Related: [[DB Schema — Overview]] · [[RAG — Hybrid Search]] · [[ADR-003 SQLite, FTS5 and Vectors in TS]] · ↑ [[Home]]
