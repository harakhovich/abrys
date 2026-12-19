---
title: "Tutor System Prompt"
tags: [abrys, prompts]
status: accepted
related: ["[[Final Turn Template]]", "[[Mission and Principles]]"]
updated: 2026-10-31
---
# Tutor System Prompt

Per user decision on 2026-10-31 the base prompt is reduced to a minimum. Implementation: `packages/core/src/prompts/tutor.ts`, `renderTutorSystemPrompt()`.

```text
Answer the user's request directly and in their language. Ask clarifying questions only when necessary; do not suggest next steps unless asked.
```

This same base prompt is used in the main chat and threads. Delivery profile, Socratic level, goals, known gaps and formatting contract are not automatically appended. There are no mandatory questions, no prohibition on giving the solution, and no 250-word limit. Language follows the user's message.

Additional prompt capabilities are introduced separately on explicit user request. Selected fragment context and explicitly chosen thread actions are described in [[Final Turn Template]] and [[Thread Type Instructions]].

Project memory remains a separate layer [[Context Manager]]. Project instructions are disabled per user decision: old DB values are not injected into the request. Conversation history is also passed to the model, so a new chat is better for verifying new base behavior.

Background prompts for summary, title and compaction live separately in `prompts/tasks.ts`; their shortened formatting contract is not added to the regular chat.

Check: `packages/core/test/prompts/prompts.test.ts` verifies outgoing provider messages across three locales with maximum Socratic level: system contains only the minimal prompt, a regular user message is passed without wrapping.

---
Related: [[Final Turn Template]] · [[Mission and Principles]] · ↑ [[Home]]
