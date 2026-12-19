---
title: "Schema — Compaction and Knowledge Notes"
tags: [abrys, data-model, compaction, context]
status: accepted
related: ["[[DB Schema — Overview]]", "[[Compaction]]", "[[Knowledge Notes]]", "[[Context Indicator]]"]
updated: 2026-10-30
---
# Schema — Compaction and Knowledge Notes

> [!important] Implemented extension — 2026-11-10
> Per user clarification [[Unified History, Context & Compaction]] defines a unified `messages` history with types `dialogue`, `compact_context`, `branch_merge`. Initial sub-chat context is the same `compact_context` with provenance in metadata. Technical summaries are hidden in UI; coverage boundary determines which history to send to the LLM. `chat_summaries` below is the prior schema, not the target separate storage; `context_snapshots` remains diagnostic. New migrations 0004–0006 add types, order, metadata, exclusion/logical deletion and unique keys for service messages.

```sql
-- 0001_init.sql (7/8)
CREATE TABLE chat_summaries (                 -- rolling summaries; originals are NOT deleted
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,  -- main or thread
  level INTEGER NOT NULL DEFAULT 1,           -- 1 = message block, 2 = summary of summaries
  from_message_id TEXT NOT NULL, to_message_id TEXT NOT NULL,       -- covered path range
  message_count INTEGER NOT NULL,
  content TEXT NOT NULL,
  token_count INTEGER NOT NULL,
  model TEXT,
  superseded_by TEXT REFERENCES chat_summaries(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_summaries_thread ON chat_summaries(thread_id, level, created_at);

CREATE TABLE context_snapshots (               -- "What the model saw" for each response
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  budget_input INTEGER NOT NULL, reserve_output INTEGER NOT NULL,
  used_tokens INTEGER NOT NULL,
  layers_json TEXT NOT NULL,                  -- [{layer, included, tokens, items:[{id,kind,tokens,reason}]}]
  dropped_json TEXT NOT NULL DEFAULT '[]',    -- what was excluded and why
  compacted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
```
Knowledge notes are stored as `materials(kind='knowledge_note')` + `pages` ([[Knowledge Notes]]).

---
Related: [[DB Schema — Overview]] · [[Compaction]] · [[Knowledge Notes]] · [[Context Indicator]] · ↑ [[Home]]
