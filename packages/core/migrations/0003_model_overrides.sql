-- Column referenced by the provider registry (chat → project → global).
-- The providers note says this is added by a migration rather than the initial projects DDL.
ALTER TABLE projects ADD COLUMN model_overrides_json TEXT;
