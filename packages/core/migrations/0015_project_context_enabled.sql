ALTER TABLE projects ADD COLUMN context_enabled INTEGER NOT NULL DEFAULT 0 CHECK (context_enabled IN (0, 1));
