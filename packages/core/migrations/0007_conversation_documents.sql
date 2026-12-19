CREATE TABLE conversation_documents (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL UNIQUE REFERENCES chats(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  purpose TEXT,
  last_part_id TEXT,
  positions_json TEXT NOT NULL DEFAULT '{}',
  summary_json TEXT NOT NULL DEFAULT '{"discussed":"","recorded":""}',
  generation INTEGER NOT NULL DEFAULT 0,
  rebuild INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE conversation_document_batches (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES conversation_documents(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  ord INTEGER NOT NULL,
  sources_json TEXT NOT NULL,
  input_summary_json TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  versions_json TEXT NOT NULL,
  UNIQUE(document_id,generation,ord)
);
CREATE TABLE conversation_document_parts (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES conversation_documents(id) ON DELETE CASCADE,
  part_no INTEGER NOT NULL,
  previous_part_id TEXT REFERENCES conversation_document_parts(id),
  material_id TEXT REFERENCES materials(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','outdated','deleted')),
  summary_json TEXT NOT NULL,
  positions_json TEXT NOT NULL,
  points_json TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(document_id,part_no)
);
CREATE TABLE conversation_document_artifacts (
  id TEXT PRIMARY KEY,
  part_id TEXT NOT NULL REFERENCES conversation_document_parts(id) ON DELETE CASCADE,
  format TEXT NOT NULL CHECK(format IN ('markdown','pdf')),
  storage_ref TEXT,
  error TEXT,
  UNIQUE(part_id,format)
);
CREATE INDEX idx_document_parts ON conversation_document_parts(document_id,part_no);
