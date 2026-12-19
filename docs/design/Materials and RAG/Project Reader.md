---
title: "Project Reader"
tags: [abrys, materials, reader]
status: accepted
related: ["[[Materials — Import and Indexing]]", "[[File Storage]]", "[[RAG — Hybrid Search]]", "[[Thread Model]]"]
updated: 2026-12-19
---
# Project Reader

The reader is the shared document view for PDF, Markdown, TXT, and images. It uses PDF.js for page geometry and rendering, keeps reading state per material, and supports discussions anchored to a selection or page region.

## Document and chat tabs experiment

Open a material from the project Materials tab. After the first question, the book also appears alongside ordinary conversations in the project sidebar. Its entry opens the Chat tab of the reader. The reader offers Document and Chat tabs and retains the document position and conversation state across tab switches. Historical book conversations remain available through the Chat tab selector and their original links. See [DESIGN.md](../../../DESIGN.md#tabs-experiment-document-and-chat).

## Reading

Open a project and select the Materials tab. Drop files onto the upload area or activate the same area to open the operating system file chooser. Each material title opens the reader. Its row menu contains removal and reindexing. The expanded project in the sidebar also lists its books. PDF opens from the saved original. Markdown uses the chat renderer and its explicit TeX delimiters. TXT preserves plain text. The conversation document viewer remains separate. The library uses a descriptive embedded PDF title when available. If it is missing, a placeholder, or derived from the filename, the reader looks for a prominent heading in the first few lines of page one. Markdown uses an opening H1. The filename fallback removes the document extension and separates common filename delimiters and joined words. PDF authors come from embedded metadata. The sidebar shows the title on one line and reveals the full title on hover. The materials list shows the author on a separate line.

The desktop and browser screens share the reader. The platform adapter loads PDF.js 5.4.296 and its bundled worker on demand. The application stores each physical page, including empty ones, with UTF-16 run offsets, transforms and dimensions. A separate PDF instance renders only the visible pages and one neighbor on each side. The reader can open before indexing finishes. A failed rebuild leaves the previous page and chunk set intact. Reindex an older PDF from its original to refresh its display title and automatically named book chats.

Ctrl/Cmd+F is a local, literal, case-insensitive search. The results count occurrences. A PDF location includes physical page and relative offset. A text location also records the source offset. Zoom, rotation, panel and unsent question belong to the book.

## Evidence and discussion

Select text on one or two consecutive pages and choose Ask about selection. A selection also opens the discussion with Cmd/Ctrl-click. Any intersection with a rendered formula selects its original TeX. Select area captures only the rectangle from the underlying PDF canvas. The preview stays local. A model must have confirmed image support to send a crop. The image is a local PNG data URL in the draft and the saved thread anchor. No standalone temporary file is needed. The image is included on follow-up turns. The archive contains source files, snapshots, drafts and history, so handle it as private data.

Discussion marks render in a fixed-width column to the left of the document viewport. The document is clipped at the column boundary during horizontal scrolling. Marks follow their source passages or regions vertically and use the same theme-aware button treatment as message threads. A mark opens a single discussion in place. Several discussions at one selection open the same right-side chooser used for message threads. The reader header has an All threads button to open the full list anywhere in the book. Selecting a discussion from either list waits for its page to render and brings the saved text range or crop into view once. If the reader cannot verify the location, it opens the saved evidence with the page as a fallback when available. Back returns to the list the discussion was opened from. The list and the conversation header use the same actions menu and deletion confirmation as message threads.

The first send commits the independent thread, anchor and message pair together. A repeated first send with the same draft ID is idempotent. There is no parent chat or merge target. A discussion link survives removal of the material, including its selected quote or crop. Deleting the project also deletes its discussions. Reimporting identical bytes after removal creates a new material ID and leaves old references attached to their saved snapshots.

Discuss book creates an ordinary chat with one persistent source. The file title opens a native actions menu. Rename changes the display title, including for chats that still use the automatic book title. A custom file title persists through PDF reindexing. Delete is disabled in this menu. A moved chat cannot retrieve the original project’s book. All project, book and embedding-space restrictions precede result limits. Ordinary chats outside projects have no project retrieval. SQLite uses FTS5 with BM25. Browser mock uses a scoped LIKE fallback. Vector retrieval reads 128 rows per batch and retains 40 candidates before reciprocal rank fusion. The embedding queue restarts with a compatible provider. Cloud indexing sends text to that provider. A failed vector query falls back to lexical retrieval.

The model can request up to four calls per turn and up to three consecutive pages per read. The book tools are read_pages and search_document. When web search is enabled, the main book chat gives the model access to web search for current facts, independent verification, outside sources, and requests to search the web. The model uses book evidence for questions about the book. The answer identifies book citations and web sources separately. The model supplies page numbers or a query. Core resolves the project, ID and version again for each call. The tools do not move the reader. The model receives evidence as untrusted text and must separate quotations, author claims, inference and critique. Only supplied markers can become links. S0 refers to the selection, retrieved passages keep their original numbers through budget filtering, and tool results start at S100. A link reopens the source or shows the saved evidence if the original is gone. Ambiguous text never selects a guessed location.

Initial retrieval can supply up to six passages. A search_document call can return up to five passages and accepts a query of up to 300 characters. Each tool result is limited to 6,000 estimated tokens and the available input budget. Both tools share the four-call limit. After the budget is used, the model gets a final pass with tool calls disabled. The conversation shows progress while a document tool runs and while the model waits to produce the next text. Previously buffered text does not clear the progress indicator.

## Storage and boundaries

Migration 0009 rebuilds the thread constraint while preserving messages, citations, summaries, context snapshots and concept references. It separates reader state and durable source links from replaceable search chunks. Back up the database and application files before deploying. Roll back by restoring that pre-upgrade copy. Migration itself does no model work.

The reader and material operations live in packages/core/src/materials. They take the existing core context and run in headless tests. The desktop app binds the storage and provider implementations. The reader components use those operations, shared ThreadFrame, ChatConversation, ChatComposer, MarkdownRenderer, controls and localized labels. The platform PDF adapter owns PDF.js and the worker. There is no API server or mobile UI in this change.

Reader behavior is covered by `packages/core/test/materials/reader.test.ts` and `apps/desktop/e2e/scenarios/reader.spec.ts`.
