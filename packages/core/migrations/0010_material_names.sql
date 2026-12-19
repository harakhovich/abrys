ALTER TABLE materials ADD COLUMN source_filename TEXT;
ALTER TABLE materials ADD COLUMN author TEXT;

-- Earlier imports stored the original filename as the display title.
UPDATE materials SET source_filename = title
WHERE (kind = 'pdf' AND lower(title) LIKE '%.pdf')
   OR (kind = 'markdown' AND (lower(title) LIKE '%.md' OR lower(title) LIKE '%.markdown'))
   OR (kind = 'text' AND lower(title) LIKE '%.txt');

UPDATE materials
SET title = trim(substr(title, 1, length(title) -
  CASE WHEN lower(title) LIKE '%.markdown' THEN 9
       WHEN lower(title) LIKE '%.md' THEN 3 ELSE 4 END))
WHERE source_filename IS NOT NULL
AND length(title) > CASE WHEN lower(title) LIKE '%.markdown' THEN 9
                         WHEN lower(title) LIKE '%.md' THEN 3 ELSE 4 END;
