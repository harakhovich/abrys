-- Book chats previously recorded their initial material title as a user title.
-- Recover only recognizable defaults and retain other custom names.
UPDATE chats AS c SET title_source='auto',
  title=(SELECT m.title FROM materials m WHERE m.id=c.source_material_id)
WHERE EXISTS (
  SELECT 1 FROM materials m
  WHERE m.id=c.source_material_id AND m.project_id=c.project_id
    AND (c.title=m.title OR c.title=m.source_filename
      OR (m.kind='pdf' AND lower(m.source_filename) LIKE '%.pdf'
          AND c.title=trim(substr(m.source_filename,1,length(m.source_filename)-4))))
);
