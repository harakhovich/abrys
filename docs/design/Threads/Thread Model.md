---
title: "Thread Model"
tags: [abrys, threads, killer-feature]
status: accepted
related: ["[[US-3 Message Threads]]", "[[Schema — Chats, Threads, Messages]]", "[[Anchors]]", "[[Thread Context Assembly]]", "[[Closing a Thread and Summary]]", "[[ADR-007 Message Tree and Anchored Threads]]"]
updated: 2026-10-30
---
# Thread Model
> [!important] First version of standalone snapshots — 2026-11-10
> Per [[Unified History, Context & Compaction]] a branch receives a copy of the compressed context and the last X messages up to and including the clicked one. The source link remains a simple reference; the branch's own history must not depend on FK cascade of parent messages. Below is the former shared-prefix structure. New branches already have a standalone starting message; old branches receive the snapshot and detachment of cross-thread linkage on first access.

> [!info] Terms
> **Main chat** = thread with `kind='main'`. **Thread** = thread anchored on a message/fragment/book page. **Sub-thread** = thread anchored on a message inside another thread. See [[Glossary]].

- Messages form a **tree**: `parent_id` — previous message in context.
- A thread is created via `createThread({sessionId, anchor, kind, firstQuestion?})` in one transaction:
  - `anchor_type='message'` — click on message: `anchor_message_id`, `anchor_text` = first 500 chars of the message, `anchor_start/end = NULL`;
  - `anchor_type='fragment'` — selection: + `[anchor_start, anchor_end)` and `anchor_text` = fragment;
  - `anchor_type='document'` — selection in a book: `anchor_document_id`, `anchor_page`, `[start,end)`.
  - `parent_thread_id` = thread where the anchor message lives (for a book — main), `depth = parent.depth + 1`.
  - `fork_message_id` = anchor message; for a book anchor — last active message of parent thread (or NULL if empty).
  - First message of the thread: `parent_id = fork_message_id`.
- **Many threads per message**: no limit; each thread is independent, they share only the context prefix (beneficial for [[KV Prefix Cache]]).
- `title`: for `fragment`/`document` — fragment (≤ 80 chars), for `message` — first user question (filled on first send). Used in [[Thread Button on Message]] and breadcrumbs.
- `status`: `open` ↔ `closed` (panel hidden, button `💬 N` remains); `archived` — hidden from lists (“Delete thread” action = archived + confirmation).
- `reply_count`, `last_activity_at` updated on every thread message.
- Regeneration creates a sibling with `version_of`; threads anchored on an inactive version are visible when switching to it.
- Deleting a message does not cascade-delete threads (logical FK) — repo `deleteMessage` first archives its threads.

```mermaid
flowchart TB
  subgraph main["Main chat (main)"]
    m1[U: What is a residue ring?] --> m2[A: … ℤ/nℤ …] --> m3[U: …] --> m4[A: …]
  end
  m2 -. "fragment “ℤ/nℤ”" .-> t1
  m2 -. "message (click)" .-> t2
  subgraph t1["Thread 1 (fragment)"]
    a1[U: why not a field?] --> a2[A: …]
  end
  subgraph t2["Thread 2 (message)"]
    b1[U: clock example?] --> b2[A: …]
  end
  a2 -. "fragment “invertible”" .-> t3
  subgraph t3["Sub-thread (depth 2)"]
    c1[U: …] --> c2[A: …]
  end
```
Context of `Thread 1` = m1, m2 (+ fragment) — without m3, m4, without `Thread 2` ([[Thread Context Assembly]]).

---
Related: [[US-3 Message Threads]] · [[Schema — Chats, Threads, Messages]] · [[Anchors]] · [[Thread Context Assembly]] · [[Closing a Thread and Summary]] · [[ADR-007 Message Tree and Anchored Threads]] · ↑ [[Home]]
