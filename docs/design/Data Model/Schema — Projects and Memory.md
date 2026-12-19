---
title: "Schema — Projects and Memory"
tags: [abrys, data-model, projects]
status: accepted
related: ["[[DB Schema — Overview]]", "[[Projects — Model]]", "[[Project Memory]]"]
updated: 2026-10-30
---
# Schema — Projects and Memory

```sql
-- 0001_init.sql (3/8)
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '📘', color TEXT,
  instructions TEXT NOT NULL DEFAULT '',    -- up to 8000 characters
  default_provider_id TEXT, default_model TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE project_instructions_history (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  instructions TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE project_memory (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,   -- NULL = global personalization
  kind TEXT NOT NULL CHECK (kind IN ('goal','preference','fact','covered')),
  content TEXT NOT NULL CHECK (length(content) <= 300),
  source_chat_id TEXT, source_message_id TEXT,                 -- logical references
  origin TEXT NOT NULL CHECK (origin IN ('user','remember_action','compaction')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('suggested','active','archived')),
  pinned INTEGER NOT NULL DEFAULT 0,
  seen INTEGER NOT NULL DEFAULT 0,                             -- "new" badge
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_memory_project ON project_memory(project_id, status);
```

---
Related: [[DB Schema — Overview]] · [[Projects — Model]] · [[Project Memory]] · ↑ [[Home]]
