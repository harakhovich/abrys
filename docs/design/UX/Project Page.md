---
title: "Project Page"
tags: [abrys, ux, projects]
status: accepted
related: ["[[US-9 Projects]]", "[[Materials Tab]]", "[[Memory Tab]]", "[[Schema — Projects and Memory]]", "[[ADR-016 Projects like in ChatGPT]]"]
updated: 2026-10-31
---
# Project Page

Per user decision on 2026-10-31, a project is created with a name only. Icons, color, and instructions were removed from the UI; previously saved instructions are not added to model requests.

- Header: name and native "⋯" menu with rename and delete. Browser demo uses a standard action list. Deletion requires separate confirmation and cascade-deletes the project's chats and materials.
- New-question field uses the shared chat composer: auto-growing textarea, Enter/Shift+Enter, round send button, and inline model picker. The first sent question creates the chat.
- "Chats" tab opens by default: name, date, rename/delete/move actions. "Add chat" moves an existing chat into the project while preserving history and model choice. A chat can be moved back to the general list.
- The [[Materials Tab|Materials]] and [[Memory Tab|Memory]] tabs reuse the existing import and memory core.
- Project model is chosen in the page's composer and inherited by chats until a chat sets its own override.
- Projects are accessible via `+` in the sidebar; the project chat list expands with an arrow.

Materials open in the shared reader with PDF.js. OCR is not implemented.

---
Related: [[US-9 Projects]] · [[Materials Tab]] · [[Memory Tab]] · [[Schema — Projects and Memory]] · [[ADR-016 Projects like in ChatGPT]] · ↑ [[Home]]
