ALTER TABLE messages ADD COLUMN excluded_from_context INTEGER NOT NULL DEFAULT 0 CHECK (excluded_from_context IN (0,1));
ALTER TABLE messages ADD COLUMN deleted_at TEXT;
