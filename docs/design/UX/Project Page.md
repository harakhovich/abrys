---
title: "Project Page"
tags: [abrys, ux, projects]
status: accepted
related: ["[[US-9 Projects]]", "[[Materials Tab]]", "[[Memory Tab]]", "[[Schema — Projects and Memory]]", "[[ADR-016 Projects like in ChatGPT]]"]
updated: 2026-12-28
---
# Project Page

Per user decision on 2026-10-31, a project is created with a name only. Icons, color, and instructions were removed from the create UI. Previously saved instructions are not added to model requests until a user enables them in the Context dialog.

- The header shows the name, Context, Memory, and a native "⋯" menu with rename and delete. The browser demo uses a standard action list. Deletion requires separate confirmation and removes the project's chats and materials.
- Select Memory to inspect [[Project Memory]] for this project. Open [[Settings Window|Settings]] to inspect application memory.
- The Context button opens a native `Modal` with a labeled textarea, a `Switch`, and Save and Cancel. The field starts empty and the switch starts off. Save stores the text and switch state. Cancel and Escape discard the draft and restore focus to the button. A failed save keeps the draft.
- New-question field uses the shared chat composer: auto-growing textarea, Enter/Shift+Enter, round send button, and inline model picker. The first sent question creates the chat.
- "Chats" tab opens by default: name, date, rename/delete/move actions. "Add chat" moves an existing chat into the project while preserving history and model choice. A chat can be moved back to the general list.
- Open [[Materials Tab|Materials]] to import or read a document.
- Project model is chosen in the page's composer and inherited by chats until a chat sets its own override.
- Projects are accessible via the **New project** nav item when no projects exist, or via `+` in the sidebar when projects exist. Each sidebar project row has a `⋯` menu with rename and delete. The project chat list expands with an arrow.

Materials open in the shared reader with PDF.js. OCR is not implemented.

---
Related: [[US-9 Projects]] · [[Materials Tab]] · [[Memory Tab]] · [[Schema — Projects and Memory]] · [[ADR-016 Projects like in ChatGPT]] · ↑ [[Home]]
