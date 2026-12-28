---
title: "Context Indicator"
tags: [abrys, ux, context]
status: accepted
related: ["[[Context Manager]]", "[[Token Budgets by Model]]", "[[Compaction]]", "[[ADR-018 Layered Context Manager with Budgets]]"]
updated: 2026-12-19
---
# Context Indicator

Above the input the UI shows **Tokens in chat: ≈ 1,234**, not a budget bar.

- The number covers the text of the active messages in the main conversation: user and tutor messages on the selected versions.
- A streaming answer is counted by its visible text without double counting saved content.
- Editing, switching versions, and regeneration recalculate the selected history. After reload the number matches the saved messages.
- It is a local `countTokens` estimate of raw message text. It excludes protocol overhead, system prompt, memory, documents, and the exact tokenizer behavior of a specific model.
- It is not a cost statistic.
- Labels and number formatting follow the interface language.

When memory entries do not fit, the answer shows **Memory omissions**. Open it to load the saved diagnostics from `context_snapshots`. The list shows the scope, revision, entry ID, token estimate, and reason. It never shows entry text. Older answers without the `memoryOmitted` flag have no disclosure.

---
Related: [[Context Manager]] · [[Token Budgets by Model]] · [[Compaction]] · [[ADR-018 Layered Context Manager with Budgets]] · ↑ [[Home]]
