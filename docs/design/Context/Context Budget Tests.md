---
title: "Context Budget Tests"
tags: [abrys, context, testing]
status: accepted
related: ["[[Context Manager]]", "[[Token Budgets by Model]]", "[[Testing Strategy]]"]
updated: 2026-10-30
---
# Context Budget Tests

`packages/core/test/context/*.test.ts` (`bun test`, `MockProvider`, fixed token-estimation function):
1. **Everything fits** → nothing dropped, `compacted=false`.
2. **Excess sources** → lowest-score sources dropped whole; other layers untouched.
3. **Long chat** → old turns replaced by a single summary; summary range equals exactly the dropped messages; last 6 intact.
4. **Huge task condition** (pinned) + tiny window → `ContextTooSmallError`, not silent trimming.
5. **Message larger than entire budget** (unpinned, old) → goes into a summary whole, never cut mid-message.
6. **Boundary**: total == budget is allowed; budget + 1 → next dropping step.
7. **Output reserve**: `maxOutputTokens` changed → input budget decreased by exactly that delta.
8. **Stable prefix**: two requests in two threads anchored to the same message — first K messages are byte-identical.
9. **Snapshot**: `context_snapshots.layers_json` lists every included item and every dropping reason.
10. **Reasoning model** with tiny `maxOutputTokens` — reserve honoured, temperature not forwarded.
11. **Without an embedding provider** → FTS-only search, snapshot annotated accordingly.
12. **Empty `known_gaps`** → section absent from the system prompt (snapshot test).

---
Related: [[Context Manager]] · [[Token Budgets by Model]] · [[Testing Strategy]] · ↑ [[Home]]
