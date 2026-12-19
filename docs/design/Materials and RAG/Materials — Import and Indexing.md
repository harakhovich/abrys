---
title: "Materials — Import and Indexing"
tags: [abrys, materials, rag, ingest]
status: accepted
related: ["[[US-1 Project Materials]]", "[[Materials Tab]]", "[[File Storage]]", "[[Schema — Materials and Chunks]]", "[[RAG — Hybrid Search]]", "[[Knowledge Notes]]", "[[ADR-017 Materials by SHA-256 and Knowledge Notes]]", "[[Materials — Import and Indexing]]"]
updated: 2026-10-30
---
# Materials — Import and Indexing

The current implementation of reading, PDF indexing, and discussions is described in [[Project Reader]]. Tests live in `packages/core/test/materials/` and `apps/desktop/e2e/scenarios/reader.spec.ts`.

Pipeline `ingestMaterial(ctx, { projectId, source })` in `core/materials/ingest.ts`; each stage updates `materials.status/progress` (UI subscribed via TanStack Query + core event `materialProgress`).

```mermaid
flowchart LR
  A[file / URL] --> B[sha256 → blobs/] --> C{type}
  C -->|pdf| D[pdfjs: text by pages]
  C -->|md/txt| E[parse headings]
  C -->|url| F[fetch → strip tags → Markdown]
  C -->|image| G[needs_ocr]
  D & E & F --> H[pages] --> I[chunking] --> J[chunks + FTS5]
  J --> K{embedding available?}
  K -->|yes| L[batches of 64 → chunk_vectors] --> M[ready]
  K -->|no/offline| N[embed_queue; status=ready, embedded=0]
```

| Stage | Rules |
|---|---|
| Intake | `source = { kind:'file', name, bytes } \| { kind:'url', url }`; 200 MB limit; duplicate by `(project_id, sha256)` → return existing material |
| PDF | `pdfjs-dist` line by line; page without text → empty; if > 80% pages empty → `needs_ocr` |
| Markdown/text | UTF-8 (BOM/CP1251 heuristic); headings → `heading_path` |
| URL | only `http(s)`; 15 s timeout; 5 MB; simple tag stripping to Markdown, with the HTML stored as a blob |
| Images | stored, `needs_ocr` (OCR — LATER) |
| Chunking | ~450 tokens, 60 overlap; boundaries — paragraphs/headings; formulas `$$…$$` are not split; `token_count` estimated as `ceil(chars/3.5)` |
| Embeddings | active `embedding_space`; `kind:'passage'`; batch 64; retries as with provider; errors → `embed_queue` with backoff |
| Cancel | `AbortSignal` → `cancelled`, partial chunks are removed |
| Re-index | delete chunks/vectors → redo from “pages” stage (blob already present) |
| Delete | transaction: `chunk_vectors` → `chunks` → `pages` → `materials`; blob removed if no more references to `sha256` remain |
Switching the embedding model → new `embedding_space`, all materials go to `embed_queue`; until finished search is FTS-only for uncovered items.

---
Related: [[US-1 Project Materials]] · [[Materials Tab]] · [[File Storage]] · [[Schema — Materials and Chunks]] · [[RAG — Hybrid Search]] · [[Knowledge Notes]] · [[ADR-017 Materials by SHA-256 and Knowledge Notes]] · [[Materials — Import and Indexing]] · ↑ [[Home]]
