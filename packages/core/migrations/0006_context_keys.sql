CREATE UNIQUE INDEX idx_messages_service_key
ON messages(thread_id, kind, json_extract(metadata_json, '$.key'))
WHERE kind <> 'dialogue' AND deleted_at IS NULL;
