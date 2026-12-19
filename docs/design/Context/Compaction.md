---
title: "Compaction"
tags: [abrys, context, compaction]
status: accepted
related: ["[[Context Manager]]", "[[Knowledge Notes]]", "[[Project Memory]]", "[[Schema — Compaction and Knowledge Notes]]", "[[ADR-019 Compaction Replaces Instead of Deleting]]"]
updated: 2026-10-30
---
# Compaction

> [!important] Architecture clarification — 2026-11-10
> See [[Unified History, Context & Compaction]]: per user clarification, compact context is stored as a separate hidden `compact_context` message in the shared `messages` table. The LLM receives the latest suitable compact message plus the uncovered tail; otherwise — all eligible history. Originals stay in the DB/UI. A Merge is also a `branch_merge` message rendered as a centred inline-expanding line. Below — a historical decomposition with a separate table. The implemented mechanism uses messages and local context revision per the new architecture note.

Three compaction outputs (`fast` role):

| Output | When | Result |
|---|---|---|
| **Rolling summary** of a chat/thread | path exceeds 85% of `softTarget`, or the context manager runs short of space | `chat_summaries(level=1)` over a block of ≥ 8 messages (leaving last N=6 and pinned); when more than 4 level-1 summaries — a level-2 summary |
| **Closed-thread summary** | closing a thread (≥ 2 messages) | `threads.summary` ≤ 280 chars ([[Closing a Thread and Summary]]) |
| **Knowledge note** + **memory items** | chat "cools down" / button | [[Knowledge Notes]], [[Project Memory]] (`suggested`) |

Rules ([[ADR-019 Compaction Replaces Instead of Deleting]]):
- Originals are **never deleted**; the summary only replaces them **in context**. In the message stream — a divider "⤓ Context compressed: N earlier messages replaced by a summary" with expand/collapse.
- The summary preserves verbatim: problem statements, definitions, formulas, adopted notation, user decisions, unresolved questions.
- Pinned messages (`pinned_context`) are excluded from the block.
- Compaction runs in the background (queue, one chat at a time); without network — deferred; without a `fast` model — uses `chat`.
- Idempotent: a block that already has a summary is not re-summarised; editing/deleting a message in that block marks the summary `superseded_by` and recreates it.

Compact prompt (`compact`, abbreviated):
```
Summarize messages {{from}}–{{to}} of a tutoring conversation for later context.
Keep VERBATIM: problem statements, definitions, formulas (LaTeX), notation, the learner's decisions, open questions.
Drop: greetings, repeated explanations. Max {{maxTokens}} tokens. Language: {{locale_name}}. Output Markdown only.
```

---
Related: [[Context Manager]] · [[Knowledge Notes]] · [[Project Memory]] · [[Schema — Compaction and Knowledge Notes]] · [[ADR-019 Compaction Replaces Instead of Deleting]] · ↑ [[Home]]
