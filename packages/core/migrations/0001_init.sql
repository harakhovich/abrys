-- 0001_init.sql
-- Block order follows docs/spec/05 Data Model/Схема БД — обзор.md.
-- chunk_vectors and embed_queue are placed after chunks/materials: SQLite rejects
-- a FOREIGN KEY whose parent table does not exist yet when foreign_keys=ON.
-- See docs/DEVIATIONS.md.

-- (1/8) profile and settings
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);

CREATE TABLE learner_profile (
  id TEXT PRIMARY KEY DEFAULT 'default',
  display_name TEXT NOT NULL,
  ui_locale TEXT NOT NULL DEFAULT 'ru' CHECK (ui_locale IN ('ru','en','cs')),
  rigor REAL NOT NULL DEFAULT 0.5,
  abstraction REAL NOT NULL DEFAULT 0.5,
  direction TEXT NOT NULL DEFAULT 'top_down' CHECK (direction IN ('top_down','bottom_up')),
  socratic_level INTEGER NOT NULL DEFAULT 2 CHECK (socratic_level BETWEEN 0 AND 3),
  goals TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  remote_account_id TEXT
);

-- (2/8) embedding spaces (vectors that reference chunks are created after chunks)
CREATE TABLE embedding_spaces (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  dim INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- (3/8) projects and memory
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '📘',
  color TEXT,
  instructions TEXT NOT NULL DEFAULT '',
  default_provider_id TEXT,
  default_model TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE project_instructions_history (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  instructions TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE project_memory (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('goal','preference','fact','covered')),
  content TEXT NOT NULL CHECK (length(content) <= 300),
  source_chat_id TEXT,
  source_message_id TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('user','remember_action','compaction')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('suggested','active','archived')),
  pinned INTEGER NOT NULL DEFAULT 0,
  seen INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_memory_project ON project_memory(project_id, status);

-- (4/8) materials and chunks
CREATE TABLE blobs (
  sha256 TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mime TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE materials (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  chat_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('pdf','markdown','text','image','url','knowledge_note')),
  title TEXT NOT NULL,
  source_uri TEXT,
  blob_sha256 TEXT REFERENCES blobs(sha256),
  page_count INTEGER,
  language TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','parsing','chunking','embedding','ready','error','needs_ocr','cancelled')),
  progress REAL NOT NULL DEFAULT 0,
  error TEXT,
  embedding_space_id TEXT REFERENCES embedding_spaces(id),
  embedded INTEGER NOT NULL DEFAULT 0,
  origin_chat_id TEXT,
  covers_to_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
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
  project_id TEXT,
  ord INTEGER NOT NULL,
  page_start INTEGER NOT NULL,
  page_end INTEGER NOT NULL,
  char_start INTEGER NOT NULL,
  char_end INTEGER NOT NULL,
  heading_path TEXT,
  text TEXT NOT NULL,
  token_count INTEGER NOT NULL
);
CREATE INDEX idx_chunks_material ON chunks(material_id, ord);
CREATE INDEX idx_chunks_project ON chunks(project_id);

-- vectors (part of block 2) — after chunks exist
CREATE TABLE chunk_vectors (
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL REFERENCES embedding_spaces(id) ON DELETE CASCADE,
  vec TEXT NOT NULL,
  PRIMARY KEY (chunk_id, space_id)
);
CREATE TABLE embed_queue (
  material_id TEXT PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_at TEXT NOT NULL
);

-- (5/8) knowledge map
CREATE TABLE concept_maps (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  domain TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('seed','user','extracted')),
  seed_version INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE concepts (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL REFERENCES concept_maps(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  label_json TEXT NOT NULL,
  definition_json TEXT NOT NULL DEFAULT '{}',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  field TEXT,
  verification TEXT NOT NULL CHECK (verification IN ('seed','verified','unverified','rejected')),
  origin_material_id TEXT REFERENCES materials(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (map_id, slug)
);
CREATE TABLE concept_edges (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL REFERENCES concept_maps(id) ON DELETE CASCADE,
  src_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  dst_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('generalizes','special_case_of','used_in','same_idea_as','prerequisite_of')),
  explanation_json TEXT NOT NULL DEFAULT '{}',
  verification TEXT NOT NULL CHECK (verification IN ('seed','verified','unverified','rejected')),
  confidence REAL,
  created_at TEXT NOT NULL,
  UNIQUE (src_id, dst_id, type),
  CHECK (src_id <> dst_id)
);
CREATE TABLE concept_sources (
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  PRIMARY KEY (concept_id, chunk_id)
);

-- (6/8) chats, threads, messages
CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  title_source TEXT NOT NULL DEFAULT 'auto' CHECK (title_source IN ('auto','user')),
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  provider_override TEXT,
  model_override TEXT,
  forked_from_message_id TEXT,
  concept_id TEXT REFERENCES concepts(id) ON DELETE SET NULL,
  last_activity_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_chats_list ON chats(project_id, archived, pinned DESC, last_activity_at DESC);

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  parent_thread_id TEXT REFERENCES threads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('main','clarify','where_else','example','rigor','custom')),
  anchor_type TEXT CHECK (anchor_type IN ('message','fragment','document')),
  anchor_message_id TEXT,
  anchor_material_id TEXT REFERENCES materials(id) ON DELETE CASCADE,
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
  edit_of TEXT REFERENCES messages(id) ON DELETE CASCADE,
  style_op TEXT CHECK (style_op IN ('stricter','intuitive','by_example','simpler','solution')),
  is_active_version INTEGER NOT NULL DEFAULT 1,
  pinned_context INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('streaming','complete','stopped','error')),
  error TEXT,
  provider_id TEXT,
  model TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  cached_tokens INTEGER,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  suggestions_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_messages_thread ON messages(thread_id, created_at);
CREATE INDEX idx_messages_parent ON messages(parent_id);

CREATE TABLE citations (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  marker INTEGER NOT NULL,
  score REAL,
  PRIMARY KEY (message_id, chunk_id)
);
CREATE TABLE thread_concepts (
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  PRIMARY KEY (thread_id, concept_id)
);

-- (7/8) compaction and snapshots
CREATE TABLE chat_summaries (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  level INTEGER NOT NULL DEFAULT 1,
  from_message_id TEXT NOT NULL,
  to_message_id TEXT NOT NULL,
  message_count INTEGER NOT NULL,
  content TEXT NOT NULL,
  token_count INTEGER NOT NULL,
  model TEXT,
  superseded_by TEXT REFERENCES chat_summaries(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_summaries_thread ON chat_summaries(thread_id, level, created_at);

CREATE TABLE context_snapshots (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  budget_input INTEGER NOT NULL,
  reserve_output INTEGER NOT NULL,
  used_tokens INTEGER NOT NULL,
  layers_json TEXT NOT NULL,
  dropped_json TEXT NOT NULL DEFAULT '[]',
  compacted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- (8/8) providers and models
CREATE TABLE providers (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  display_name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  has_secret INTEGER NOT NULL DEFAULT 0,
  last_test_json TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE provider_models (
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  label TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('chat','fast','embedding','any')),
  capabilities_json TEXT NOT NULL,
  PRIMARY KEY (provider_id, model_id)
);
