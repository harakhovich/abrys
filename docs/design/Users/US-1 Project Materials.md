---
title: "US-1 Project Materials"
tags: [abrys, story, materials]
status: accepted
related: ["[[Materials Tab]]", "[[Materials — Import and Indexing]]", "[[File Storage]]", "[[Materials — Import and Indexing]]"]
updated: 2026-10-30
---
# US-1 Project Materials

**As** P1/P3, **I** upload PDF, Markdown, text, or images to the project's "Materials" tab **so that** the tutor can rely on them in all project chats.

**Acceptance criteria**
- AC1: formats: PDF, `.md`, `.txt`, images (PNG/JPEG — stored with status `needs_ocr`). Drag-and-drop and the same drop zone opens the file picker. URL import exists in core but is not exposed in the current Materials screen.
- AC2: files are stored locally, addressed by SHA-256 ([[File Storage]]); re-uploading the same file does not create a duplicate.
- AC3: each material shows status and progress: `queued → parsing → chunking → embedding → ready` (or `error` / `needs_ocr`); actions "Reindex", "Delete", "Open".
- AC4: PDF up to 500 pages; after indexing, search returns top-k fragments with a page reference ([[RAG — Hybrid Search]]).
- AC5: scan with no text layer → `needs_ocr` with an explanation, no crash.

---
Related: [[Materials Tab]] · [[Materials — Import and Indexing]] · [[File Storage]] · [[Materials — Import and Indexing]] · ↑ [[Home]]
