---
title: "Projects — Model"
tags: [abrys, projects]
status: accepted
related: ["[[US-9 Projects]]", "[[Project Page]]", "[[Project Memory]]", "[[Schema — Projects and Memory]]", "[[ADR-016 Projects like in ChatGPT]]"]
updated: 2026-10-31
---
# Projects — Model

A **project** groups materials and chats under one name. Chats without a project appear in a general list.

| Part | Where in context | Rules |
|---|---|---|
| Instructions (legacy) | not included | columns and history retained for existing-DB compatibility |
| Materials | via search (layer 6) | [[Materials — Import and Indexing]] |
| Chats | — | `chats.project_id` selects the project for material search. |
| Models | — | `model_overrides_json` ([[Provider Registry and Model Selection]]) |
`moveChat` checks that the chat and the destination project exist. It rejects an archived destination and preserves the chat history and model.

---
Related: [[US-9 Projects]] · [[Project Page]] · [[Project Memory]] · [[Schema — Projects and Memory]] · [[ADR-016 Projects like in ChatGPT]] · ↑ [[Home]]
