ALTER TABLE materials ADD COLUMN title_source TEXT NOT NULL DEFAULT 'auto'
  CHECK (title_source IN ('auto', 'user'));
