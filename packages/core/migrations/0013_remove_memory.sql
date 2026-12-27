-- Clients must obtain consent before they clear a populated table.
-- A client without an upgrade dialog must stop before it drops user data.
CREATE TEMP TABLE memory_removal_guard (remaining INTEGER CHECK (remaining = 0));
INSERT INTO memory_removal_guard SELECT count(*) FROM project_memory;
DROP TABLE memory_removal_guard;
DROP TABLE project_memory;
