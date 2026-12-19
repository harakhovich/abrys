---
title: "Thread Context Assembly"
tags: [abrys, threads, context, algorithm]
status: accepted
related: ["[[Thread Model]]", "[[KV Prefix Cache]]", "[[RAG — Hybrid Search]]", "[[Final Turn Template]]", "[[ADR-008 Volatile Context at the End]]"]
updated: 2026-10-30
---
# Thread Context Assembly
> [!important] Target assembly — 2026-11-10
> See [[Unified History, Context & Compaction]]: the saved parent snapshot is serialized as an assistant block with explicit authors, followed by the side chat's own history. The last X parent turns end with the clicked message. Conclusions from neighboring branches are not automatically mixed in; the topics catalog is skipped. Below is a historical sketch. The implemented assembly uses the starting compact_context, current own summary and uncovered tail per the new architectural note.

```
function assembleContext(threadId, userText, opts) -> { messages, cacheKey, sources }:
  thread  = repo.thread(threadId)
  session = repo.session(thread.session_id)
  profile = repo.profile()
  sys     = renderTutorSystemPrompt(profile, locale)          # stable within session

  # 1. Path root → leaf: ascend via parent_id from last active message of thread
  leaf = repo.lastActiveMessage(threadId) ?? thread.fork_message_id
  path = []
  for m = leaf; m != null; m = repo.message(m.parent_id): path.prepend(m)
  path = path.filter(m => m.status in ('complete','stopped'))
  # By construction path contains only ancestors: messages of other threads (incl. other
  # threads of the same message) and messages of the parent AFTER fork_message_id are excluded.

  # 2. Summaries of closed threads anchored on path messages (only summary ≤ 280,
  #    not their dialogues). opts.includeThreadSummaries = true by default; excluding current.
  summaries = opts.includeThreadSummaries
      ? repo.closedThreadSummariesAnchoredOn(path.ids, exclude = thread.id) : []

  # 3. Volatile part — only in the last user-turn (for prefix cache)
  focus = switch thread.anchor_type:
            'fragment' -> thread.anchor_text
            'document' -> thread.anchor_text + " (p. " + thread.anchor_page + ")"
            'message'  -> null       # message is already in path; instruction refers to "last reply"
  q       = userText + (focus ? "\n" + focus : "")
  sources = rag.retrieve(q, docFilter = session.document_id, k = 6, anchor = thread)
  mapCtx  = (thread.kind == 'where_else' or opts.newTopic) ? map.contextFor(thread, q) : null
  final   = renderTurn({ kind: thread.kind, anchorType: thread.anchor_type, focus,
                         styleOp: opts.styleOp, sources, mapCtx, summaries, userText })

  msgs = [ {system: sys} ] ++ path.map(toChatMessage) ++ [ {user: final} ]

  # 4. Budget: budget = contextWindow(model) - maxTokens - 256
  omitted = 0
  while countTokens(msgs) > budget:
     if sources.length > 2:  sources.pop(); final = renderTurn(...); continue
     if summaries.length > 0: summaries.pop(); final = renderTurn(...); continue
     if path.length > 4:     path.removeAt(2); omitted += 1; continue   # first 2 and last 2 remain
     final = truncateMiddle(final, budget - countTokens(msgs without final)); break
  if omitted > 0: insert after path[1] user message "[… {omitted} messages omitted …]"

  cacheKey = sha1(session.id + ":" + sha1(sys))
  return { messages: msgs, cacheKey, sources }
```

> [!important] Invariants (covered by tests in `packages/core/test/context/` and `packages/core/test/threads/`)
> 1. Thread context does not contain messages from other threads (including other threads of the same message) and messages of the parent after `fork_message_id`.
> 2. For any two threads of the same anchor message `messages[0 .. len(path)]` are byte-identical ([[KV Prefix Cache]]).
> 3. Fragment, sources, map, summaries and style operation are present only in the last message ([[ADR-008 Volatile Context at the End]]).
> 4. Sub-thread includes the path through the parent thread to its anchor (main → thread anchor → … → sub-thread anchor).
> 5. `countTokens` — estimate `ceil(chars/3.5)`; exact tokenizer — LATER.

---
Related: [[Thread Model]] · [[KV Prefix Cache]] · [[RAG — Hybrid Search]] · [[Final Turn Template]] · [[ADR-008 Volatile Context at the End]] · ↑ [[Home]]
