---
title: "Knowledge Notes"
tags: [abrys, compaction, materials, knowledge-notes]
status: accepted
related: ["[[Compaction]]", "[[US-11 Learning Without Documents]]", "[[Materials Tab]]", "[[Schema — Compaction and Knowledge Notes]]", "[[ADR-017 Materials by SHA-256 and Knowledge Notes]]"]
updated: 2026-10-30
---
# Knowledge Notes

Manual conversation-to-document generation is described in [[Two-stage conversation documents]]. The source is the transcript of the main chat and its side chats. A long document can be read in parts and continued after new messages.

Studying **without documents**: the chats themselves become sources.
- Created via compaction ([[Compaction]]) on chat close / “cool-down” (no activity for 30 min and ≥ 12 new messages since the last note) or via the “Save as note” button.
- Prompt `knowledge_note` (role `fast`): 150–400 words in Markdown: definitions, key statements, worked examples, open questions; LaTeX is preserved; links to source messages as `msg:<id>` (internal format, rendered as a chat link).
- Storage: `materials(kind='knowledge_note', origin_chat_id, covers_to_message_id)` + one `pages` row; then the shared pipeline (chunks, FTS, embeddings).
- Shown in the “Materials” tab in the “From chats” group (editable, deletable, excludable from search).
- Updates: a new note covers the next range; old notes are not rewritten.

---
Related: [[Compaction]] · [[US-11 Learning Without Documents]] · [[Materials Tab]] · [[Schema — Compaction and Knowledge Notes]] · [[ADR-017 Materials by SHA-256 and Knowledge Notes]] · ↑ [[Home]]
