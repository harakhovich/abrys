CREATE TABLE knowledge_cards (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  parent_id TEXT,
  revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision >= 1),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, parent_id) REFERENCES knowledge_cards(project_id, id)
);
CREATE INDEX idx_knowledge_cards_parent ON knowledge_cards(project_id, parent_id, id);

CREATE TABLE knowledge_connections (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision >= 1),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, from_id) REFERENCES knowledge_cards(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, to_id) REFERENCES knowledge_cards(project_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_knowledge_connections_from ON knowledge_connections(project_id, from_id, id);
CREATE INDEX idx_knowledge_connections_to ON knowledge_connections(project_id, to_id, id);

CREATE TABLE knowledge_notes (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scope_key TEXT NOT NULL,
  publication_revision INTEGER NOT NULL CHECK (typeof(publication_revision) = 'integer' AND publication_revision >= 1),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  PRIMARY KEY (project_id, scope_key),
  CHECK (scope_key = 'project' OR (substr(scope_key, 1, 5) = 'card/' AND length(scope_key) > 5))
);

CREATE TABLE knowledge_state (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  state_key TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision >= 0),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  PRIMARY KEY (project_id, state_key)
);
