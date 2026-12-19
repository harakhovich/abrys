---
title: "US-2 Tutor Dialogue"
tags: [abrys, story, chat]
status: accepted
related: ["[[Main Chat]]", "[[Tutor System Prompt]]", "[[Send, Stream, Stop]]"]
updated: 2026-10-30
---
# US-2 Tutor Dialogue

**As** a learner, **I** ask a question in chat and get a streamed answer with citations, formulas, and charts in a polished UI ([[Main Chat]]).

**Acceptance criteria**
- AC1: first token ≤ 3 s (cloud), excluding queue/429.
- AC2: rendering per [[US-12 Rich Rendering]]; a block error does not break the message.
- AC3: "Stop" ≤ 300 ms; partial answer is preserved (`stopped`).
- AC4: at Socratic level ≥ 2, a "solve this problem" request starts with a guiding question.
- AC5: message actions: copy, regenerate, edit own message (creates a new dialogue-branch version), "Reply in thread", "Branch to new chat", "Remember" ([[Message Actions]]).

---
Related: [[Main Chat]] · [[Tutor System Prompt]] · [[Send, Stream, Stop]] · ↑ [[Home]]
