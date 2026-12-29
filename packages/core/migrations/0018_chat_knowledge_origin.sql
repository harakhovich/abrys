ALTER TABLE chats ADD COLUMN knowledge_origin_json TEXT CHECK (knowledge_origin_json IS NULL OR (json_valid(knowledge_origin_json) AND json_type(knowledge_origin_json) = 'object'));
