ALTER TABLE messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'dialogue'
  CHECK (kind IN ('dialogue','compact_context','branch_merge'));
ALTER TABLE messages ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE messages ADD COLUMN history_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE threads ADD COLUMN context_revision INTEGER NOT NULL DEFAULT 0;

WITH ordered AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY created_at, id) AS seq FROM messages
)
UPDATE messages SET history_seq = (SELECT seq FROM ordered WHERE ordered.id = messages.id);

CREATE UNIQUE INDEX idx_messages_history_seq ON messages(thread_id, history_seq) WHERE history_seq > 0;
CREATE INDEX idx_messages_kind ON messages(thread_id, kind, history_seq);

CREATE TRIGGER messages_history_seq AFTER INSERT ON messages WHEN NEW.history_seq = 0 BEGIN
  UPDATE messages SET history_seq = (
    SELECT COALESCE(MAX(history_seq), 0) + 1 FROM messages WHERE thread_id = NEW.thread_id
  ) WHERE id = NEW.id;
END;
