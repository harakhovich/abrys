---
title: "US-3 Message Threads"
tags: [abrys, story, threads, killer-feature]
status: accepted
related: ["[[Thread Panel (Slack-style)]]", "[[Thread Button on Message]]", "[[Thread Model]]", "[[Thread Context Assembly]]", "[[ADR-009 Slack-Style Threads]]"]
updated: 2026-11-09
---
# US-3 Message Threads

> [!tip] Killer feature
> Discuss any fragment or message in a thread, like in Slack, without cluttering the main chat; the model context is assembled precisely.

**Acceptance criteria**
- AC1 **Opening**: ⌘-click on macOS / Ctrl-click on Windows/Linux on a message → side branch with an abbreviated quote; on a selected word or formula → branch with a fragment hint. Alternative: ⋯ → "Discuss separately" or right-click on selection → same item in the native menu (Ctrl-click on macOS). A plain click does not open a thread. Focus moves to the question field; the question itself is not pre-filled. A selection in material → thread with a page anchor.
- AC2 **Right panel** like in Slack: header with breadcrumbs, "Context" block (fragment or message copy), replies, input field. The main chat stays unchanged.
- AC3 **Anchor**: `message_id` + optional `[start,end)` or `material_id + page + [start,end)` ([[Anchors]]).
- AC4 **Model context**: path to anchor + fragment + layers from [[Context Manager]]; messages from other threads and from the main chat after the anchor are excluded.
- AC5 **Closing** collapses the thread into a `💬 N` button at the message.
- AC6 **Multiple threads per message**: list with labels (fragment or first question), reply count, timestamp.
- AC7 **No nested sub-chats**: per decision of 2026-11-09, threads can only be created from the main chat. Inside a sub-chat there is no branching menu or gesture; breadcrumbs are informational. Nesting capability in the core is not removed.
- AC8 **Summary** of a closed thread (optional) — on hover.
- AC9 **Unread**: a reply arriving in a closed thread marks the button with a dot and counter; opening the thread clears it.
- AC10 **Same UI**: main and side chats use the same ChatConversation/ChatMessage/ChatComposer/ModelPicker, renderer, and styles. There are no "All threads" or "New thread" buttons in the panel (decision of 2026-11-09).

---
Related: [[Thread Panel (Slack-style)]] · [[Thread Button on Message]] · [[Thread Model]] · [[Thread Context Assembly]] · [[ADR-009 Slack-Style Threads]] · ↑ [[Home]]
