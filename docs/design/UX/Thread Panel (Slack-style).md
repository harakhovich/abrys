---
title: "Thread Panel (Slack-style)"
tags: [abrys, ux, threads, killer-feature]
status: accepted
related: ["[[US-3 Message Threads]]", "[[Thread Button on Message]]", "[[Thread Model]]", "[[Anchors]]", "[[Closing a Thread and Summary]]", "[[ADR-009 Slack-Style Threads]]"]
updated: 2026-11-27
---
# Thread Panel (Slack-style)

## How to open

| Action | Anchor | Type |
|---|---|---|
| Select text → quick gesture or right-click → "Discuss separately" in native menu | `fragment` | `custom` |
| ⌘-click (macOS) / Ctrl-click (Windows/Linux) without selection, drift < 4px | `message` | `custom` |
| ⋯ on message → native menu → "Discuss separately" | `message` | `custom` |
| Selection in material (viewer) | `document` | via button |
| Reply-count button on message | existing | — |

Selection does not show a floating HTML chip. On macOS Ctrl-click opens the native context menu. A plain click reads the message and does not open a thread. Links, buttons, and inputs keep their own behavior. Selection hints at the subject of the future question, not a ready-made question or context replacement. A formula is selected as a whole. After opening, focus moves to the question field; the question is not pre-filled. Opening a new thread shows an abbreviated quote of the message; the thread record is created only on first send. Thread creation is available only from the main chat: inside a sub-chat there is no branching menu/gesture and no nested-thread counter, per user decision on 2026-11-09. Context-assembly rules are unchanged by this.

When N ≥ 2, the count button opens the message's thread hub in the same panel; from the hub you can pick a thread, go back to the list, and create a new thread. When N = 1 the thread opens directly. There is still no "All threads" button in the thread's own header from the old draft.

The open sub-chat header: "back" (if arrived from hub), breadcrumbs, `⋯` and `×`. The `⋯` menu is native on desktop and a standard select in the browser demo; "Delete" asks for confirmation and removes the sub-chat together with nested threads and its Merge summaries from the main chat. Deleting from the hub refreshes the list; deleting the last thread closes the panel.

## Wireframe
```
┌ Thread ───────────────────────────────────────────── ⤢ × ┐
│ Chat › "ℤ/nℤ" › "invertible"                             │ ← breadcrumbs
│ ┌ Context ─────────────────────────────────────────┐  │
│ │ ▌"element is invertible if GCD(a, n) = 1"         │  │
│ │  from tutor reply · 10:42 · Show in chat ↗        │  │
│ └────────────────────────────────────────────────────┘  │
│ 3 replies ─────────────────────────────────────────────  │
│ You · 10:43   Why GCD exactly?                          │
│ Tutor · 10:43  Try finding the inverse of 2 mod          │
│   6 …                                     💬 1  ‹1/2›   │
│ ── New ──────────────────────────────────────────────  │ ← unread marker
│ Tutor · 10:51  …                                        │
│ [Reply in thread…                       🔒 ▾] [➤]     │
└─────────────────────────────────────────────────────────┘
```
- **Header**: breadcrumbs (click to go up; Cmd/Ctrl+[), thread type (editable until first reply), ⤢ — expand to full content area, × — close (Esc).
- **Anchor preview**: selected fragment or source message, visually limited to three lines. Raw Markdown is not cut mid-formula/code; preview uses the same `MarkdownRenderer` as messages.
- Messages in main and side chats are one `ChatMessage` inside a shared `ChatConversation`: identical user bubble, AI answer styling, fonts, spacing, Markdown/KaTeX/tables/code, shared actions, versions, waiting/stream/stop/error. No separate `ThreadMessage` or compact style. The only action difference: in the side chat branching is disabled via `allowBranching=false`; breadcrumbs are informational.
- **"New" marker** — line before first unread message; disappears 3 s after viewing.
- Input is the shared `ChatComposer` and `ModelPicker` with the main chat: same markup, placeholder, auto-height 36–180px, Enter/Shift+Enter, IME, round send/stop, model picker and token counter for its own conversation. Model selection uses existing core roles/overrides, adds no separate context rules. Shared scrolling shows its own progress and answer start, then preserves reading position.
- **One** thread is open at a time; opening another replaces the content (200 ms slide animation). Draft is preserved.
- A reply continues streaming if the thread was closed: it will appear as unread.

## Closing and reopening
In the current UI × hides the panel while keeping the conversation; separate close/reopen status actions were removed from the header. [[Thread Button on Message]] opens the saved sub-chat, including after app restart. Hiding the panel by itself does not set the thread to `status='closed'` nor trigger [[Closing a Thread and Summary]].

---
Related: [[US-3 Message Threads]] · [[Thread Button on Message]] · [[Thread Model]] · [[Anchors]] · [[Closing a Thread and Summary]] · [[ADR-009 Slack-Style Threads]] · ↑ [[Home]]
