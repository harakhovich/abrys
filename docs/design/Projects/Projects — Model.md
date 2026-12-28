---
title: "Projects — Model"
tags: [abrys, projects]
status: accepted
related: ["[[US-9 Projects]]", "[[Project Page]]", "[[Project Memory]]", "[[Schema — Projects and Memory]]", "[[ADR-016 Projects like in ChatGPT]]"]
updated: 2026-12-28
---
# Projects — Model

A **project** groups materials and chats under one name. Chats without a project appear in a general list.

| Part | Where in context | Rules |
|---|---|---|
| Project context | pinned instructions item, only when `context_enabled` | stored in `projects.instructions`; history in `project_instructions_history`; separate from memory; disabled by default |
| Materials | via search (layer 6) | [[Materials — Import and Indexing]] |
| Chats | — | `chats.project_id` selects the project for material search. |
| Models | — | `model_overrides_json` ([[Provider Registry and Model Selection]]) |
`moveChat` checks that the chat and the destination project exist. It rejects an archived destination and preserves the chat history and model.

---
Related: [[US-9 Projects]] · [[Project Page]] · [[Project Memory]] · [[Schema — Projects and Memory]] · [[ADR-016 Projects like in ChatGPT]] · ↑ [[Home]]
