---
title: "Context Manager"
tags: [abrys, context, algorithm, core]
status: accepted
related: ["[[Token Budgets by Model]]", "[[Compaction]]", "[[Thread Context Assembly]]", "[[Context Indicator]]", "[[Context Budget Tests]]", "[[ADR-018 Layered Context Manager with Budgets]]"]
updated: 2026-10-30
---
# Context Manager

`assembleContext(ctx, req)` — the **heart** of answer quality. Responsibilities: don't overwhelm the model; share knowledge inside the project; never hand the model a "cut-in-the-middle" context ([[ADR-018 Layered Context Manager with Budgets]]).

## Layers (prompt order — stable prefix first)

| # | Layer | Priority | Pinned (never evicted) | How it shrinks |
|---|---|---|---|---|
| 1 | System prompt + profile + [[Formatting Contract]] + `known_gaps` slot (empty) | P0 | ✔ | never |
| 2 | Tool and source instructions | P0 | ✔ | never |
| 3 | Memory (application entries, then current project entries) | P1 | read instruction ✔ | whole entries from the end of application memory, then project memory, reason `memory_overflow`; add an incomplete notice only when an entry is omitted |
| 4 | Summaries (chat compaction, summaries of closed threads on the path) | P1 | summary of the dropped range ✔ | neighbour-thread summaries — one each, from the end |
| 5 | Message path (main → anchor → thread) | P1 | **task condition**, pinned definitions (`messages.pinned_context`), thread anchor, **last N=6 turns** ✔ | older turns are **replaced by a summary** ([[Compaction]]), not silently deleted |
| 6 | Retrieved fragments (materials + knowledge notes) | P3 | — | dropped from the tail by relevance, at least 2 if they fit |
| 7 | Last user turn (fragment anchor, question, style tweak) | P0 | ✔ | never |
**Output reserve** = `params.maxOutputTokens` subtracted upfront.

## Algorithm
```
budget = inputBudget(model)                   # see Token Budgets by Model
items  = buildLayers(req)                      # each message/chunk/item is indivisible
used   = Σ tokens(pinned items)
if used > budget: throw ContextTooSmallError   # UI: "Pinned content doesn't fit: …" + suggest a model with a larger window / unpin
for layer in dropOrder = [6 retrieved (ascending score), 3 memory (application from the end, then project from the end), 4 neighbor summaries, 5 old turns]:
   while total(items) > budget and layer.hasDroppable():
      if layer == 5:
         block = oldestUnsummarizedBlock(path, excludePinned)      # ≥ 8 messages in a row
         summary = getOrCreateSummary(block)    # chat_summaries; created synchronously only when no ready summary exists
         replace(block, summary)                # summary message "[Summary of messages 1–34] …"
      else:
         drop(layer.lowestPriorityItem())       # always WHOLE
snapshot = { layers, dropped: [...reasons], compacted, usedTokens, memory: { scopes, revisions, complete } }
return { messages, snapshot }
```
**Invariants** (covered by [[Context Budget Tests]]):
1. The assembler keeps each message and source passage intact.
2. Pinned elements are always present; if they don't fit, an explicit error is thrown, not a silent trim.
3. Dropped old turns are always represented by a summary covering **exactly** the dropped range.
4. Total ≤ `budget`; output reserve untouched.
5. Layer order is immutable (prefix cache).
6. `context_snapshots` entry saved for every answer → "What the model saw" ([[Context Indicator]]).

## Knowledge Inside a Project
- New requests include layer 3 when active memory applies. Old snapshots may not include it.
- Search spans materials **and** knowledge notes from all chats in the project (cross-chat), labelled "from chat '…'".
- Summaries of closed threads in the current chat, anchored on messages along the path — layer 4.

Token counting: `estimateTokens(text) = ceil(chars / 3.5)` + 4 per message; safety factor 0.9 on the budget. Accurate tokenizer (o200k) — LATER.

---
Related: [[Token Budgets by Model]] · [[Compaction]] · [[Thread Context Assembly]] · [[Context Indicator]] · [[Context Budget Tests]] · [[ADR-018 Layered Context Manager with Budgets]] · ↑ [[Home]]
