---
title: "Schema — Knowledge Map"
tags: [abrys, data-model, map]
status: accepted
related: ["[[DB Schema — Overview]]", "[[Map Edge Types]]", "[[Concept Extraction]]"]
updated: 2026-10-30
---
# Schema — Knowledge Map

```sql
-- 0001_init.sql (5/8)
CREATE TABLE concept_maps (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, domain TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('seed','user','extracted')),
  seed_version INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE concepts (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL REFERENCES concept_maps(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  label_json TEXT NOT NULL,                  -- {"ru":"…","en":"…","cs":"…"}
  definition_json TEXT NOT NULL DEFAULT '{}',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  field TEXT,                                -- 'number_theory' | 'algebra' | 'driving' | …
  verification TEXT NOT NULL CHECK (verification IN ('seed','verified','unverified','rejected')),
  origin_material_id TEXT REFERENCES materials(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (map_id, slug)
);
CREATE TABLE concept_edges (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL REFERENCES concept_maps(id) ON DELETE CASCADE,
  src_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  dst_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('generalizes','special_case_of','used_in','same_idea_as','prerequisite_of')),
  explanation_json TEXT NOT NULL DEFAULT '{}',
  verification TEXT NOT NULL CHECK (verification IN ('seed','verified','unverified','rejected')),
  confidence REAL,
  created_at TEXT NOT NULL,
  UNIQUE (src_id, dst_id, type),
  CHECK (src_id <> dst_id)
);
CREATE TABLE concept_sources (
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  PRIMARY KEY (concept_id, chunk_id)
);
```

---
Related: [[DB Schema — Overview]] · [[Map Edge Types]] · [[Concept Extraction]] · ↑ [[Home]]
