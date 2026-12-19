---
title: "ADR-016 Projects like in ChatGPT"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Projects — Model]]", "[[Project Page]]", "[[US-9 Projects]]"]
updated: 2026-10-30
---
# ADR-016 Projects like in ChatGPT

> [!note] ADR · status: accepted · 10-30-2026 · subject: Organization of studies

context
Learning is organized by topics (book, exam); the context needs to be divided between chats.

RESOLUTION
Project = instructions + materials + memory + chats; chats contain threads; chats outside projects are allowed.

Why
- A familiar model; the natural boundary between search and memory.

## Consequences and compromises
Moving a chat between projects changes the context of the following moves.

---
Related: [[Projects — Model]] · [[Project Page]] · [[US-9 Projects]] · ↑ [[Home]]
