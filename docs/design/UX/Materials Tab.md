---
title: "Materials Tab"
tags: [abrys, ux, materials]
status: accepted
related: ["[[US-1 Project Materials]]", "[[Materials — Import and Indexing]]", "[[File Storage]]", "[[Project Reader]]"]
updated: 2026-12-19
---
# Materials Tab

The tab has one drop zone that also opens the system file picker. It accepts PDF, Markdown, TXT, and images, multiple files at once. A file error does not stop the next import. The list shows each material with its title, author when available, indexing status, and a row action menu.

- **Row menu**: open the reader, rename, reindex, and delete. Delete asks for confirmation when the material has conversations or discussions and offers undo.
- **Statuses**: queued, parsing, chunking, embedding, ready, error, and `needs_ocr`. Progress is shown while a file is processed.
- **Reader**: PDF, Markdown, TXT, and images open in the shared reader with search, zoom, rotation, selection, and document discussions. See [[Project Reader]].
- **Deduplication**: identical bytes in the same project return the existing material.
- **Privacy**: files are parsed and stored locally. Embeddings, when configured, send text to the user's provider.

The current screen has no URL field, note form, filter bar, or separate “From chats” list. Those are not shipped.

---
Related: [[US-1 Project Materials]] · [[Materials — Import and Indexing]] · [[File Storage]] · [[Project Reader]] · ↑ [[Home]]
