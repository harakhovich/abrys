---
title: "RAG — Hybrid Search"
tags: [abrys, rag, search]
status: accepted
related: ["[[Materials — Import and Indexing]]", "[[Schema — FTS and Vectors]]", "[[Citations and Sources]]", "[[Context Manager]]", "[[ADR-003 SQLite, FTS5 and Vectors in TS]]"]
updated: 2026-10-30
---
# RAG — Hybrid Search

`hybridSearch(ctx, { query, projectId, k = 8, anchorText? })` in `core/search/hybrid.ts`:
1. **FTS5**: query → tokens (without FTS stop-words, each quoted, `OR`), `bm25(chunks_fts)` top 40, filtered by `project_id` (project materials + knowledge notes; for a chat outside a project — chat attachments).
2. **Vectors** (if active space exists and network is available for query embedding): `embed([query + anchorText], 'query')` → cosine over project cache `Float32Array[]` (loaded lazily from `chunk_vectors`, invalidated on ingest event) → top 40. Exact KNN: 50k chunks × 1536 ≈ 77M multiplications ≈ 30–60 ms — acceptable.
3. **RRF**: `score = Σ 1/(60 + rank)`; deduplicate neighboring chunks of the same material (merge if they overlap).
4. Return: `{ chunkId, materialId, title, kind, pageStart, pageEnd, text, score, sources: ['fts'|'vec'] }`.
Offline / without an embedding provider → FTS only (marked “search: words only” in “What the model saw”).
Tests on `HashEmbedding`: relevant chunk in top-3; FTS-only mode; project filter; dedup.

---
Related: [[Materials — Import and Indexing]] · [[Schema — FTS and Vectors]] · [[Citations and Sources]] · [[Context Manager]] · [[ADR-003 SQLite, FTS5 and Vectors in TS]] · ↑ [[Home]]
