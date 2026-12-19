---
title: "Schema — Chats, Threads, Messages"
tags: [abrys, data-model, threads, chat]
status: accepted
related: ["[[DB Schema — Overview]]", "[[Thread Model]]", "[[Anchors]]", "[[Thread Button on Message]]", "[[ADR-007 Message Tree and Anchored Threads]]"]
updated: 2026-10-30
---
# Schema — Chats, Threads, Messages

```sql
-- 0001_init.sql (6/8)
CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,   -- NULL = outside project
  title TEXT NOT NULL DEFAULT '',
  title_source TEXT NOT NULL DEFAULT 'auto' CHECK (title_source IN ('auto','user')),
  pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  provider_override TEXT, model_override TEXT,
  forked_from_message_id TEXT,                -- "Fork to new chat"
  concept_id TEXT REFERENCES concepts(id) ON DELETE SET NULL,
  last_activity_at TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_chats_list ON chats(project_id, archived, pinned DESC, last_activity_at DESC);

CREATE TABLE threads (                         -- 'main' (main chat) or thread
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  parent_thread_id TEXT REFERENCES threads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('main','clarify','where_else','example','rigor','custom')),
  anchor_type TEXT CHECK (anchor_type IN ('message','fragment','document')),
  anchor_message_id TEXT,                      -- NOT unique: many threads per message
  anchor_material_id TEXT REFERENCES materials(id) ON DELETE CASCADE,
  anchor_page INTEGER,
  anchor_start INTEGER, anchor_end INTEGER,    -- [start,end) UTF-16
  anchor_text TEXT,
  fork_message_id TEXT,
  title TEXT,                                  -- fragment or first question (≤ 80)
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','archived')),
  summary TEXT, summary_at TEXT,
  reply_count INTEGER NOT NULL DEFAULT 0,
  last_activity_at TEXT,
  last_read_message_id TEXT,                   -- for unread tracking
  unread_count INTEGER NOT NULL DEFAULT 0,
  depth INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK ((kind = 'main') = (parent_thread_id IS NULL)),
  CHECK (anchor_type IS NULL OR kind <> 'main'),
  CHECK (anchor_type <> 'fragment' OR (anchor_start IS NOT NULL AND anchor_end > anchor_start))
);
CREATE INDEX idx_threads_chat ON threads(chat_id, last_activity_at DESC);
CREATE INDEX idx_threads_anchor_msg ON threads(anchor_message_id, status);
CREATE INDEX idx_threads_anchor_mat ON threads(anchor_material_id, anchor_page);
CREATE INDEX idx_threads_parent ON threads(parent_thread_id);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  version_of TEXT REFERENCES messages(id) ON DELETE CASCADE,
  edit_of TEXT REFERENCES messages(id) ON DELETE CASCADE,   -- editing own message
  style_op TEXT CHECK (style_op IN ('stricter','intuitive','by_example','simpler','solution')),
  is_active_version INTEGER NOT NULL DEFAULT 1,
  pinned_context INTEGER NOT NULL DEFAULT 0,  -- 📌 task condition / definition: never evicted
  status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('streaming','complete','stopped','error')),
  error TEXT, provider_id TEXT, model TEXT,
  prompt_tokens INTEGER, completion_tokens INTEGER, cached_tokens INTEGER,
  attachments_json TEXT NOT NULL DEFAULT '[]', -- [material_id]
  suggestions_json TEXT NOT NULL DEFAULT '[]', -- next-question chips
  created_at TEXT NOT NULL
);
CREATE INDEX idx_messages_thread ON messages(thread_id, created_at);
CREATE INDEX idx_messages_parent ON messages(parent_id);

CREATE TABLE citations (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  marker INTEGER NOT NULL, score REAL,
  PRIMARY KEY (message_id, chunk_id)
);
CREATE TABLE thread_concepts (
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  PRIMARY KEY (thread_id, concept_id)
);
```
`pinned_context` is set: automatically on the first user message in a chat/thread if it looks like a task statement (heuristic: contains formulas/"prove/find/solve/dokažte"), and manually via "📌 Pin to context" action.

UI queries:
```sql
-- 💬 N buttons and unread dots for visible messages
SELECT anchor_message_id, COUNT(*) AS n, SUM(unread_count > 0) AS unread
FROM threads WHERE anchor_message_id IN (/* ids */) AND status <> 'archived' GROUP BY anchor_message_id;
-- "All chat threads"
SELECT * FROM threads WHERE chat_id = ? AND kind <> 'main' AND status <> 'archived'
ORDER BY last_activity_at DESC;
```

---
Related: [[DB Schema — Overview]] · [[Thread Model]] · [[Anchors]] · [[Thread Button on Message]] · [[ADR-007 Message Tree and Anchored Threads]] · ↑ [[Home]]
