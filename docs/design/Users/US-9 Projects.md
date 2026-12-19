---
title: "US-9 Projects"
tags: [abrys, story, projects]
status: accepted
related: ["[[Project Page]]", "[[Schema — Projects and Memory]]", "[[Project Memory]]", "[[ADR-016 Projects like in ChatGPT]]"]
updated: 2026-10-31
---
# US-9 Projects

**As** P1, **I** create a project ("Number Theory", "Driving CZ") with materials, memory, and a set of chats **so that** all chats in the project share common context.

**Acceptance criteria**
- AC1: project = name, tabs "Chats", "Materials", "Memory". Instructions, icon, and color were removed per user decision on 2026-10-31.
- AC2: a new chat inside a project automatically gets the project's memory and relevant materials; legacy instructions are not included in the context ([[Context Manager]]).
- AC3: [[Project Memory]] is visible in the Memory tab. A pasted transcript can be scanned for “Remember that …” sentences; suggested items become active after **Keep**.
- AC4: cross-chat knowledge search within a project (cross-chat retrieval) — via knowledge notes.
- AC5: a chat can be moved into/out of a project; chats outside projects live under "Chats".
- AC6: deleting a project requires confirmation; materials are deleted, blobs are removed when reference count drops to zero.

---
Related: [[Project Page]] · [[Schema — Projects and Memory]] · [[Project Memory]] · [[ADR-016 Projects like in ChatGPT]] · ↑ [[Home]]
