-- Returns 1 when a pre-0016 database holds user-created or linked Knowledge Map data.
-- Shared by the browser and Tauri preflight checks. Migration 0016 keeps its own guard.
SELECT
  EXISTS(SELECT 1 FROM concept_maps WHERE source <> 'seed')
  OR EXISTS(SELECT 1 FROM concepts WHERE verification <> 'seed')
  OR EXISTS(SELECT 1 FROM concept_edges WHERE verification <> 'seed')
  OR EXISTS(SELECT 1 FROM concept_sources)
  OR EXISTS(SELECT 1 FROM thread_concepts)
  OR EXISTS(SELECT 1 FROM chats WHERE concept_id IS NOT NULL) AS has_user_data;
