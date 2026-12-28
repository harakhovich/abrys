---
title: "Schema — Projects and Memory"
tags: [abrys, data-model, projects]
status: accepted
related: ["[[DB Schema — Overview]]", "[[Projects — Model]]", "[[Project Memory]]"]
updated: 2026-12-28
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

## Memory storage (T1)

Migration 14 adds one column to `projects`:

```sql
-- 0014_memory_json.sql
ALTER TABLE projects ADD COLUMN memory_json TEXT NOT NULL DEFAULT '{"revision":0,"entries":[]}';
```

Each scope uses one JSON value with the same shape:

```json
{
  "revision": 3,
  "entries": [
    {
      "id": "01J00000000000000000000000",
      "context": "Minimum follow-up for inclusion in the adult cohort review.",
      "content": "At least twelve months.",
      "status": "active",
      "category": "decisions"
    },
    { "id": "01J00000000000000000000001", "status": "deleted" }
  ]
}
```

| Location | Value |
|---|---|
| `projects.memory_json` | One JSON value per project. Deleting the project removes its memory. |
| `settings.value_json` at key `memory.application` | One JSON value for the application. A missing key means empty memory. |

`status` is `active`, `archived`, or `deleted`. An `active` or `archived` entry stores `context` and `content`.
`category` and `sourceMessageId` are optional. A `deleted` entry stores only `id` and `status`.
`revision` counts changed batches. One batch increases the revision once.

## Project context (T3)

Migration 15 adds one column to `projects`:

```sql
-- 0015_project_context_enabled.sql
ALTER TABLE projects ADD COLUMN context_enabled INTEGER NOT NULL DEFAULT 0 CHECK (context_enabled IN (0, 1));
```

`context_enabled` starts at `0` for every existing project. Stored `instructions` stay in place. The upgrade does not enable them. Ordinary project reads select explicit columns only. They do not select `context_enabled` or `memory_json`, and `Project` does not expose `context_enabled`. A dedicated context read selects `instructions`, `context_enabled`, and `archived` for one project. It has no fallback for a database before migration 15. `saveProjectContext` changes `instructions` and `context_enabled` in one transaction through the dedicated repository function. It writes `project_instructions_history` only when the text changes. The generic project update writes only patched fields in one transaction. It does not change `context_enabled`, and a rename without an `instructions` patch does not rewrite `instructions`.

Only the memory API may change these values. The generic settings API rejects the key `memory.application`.
Project listings select explicit columns and do not return `memory_json`.
A missing project is an error. The API never substitutes application storage.
Invalid stored JSON rejects the read and the write without overwriting the stored value.

---
Related: [[DB Schema — Overview]] · [[Projects — Model]] · [[Project Memory]] · ↑ [[Home]]
