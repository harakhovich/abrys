-- Clients must obtain consent before they clear user-created map data.
-- A client without an upgrade dialog must stop before it drops user data.
-- Untouched seed maps do not require consent: they are app data, not user data.
CREATE TEMP TABLE knowledge_map_removal_guard (remaining INTEGER CHECK (remaining = 0));
INSERT INTO knowledge_map_removal_guard
SELECT
  (SELECT count(*) FROM concept_maps WHERE source <> 'seed')
  + (SELECT count(*) FROM concepts WHERE verification <> 'seed')
  + (SELECT count(*) FROM concept_edges WHERE verification <> 'seed')
  + (SELECT count(*) FROM concept_sources)
  + (SELECT count(*) FROM thread_concepts)
  + (SELECT count(*) FROM chats WHERE concept_id IS NOT NULL);
DROP TABLE knowledge_map_removal_guard;
ALTER TABLE chats DROP COLUMN concept_id;
DROP TABLE thread_concepts;
DROP TABLE concept_sources;
DROP TABLE concept_edges;
DROP TABLE concepts;
DROP TABLE concept_maps;
