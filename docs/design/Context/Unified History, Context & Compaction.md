---
title: "Unified History, Context & Compaction"
tags: [abrys, architecture, context, compaction, threads]
status: accepted
related: ["[[Compaction]]", "[[Schema — Compaction and Knowledge Notes]]", "[[ADR-019 Compaction Replaces Instead of Deleting]]"]
updated: 2026-11-10
---
# Unified History, Context & Compaction

Target architecture after user clarification: **compact context and sub-chat messages are stored as separate records in the shared messages history**. The earlier proposal to use chat_summaries / thread_context_entries as the primary store is cancelled. The current behavior is covered by tests in `packages/core/test/context/`.

## Unified History and Record Type

A thread's history is an ordered sequence of records in a single `messages` table. Each record has separate **kind** (purpose) and **role** (LLM-side role). The UI picks a component by kind; the assistant role alone does not mean "show this as a normal AI reply".

| kind | role | Content | UI | LLM |
| --- | --- | --- | --- | --- |
| `dialogue` | user / assistant | Real user or AI turn | Ordinary shared message components | Original role, if the turn is in the chosen context |
| `compact_context` | assistant | Compressed context for an old prefix or a sub-chat's starting context; provenance in metadata.origin | Hidden; branch source via existing preview | Replaces the covered prefix or supplies a branch's starting context |
| `branch_merge` | assistant | Selected sub-chat summary merged into the main chat | Centred line with inline expansion | Sent at its position, or absorbed by a later compaction |

All records live in one history. The technical summary is hidden in the UI but accessible to core. For branch_merge we preserve the previously agreed centred inline-expand treatment — a distinct record kind, not an ordinary AI bubble.

`threads.summary` may remain a short description of the branch. It is not a new history message and is not auto-injected into requests. `context_snapshots` remains a separate diagnostic of request composition and budgets: it is not part of the conversation nor a source of model memory.

```mermaid
flowchart TB
  M[(messages: dialogue / compact_context / branch_merge)] --> U[UI projection by kind]
  M --> C[Select compact context & tail]
  C --> A[assembleContext: budget & serialization]
  A --> L[LLMProvider.chat]
  A --> S[(context_snapshots: diagnostics)]
  L --> M
```

## Fields and Ordering

We reuse the existing id, thread_id, role, content, parent_id, status, is_active_version and version fields. A new migration adds:

- `kind`, defaulting to dialogue for existing rows.
- `metadata_json` with a format version and kind-specific data: source, selection highlight, coverage boundary for compaction, source-context revision.
- Stable `history_seq` within a thread; allocated by an SQLite trigger as MAX(history_seq)+1 atomically on insert. Index on thread_id/history_seq and kind queries. Order is independent of coinciding timestamps.
- On a thread: `context_revision` — a local revision to check freshness of compact context. Edits, exclusions, version switches, and merge deletions/changes invalidate that thread's technical compaction. A starting context with origin=branch stays valid, since it freezes the parent snapshot irrespective of later turns. Adding an ordinary replica does not invalidate the old prefix summary.

`parent_id` continues to define the chosen **dialogue-replica** path, not the chain of all technical records. Technical messages have parent_id=NULL; coverage bounds and source are simple logical links in metadata. A new user turn refers to the last own dialogue replica, not the last service record.

Consequently, lastActiveMessage, reply counts, first-question picking, editing, regeneration, descendant traversal, and streaming-state restoration must all be kind-aware. Do not just add hidden rows and leave old SELECTs unfiltered: technical context would otherwise appear as the "latest AI reply".

history_seq orders records and events but does not replace version-path checks. The chosen summary must cover the prefix of the considered history version specifically.

## Compact Message Format

```json
{
  "id": "c90",
  "threadId": "main",
  "kind": "compact_context",
  "role": "assistant",
  "content": "Compressed conversation history: …",
  "metadata": {
    "schemaVersion": 1,
    "origin": "compaction",
    "coveredThroughMessageId": "m90",
    "coveredThroughHistorySeq": 90,
    "contextRevision": 0
  }
}
```

content holds ready-to-send context text for the LLM. Metadata decides what it replaces. It is important to distinguish **when the summary was saved** from **how far it covers**: c90 may be written after m100 but replace only history up to m90.

The summary is a cumulative view of the prefix, including the previously active initial compact_context and any Merges in the covered range. The chosen summary always contains the initial conditions and branch focus; focus/required formulas are injected verbatim during formatting and not entrusted to the model's free paraphrase. Pinned messages from the covered prefix are sent additionally verbatim; they are not absorbed by the summary.

## Choosing History for the LLM

User rule formalised:

1. Determine the thread, the chosen dialogue-replica path, and the current request boundary.
2. Find the **latest ready and current compact_context** covering an admissible prefix of that path. For an earlier anchor you must not use a summary that includes later messages.
3. If it exists: send **this context + still-uncovered history records + the current question**. Don't resend an already-covered starting context or branch_merge.
4. If no compact message exists: send **all eligible history of dialogue and explicit branch_merge in this thread**. Hidden old/stale compact_context is not treated as ordinary replies. A sub-chat needs a ready starting context — if it is still being prepared or migrated from the old format, finish the preparation before sending; don't dispatch a question without its source context.
5. Respect pinned data and the shared token budget via assembleContext. System holds tutor rules; technical context messages go as assistant. The current question is appended exactly once.

"If there is no summary — send everything" means the eligible history for the current thread/path: no neighbouring branches, no inactive versions, no unfinished service messages, no empty streaming placeholder. An interrupted but non-empty dialogue reply is fine; an errored reply and a service message in "preparing" are not mixed in as ready data.

```text
Stored:
  m1 … m90 m91 … m100 c90 m101
  c90 covers only m1…m90

UI:
  m1 … m90 m91 … m100 m101

LLM:
  system + assistant(c90) + m91 … m100 + m101
```

The boundary follows coveredThrough, not "every record created after c90". Otherwise a summary prepared after m100 would make m91…m100 disappear. If a summary covers only up to m80, send it plus m81… — a summary being "current" does not imply it already spans the whole conversation.

## Compacting a Long Chat

Originals remain in the shared history and keep rendering. When context stops fitting or approaches the budget, the `fast` role creates a new compact_context message: a brief history of the old slice, leaving the last X turns verbatim.

A current previous summary and the still-uncovered old slice feed the next one. A single suitable checkpoint is chosen for a request — not every accumulated compact_context. Old service records remain hidden; they may be reused for an earlier anchor if they match the required path and revision.

- Network preparation runs outside the DB transaction. Publishing the finished record and revision/coverage checks happen in a short transaction.
- Concurrency: one preparation key per thread / revision / boundary / format-version prevents duplicates; a concurrent call reuses the finished message.
- A summary preserves the task, definitions, notation, essential conclusions, and open questions, distinguishing user assertions from AI replies. Truncating the first 280/500 chars does not count as compaction.
- On failure: use a suitable ready summary or the originals if they fit; otherwise the request awaits a retry and gets a clear error — neither the source messages nor the just-typed question are lost.
- Size is computed on the final request (including instructions, section labels, pinned items, and output reserve). Required elements are never silently cut.
- Editing/deleting prefix content bumps the revision of only its own thread. The next summary is built from the current context; the old compact_context is excluded. Existing independent sub-chats are not recomputed.

## Sub-Chat Starting Message

No separate kind for a starting context is introduced — it is the same `compact_context` with `metadata.origin=branch`, a source link, and a selection. It covers an empty prefix of its own history (`coveredThroughMessageId=null`, initial boundary) yet carries a copy of parent context. Hence this first hidden message can be selected as the source context before its own later compaction. Ordinary compaction has `metadata.origin=compaction` and its boundary refers to the thread's own turns.

A sub-chat starts history with an **initial compact_context in the same messages table**, followed by its own dialogue turns.

When a sub-chat is opened from a message, core copies up to five of the parent conversation's latest records up to and including the anchor. Records are verbatim with author tags inside a `PARENT CONVERSATION HISTORY` block. The block is sent as a separate `user`-role message. A system message identifies it as factual context; the current question rides last, also `user`. A snapshot also stores the exact highlight and pinned conditions. For an anchor with no highlight, the focus is the whole message.

We take available history along the path to the anchor. Merge records can count among the five by their position in history. Later messages and the parent's compressed history do not enter the block. The snapshot is ready right after writing to SQLite. On first access to a legacy snapshot, core uses up to five messages from already-stored originals and no longer requests a parent-history summary.

If all five do not fit, assembly skips whole unpinned turns by budget, favouring the freshest suitable ones. An anchor highlight or a full anchor-message and any pinned conditions are carried verbatim.

After preparation the ready context is independent of the source. The first own dialogue turn has parent_id=NULL; onward, only this sub-chat's turns chain each other. When its own history compacts later, the summary covers only this thread's turns. The starting context persists as a separate verbatim block with highlight and pinned conditions.

```text
Sub-chat history in DB:
  initial compact_context → user → assistant → user → …

UI:
  user → assistant → user → …

LLM before its own compaction:
  system → assistant(initial compact_context) → user → assistant → user

LLM after its own compaction:
  system → assistant(compact_context) → uncovered turns → current user
```

Arrows here show read order, not a mandatory FK parent_id for every record kind.

## Bringing Content Back: Merge

On an explicit user action a branch_merge with role=assistant is saved to the **main-chat history**: text of chosen insights and simple links to sub-chat/messages. This is an independent copy — further edits in the sub-chat do not rewrite it.

The UI shows this record as a compact line **centred in the feed**, expandable in place. Inside: the summary (shared MarkdownRenderer), source, and a "remove merge" action. No modal, no ordinary AI bubble. Same tokens & type scale; disclosure is accessible via aria-expanded/aria-controls, keyboard, reduced-motion, and i18n (ru/en/cs).

Until covered by compact context, the Merge's text is sent to the LLM at its history position. Once covered it stays in the UI but is not resent separately. Expanding/collapsing does not affect context. Deleting the merge bumps the main-chat revision, invalidating any summary that contained it.

Existing sub-chats keep their own context copies. A new branch inherits a Merge only if it sits before its anchor.

## UI & Core Functions

ChatConversation/ChatMessage and the shared renderer underpin both the main feed and the sidebar panel. Core yields a typed, filtered history; the UI routes dialogue to an ordinary message, branch_merge to the centred inline component, and simply does not render compact_context. Hidden records do not affect reply counters, unread badges, or parent selection for new turns.

Provider-agnostic assembly stays single code path: buildTurnContext selects records, assembleContext governs budgets and invokes the unified compaction, a serializer preserves roles & provenance labels for cited history. All operations are core functions taking CoreCtx — no DI container, no separate store, no universal context database.

## Compatibility & Migration

- SQLite and SqlDriver stay. Structured metadata lives as JSON in a message row — no separate document store.
- New migrations only; original 0001_init.sql is not mutated. Old messages get kind=dialogue; indices/constraints and stable ordering are introduced compatibly.
- Existing chat_summaries do not become a second source of truth. Old truncations are not returned as a valid compact_context; new records are created as needed. The legacy table may stay for transition.
- An SQL migration never calls the LLM. Old branches get a copy of the available source context through application code; a standalone initial compact_context is then created.
- At present parent_id has ON DELETE CASCADE and the first message of a legacy branch references the parent. Before physically deleting the source, persist the initial compact_context and sever the cross-thread link. Deactivation traversal is scoped to that thread.
- Deleting a source does not remove copies carried inside initial compact messages and branch_merge. In v1 deletion is logical: the turn vanishes from the feed and future context of the current thread but the row keeps path integrity. Physical erasure and sweeping of all copies is deferred.
- The topic catalogue is skipped. An outline/notes doc is a separate user document, not a technical compaction message.

## Checks

Validate via public operations: type tagging of legacy turns post-migration; hiding technical messages in the UI; selecting exactly one current summary plus all uncovered turns; no tail loss on late-save; no duplicate seed/Merge post-coverage; correct legacy-anchor boundary; preservation of authors, highlights, and pinned; counters/last-answer consider dialogue only; recovery from an interrupted preparation; local invalidation while a detached sub-chat stays intact post-parent-edit/delete. MockProvider validates the request contract; semantic quality is judged separately with pedagogical examples.

X (tail size) is read from CHAT_RECENT_MESSAGES (default 6, positive integer) and passed by the host in CoreCtx.config. The constraints are covered by `packages/core/test/context/history.test.ts` and `budget.test.ts`.

---
Related: [[Compaction]] · [[Schema — Compaction and Knowledge Notes]] · ↑ [[Home]]

Final-review note: compaction covers only the prefix before the last-X protected turns. A Merge sitting between the old and recent slice is inherited by a new sub-chat; parent task conditions carry over verbatim even after the branch compacts. Full source text is not duplicated in every fresh question. An "outline" creation form is separate from the message composer.
