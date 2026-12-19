---
title: "Project Memory"
tags: [abrys, projects, memory, compaction]
status: accepted
related: ["[[Projects — Model]]", "[[Memory Tab]]", "[[Compaction]]", "[[Schema — Projects and Memory]]"]
updated: 2026-12-19
---
# Project Memory

Short facts visible to all chats in a project. An item has a kind (`goal`, `preference`, `fact`, `covered`), content of at most 300 characters, and a status (`suggested`, `active`, `archived`).

- **Extraction**: the Memory tab accepts a transcript and calls `extractMemory`, which pulls sentences of the form “Remember that …”. Results are stored as `suggested`.
- **Confirmation**: a suggested item becomes `active` when the user chooses **Keep**. Only active items enter the context.
- **Context**: active items form the `memory` layer. Pinned items are never evicted; the rest is trimmed by the layer budget.
- **Display**: [[Memory Tab]]. The list has no archive, pin action, manual item form, or merge flow.

---
Related: [[Projects — Model]] · [[Memory Tab]] · [[Compaction]] · [[Schema — Projects and Memory]] · ↑ [[Home]]
