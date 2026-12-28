---
title: "Project Memory"
tags: [abrys, projects, memory, compaction]
status: accepted
related: ["[[Projects — Model]]", "[[Memory Tab]]", "[[Compaction]]", "[[Schema — Projects and Memory]]"]
updated: 2026-12-19
---
# Project Memory

Migration 13 retires the transcript extractor and the `extractMemory`, `confirmMemory`, and `listMemory` APIs.
Abrys no longer sends legacy entries to a model. It does not scan old chats to reconstruct them.

If the old table contains entries, the upgrade needs confirmation. Cancellation leaves the database unchanged.
Approval removes the entries and the table. The upgrade preserves chats, materials, and the project instructions history.
Older request diagnostics can still refer to a memory layer. They do not supply text to a new request.

---
Related: [[Projects — Model]] · [[Memory Tab]] · [[Compaction]] · [[Schema — Projects and Memory]] · ↑ [[Home]]
