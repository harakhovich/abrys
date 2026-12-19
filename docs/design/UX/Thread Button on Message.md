---
title: "Thread Button on Message"
tags: [abrys, ux, threads]
status: accepted
related: ["[[Thread Panel (Slack-style)]]", "[[Thread Model]]", "[[Closing a Thread and Summary]]"]
updated: 2026-11-27
---
# Thread Button on Message

`💬 N` button at the bottom-right of a message (and in the material viewer margins) when the message has ≥ 1 thread.
- **N** — number of threads (excluding `archived`); **dot •** `--unread` — has unread replies; on hover — "3 threads · 2 new replies · last at 10:51".
- N = 1 → click opens the thread. N ≥ 2 → right panel shows the hub of that message's threads (not a popover):
```
┌ All threads (3)                              [+] [×] ┐
│ "ℤ/nℤ" •                                   ⋯ │
│   summary, if thread is closed                        │
│   Replies: 4 · 10:42                                  │
│ "Why is 6 not prime?"                      ⋯ │
│   Replies: 2 · 10:47                                  │
└────────────────────────────────────────────────────┘
```
- List is a card with thin border and row dividers, like ChatGPT settings lists: row spans full width, background highlights on hover/focus, actions appear on the right.
- Row: title/fragment (≤ 80 chars), closed-thread summary (2 lines), reply count and last activity. "open/closed" statuses are not shown as text. Unread replies are indicated by a round dot next to the title (shared `UnreadDot` component); opening the thread clears it.
- `⋯` in a row opens a native menu (desktop) / standard select (browser demo) with "Delete". Deletion asks for confirmation, removes the sub-chat, its nested threads, and related Merge summaries from the main chat.
- Clicking a row opens the thread in the same panel; "back" returns to the hub; `+` in the header creates a new thread on the same message (icon-only, like creating a new chat in ChatGPT; label via aria-label/tooltip).
- Data: `threadsRepo.listByAnchorMessage`, `countByAnchorMessages` ([[Schema — Chats, Threads, Messages]]).

---
Related: [[Thread Panel (Slack-style)]] · [[Thread Model]] · [[Closing a Thread and Summary]] · ↑ [[Home]]
