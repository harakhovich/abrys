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
```

Migration 13 drops `project_memory` and its index. The migration fails if any row remains.
The desktop and browser clients ask before clearing the entries. The project instructions and their history stay separate.

---
Related: [[DB Schema — Overview]] · [[Projects — Model]] · [[Project Memory]] · ↑ [[Home]]
