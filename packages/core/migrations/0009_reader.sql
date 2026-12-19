-- Preserve dependent rows while replacing the thread ownership constraint.
CREATE TEMP TABLE saved_threads AS SELECT * FROM threads;
CREATE TEMP TABLE saved_messages AS SELECT * FROM messages;
CREATE TEMP TABLE saved_citations AS SELECT * FROM citations;
CREATE TEMP TABLE saved_thread_concepts AS SELECT * FROM thread_concepts;
CREATE TEMP TABLE saved_chat_summaries AS SELECT * FROM chat_summaries;
CREATE TEMP TABLE saved_context_snapshots AS SELECT * FROM context_snapshots;
UPDATE messages SET parent_id=NULL, edit_of=NULL, version_of=NULL;
DELETE FROM citations;
DELETE FROM context_snapshots;
DELETE FROM messages;
DELETE FROM chat_summaries;
DELETE FROM thread_concepts;
DROP TABLE threads;
CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE,
  parent_thread_id TEXT REFERENCES threads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('main','clarify','where_else','example','rigor','custom')),
  anchor_type TEXT CHECK (anchor_type IN ('message','fragment','document')),
  anchor_message_id TEXT,
  anchor_material_id TEXT REFERENCES materials(id) ON DELETE SET NULL,
  anchor_page INTEGER,
  anchor_start INTEGER,
  anchor_end INTEGER,
  anchor_text TEXT,
  fork_message_id TEXT,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','archived')),
  summary TEXT,
  summary_at TEXT,
  reply_count INTEGER NOT NULL DEFAULT 0,
  last_activity_at TEXT,
  last_read_message_id TEXT,
  unread_count INTEGER NOT NULL DEFAULT 0,
  depth INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  context_revision INTEGER NOT NULL DEFAULT 0,
  document_project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  document_anchor TEXT,
  CHECK ((chat_id IS NOT NULL AND (kind = 'main') = (parent_thread_id IS NULL))
    OR (chat_id IS NULL AND document_project_id IS NOT NULL AND document_anchor IS NOT NULL
      AND anchor_type IS 'document' AND parent_thread_id IS NULL)),
  CHECK (anchor_type IS NULL OR kind <> 'main'),
  CHECK (anchor_type <> 'fragment' OR (anchor_start IS NOT NULL AND anchor_end > anchor_start))
);
CREATE INDEX idx_threads_chat ON threads(chat_id, last_activity_at DESC);
CREATE INDEX idx_threads_anchor_msg ON threads(anchor_message_id, status);
CREATE INDEX idx_threads_anchor_mat ON threads(anchor_material_id, anchor_page);
CREATE INDEX idx_threads_parent ON threads(parent_thread_id);

INSERT INTO threads SELECT *, NULL, NULL FROM saved_threads;
INSERT INTO messages SELECT * FROM saved_messages;
INSERT INTO citations SELECT * FROM saved_citations;
INSERT INTO thread_concepts SELECT * FROM saved_thread_concepts;
INSERT INTO chat_summaries SELECT * FROM saved_chat_summaries;
INSERT INTO context_snapshots SELECT * FROM saved_context_snapshots;
DROP TABLE saved_threads;
DROP TABLE saved_messages;
DROP TABLE saved_citations;
DROP TABLE saved_thread_concepts;
DROP TABLE saved_chat_summaries;
DROP TABLE saved_context_snapshots;

ALTER TABLE materials ADD COLUMN reader_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pages ADD COLUMN layout_json TEXT;
ALTER TABLE chats ADD COLUMN source_material_id TEXT;
CREATE TABLE reader_state (
  material_id TEXT PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
  state_json TEXT NOT NULL
);
CREATE TABLE source_links (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  marker INTEGER NOT NULL,
  material_id TEXT NOT NULL,
  project_id TEXT,
  version TEXT,
  title TEXT NOT NULL,
  page INTEGER NOT NULL,
  excerpt TEXT NOT NULL,
  start_offset INTEGER,
  end_offset INTEGER,
  PRIMARY KEY(message_id, marker)
);
INSERT OR IGNORE INTO source_links(message_id,marker,material_id,project_id,version,title,page,excerpt)
  SELECT DISTINCT c.message_id,c.marker,m.id,m.project_id,m.blob_sha256,m.title,k.page_start,k.text
  FROM citations c JOIN chunks k ON k.id=c.chunk_id JOIN materials m ON m.id=k.material_id
  ORDER BY c.chunk_id;
