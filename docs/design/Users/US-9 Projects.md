---
title: "US-9 Projects"
tags: [abrys, story, projects]
status: accepted
related: ["[[Project Page]]", "[[Schema — Projects and Memory]]", "[[Project Memory]]", "[[ADR-016 Projects like in ChatGPT]]"]
updated: 2026-10-31
---
# US-9 Projects

I create a project to use the same materials in several chats.

**Acceptance criteria**
- AC1: The project page shows the name, Chats, and Materials.
- AC2: A new chat can use relevant project materials. Legacy instructions stay out of the request.
- AC3: The upgrade preserves the database if the user declines removal of legacy entries. See [[Project Memory]].
- AC4: cross-chat knowledge search within a project (cross-chat retrieval) — via knowledge notes.
- AC5: a chat can be moved into/out of a project; chats outside projects live under "Chats".
- AC6: deleting a project requires confirmation; materials are deleted, blobs are removed when reference count drops to zero.

---
Related: [[Project Page]] · [[Schema — Projects and Memory]] · [[Project Memory]] · [[ADR-016 Projects like in ChatGPT]] · ↑ [[Home]]
