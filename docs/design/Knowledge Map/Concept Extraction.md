---
title: "Concept Extraction"
tags: [abrys, map, llm]
status: accepted
related: ["[[Map Extraction Prompt]]", "[[ADR-010 Unverified AI Concepts]]", "[[Schema — Knowledge Map]]"]
updated: 2026-10-30
---
# Concept Extraction

- Triggered manually via "Extract concepts" on a document (SHOULD: suggestion after import). Batches of 8 chunks, [[Map Extraction Prompt]], `temperature=0`, `responseFormat='json'`.
- Zod validation; invalid JSON → 1 retry with error text → skip batch (log).
- **Merge (`merge.ts`)**: slug normalization (lowercase, transliteration of Cyrillic/diacritics, `-`); slug/alias match with existing → merge (add `concept_sources`); otherwise, if embeddings available, cosine(label+definition) > 0.92 → "Merge?" candidate in UI; otherwise new `unverified` node in map `extracted:<document_id>` (or in the selected map). Edges are always `unverified`, `confidence` from the reply; edges with confidence < 0.4 are dropped.
- User: "Confirm" → `verified`; "Reject" → `rejected` (hidden, not suggested again); "Merge with…" → transfer edges/sources, delete duplicate.

---
Related: [[Map Extraction Prompt]] · [[ADR-010 Unverified AI Concepts]] · [[Schema — Knowledge Map]] · ↑ [[Home]]
