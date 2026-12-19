---
title: "Citations and Sources"
tags: [abrys, rag, citations, ux]
status: accepted
related: ["[[RAG — Hybrid Search]]", "[[Message — Anatomy]]", "[[Formatting Contract]]"]
updated: 2026-10-30
---
# Citations and Sources

- Sources in the final user-turn are numbered `[S1]…[Sn]` with name and pages; [[Formatting Contract]] asks to cite as `[S2]`.
- After the reply `citations` = `[Sx]` found in the text → rows `citations(message_id, chunk_id, label, page)`; unused sources are not shown.
- UI: `[S2]` → chip “Algebra, p. 14” ([[Message — Anatomy]]); click opens the material viewer on that page with fragment highlight; a knowledge note opens the source chat. Sources for a reply are grouped in a collapsed Sources disclosure and expand on demand.
- Link to a non-existent `[S9]` → rendered as text + “source not found” badge.

---
Related: [[RAG — Hybrid Search]] · [[Message — Anatomy]] · [[Formatting Contract]] · ↑ [[Home]]
