---
title: "Projects — Model"
tags: [abrys, projects]
status: accepted
related: ["[[US-9 Projects]]", "[[Project Page]]", "[[Project Memory]]", "[[Schema — Projects and Memory]]", "[[ADR-016 Projects like in ChatGPT]]"]
updated: 2026-10-31
---
# Projects — Model

***Project** = name + materials + project memory + chats; chats contain threads. Chats without a project live in a general list. Per user decision on 2026-10-31, instructions and project icons are not used in the UI.

| Part | Where in context | Rules |
|---|---|---|
| Instructions (legacy) | not included | columns and history retained for existing-DB compatibility |
| Materials | via search (layer 6) | [[Materials — Import and Indexing]] |
| Project Memory | layer 3 | [[Project Memory]] |
| Chats | — | `chats.project_id`; moving a chat between projects (changes search and memory for subsequent turns) |
| Models | — | `model_overrides_json` ([[Provider Registry and Model Selection]]) |
Implementation: `core/chats/chatService.ts` — `createProject`, `deleteProject` (cascade + blobs), `moveChat`; `db/repos/projectsRepo.ts` — read and rename. `moveChat` verifies the chat and the target non-archived project exist; chat history and model are preserved, memory and search for subsequent turns change.

---
Related: [[US-9 Projects]] · [[Project Page]] · [[Project Memory]] · [[Schema — Projects and Memory]] · [[ADR-016 Projects like in ChatGPT]] · ↑ [[Home]]
