---
title: "Schema — Profile and Settings"
tags: [abrys, data-model]
status: accepted
related: ["[[DB Schema — Overview]]"]
updated: 2026-12-21
---
# Schema — Profile and Settings

```sql
-- 0001_init.sql (1/8)
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);

CREATE TABLE learner_profile (
  id TEXT PRIMARY KEY DEFAULT 'default',
  ui_locale TEXT NOT NULL DEFAULT 'ru' CHECK (ui_locale IN ('ru','en','cs')),
  rigor REAL NOT NULL DEFAULT 0.5,          -- 0 = intuition, 1 = rigor
  abstraction REAL NOT NULL DEFAULT 0.5,    -- 0 = examples, 1 = formulas
  direction TEXT NOT NULL DEFAULT 'top_down' CHECK (direction IN ('top_down','bottom_up')),
  socratic_level INTEGER NOT NULL DEFAULT 2 CHECK (socratic_level BETWEEN 0 AND 3),
  goals TEXT,
  updated_at TEXT NOT NULL
);

-- Local registration (MVP): profile created on first launch, no passwords or server.
-- In CREATE TABLE learner_profile above add columns:
--   display_name TEXT NOT NULL,              -- "What should we call you"
--   created_at TEXT NOT NULL,
--   remote_account_id TEXT                   -- NULL; hook for a future account
```

`socratic_level` is an inactive legacy field. It accepts integer values from 0 to 3 and stores 2 by default. The stored default 2 is not a user selection. The app has no runtime or UI behavior for it, and the tutor system prompt ignores it. Do not map it to a guidance mode.

Keys in `settings`: `onboarding.completed`, `ui.theme`, `ui.layout`, `ui.font_scale`, `ui.send_on_enter`, `models.*` ([[Provider Registry and Model Selection]]), `style.counter`, `threads.auto_summary` (true), `threads.click_opens` (true), `threads.include_summaries` (true), `context.*` ([[Token Budgets by Model]]), `compaction.*` ([[Compaction]]), `memory.auto_mode` (`add`|`suggest`), `draft:<chat|thread id>`.

---
Related: [[DB Schema — Overview]] · ↑ [[Home]]
