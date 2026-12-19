---
title: "Schema — Materials and Chunks"
tags: [abrys, data-model, materials]
status: accepted
related: ["[[DB Schema — Overview]]", "[[Materials — Import and Indexing]]", "[[File Storage]]", "[[Knowledge Notes]]"]
updated: 2026-10-30
---
# Schema — Materials and Chunks

```sql
-- 0001_init.sql (4/8)
CREATE TABLE blobs (                          -- content-addressed files
  sha256 TEXT PRIMARY KEY,
  size INTEGER NOT NULL, mime TEXT NOT NULL,
  rel_path TEXT NOT NULL,                     -- blobs/ab/cd/<sha256>
  created_at TEXT NOT NULL
);
CREATE TABLE materials (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,   -- NULL = chat attachment outside project
  chat_id TEXT,                                                -- for attachments outside project and knowledge notes
  kind TEXT NOT NULL CHECK (kind IN ('pdf','markdown','text','image','url','knowledge_note')),
  title TEXT NOT NULL,
  source_uri TEXT,                            -- original path / URL
  blob_sha256 TEXT REFERENCES blobs(sha256),  -- NULL for knowledge_note (text in pages)
  page_count INTEGER, language TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','parsing','chunking','embedding','ready','error','needs_ocr','cancelled')),
  progress REAL NOT NULL DEFAULT 0,           -- 0..1 within stage
  error TEXT,
  embedding_space_id TEXT REFERENCES embedding_spaces(id),
  embedded INTEGER NOT NULL DEFAULT 0,
  origin_chat_id TEXT,                        -- for knowledge_note
  covers_to_message_id TEXT,                  -- up to which chat message the note covers
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (project_id, blob_sha256)
);
CREATE INDEX idx_materials_project ON materials(project_id, kind, status);

CREATE TABLE pages (
  material_id TEXT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  page_no INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (material_id, page_no)
);
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY,
  material_id TEXT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  project_id TEXT,                            -- denormalized for search filtering
  ord INTEGER NOT NULL,
  page_start INTEGER NOT NULL, page_end INTEGER NOT NULL,
  char_start INTEGER NOT NULL, char_end INTEGER NOT NULL,
  heading_path TEXT,
  text TEXT NOT NULL,
  token_count INTEGER NOT NULL
);
CREATE INDEX idx_chunks_material ON chunks(material_id, ord);
CREATE INDEX idx_chunks_project ON chunks(project_id);
```
Deleting a material: first rows in vec table (vec0 doesn't cascade), then `materials`; blob is removed from disk if no more references to that `sha256` remain.

---
Related: [[DB Schema — Overview]] · [[Materials — Import and Indexing]] · [[File Storage]] · [[Knowledge Notes]] · ↑ [[Home]]
